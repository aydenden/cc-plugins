/**
 * What one JavaScript or TypeScript file says about dependency injection. A Nest token is a value, so
 * what is asked for and registered are expressions (exprs.mjs): they are kept as written, and
 * di-tokens.mjs follows them across files through the values the files declare.
 */

import { exprOf, isFunction, nameOf, pathOf, readFunction } from './exprs.mjs';

/** @typedef {import('./exprs.mjs').Expr} Expr */

const CLASSES = new Set(['class_declaration', 'abstract_class_declaration']);
const TYPES = new Set([...CLASSES, 'interface_declaration']);
const NEST_FILE = /['"]@nestjs\/|\buse(Class|Existing|Factory|Value)\b/;
// Angular writes its providers the same way and is not read
const ANGULAR = /['"]@angular\/core['"]/;

const line = (n) => n.startPosition.row + 1;
const kids = (n, type) => n?.namedChildren.filter((c) => c.type === type) ?? [];

/** The first type a class can stand for: `A | null` → A. */
function typeName(n) {
  if (!n) return null;
  if (n.type === 'type_annotation' || n.type === 'union_type' || n.type === 'parenthesized_type') return n.namedChildren.map(typeName).find(Boolean) ?? null;
  if (n.type === 'generic_type') return typeName(n.childForFieldName('name'));
  return pathOf(n);
}

/** What a factory returns, and every class it makes on the way. */
function factoryOf(fn) {
  const { found, scope } = readFunction(fn);
  return { found, made: fn.childForFieldName('body')?.descendantsOfType(['new_expression']).map((n) => exprOf(n, scope)) ?? [] };
}
/** Several written at once, as an array or either side of a condition, each on its own. */
const each = (e) => (e?.any ?? e?.list ?? [e]).map((x) => x?.spread ?? x).filter(Boolean);

const decoratorsOf = (n) => [...kids(n, 'decorator'), ...(n.parent?.type === 'export_statement' ? kids(n.parent, 'decorator') : [])].map((d) => exprOf(d.namedChildren[0]));
const heritageOf = (n) => (n.type === 'interface_declaration' ? kids(n, 'extends_type_clause') : kids(kids(n, 'class_heritage')[0], 'extends_clause').concat(kids(kids(n, 'class_heritage')[0], 'implements_clause')))
  .flatMap((c) => c.namedChildren.filter((t) => t.type !== 'type_arguments').map(typeName)).filter(Boolean);
const constructorOf = (n) => kids(n.childForFieldName('body'), 'method_definition').find((m) => m.childForFieldName('name').text === 'constructor') ?? null;

/** Whether a file takes part in Nest's injection, so that its values may be injected ones. */
export const injects = (text) => NEST_FILE.test(text) && !ANGULAR.test(text);

/**
 * @param {typeof import('./di-packs.mjs').DI_PACKS[number]} pack
 * @param {{root: import('web-tree-sitter').Node, text: string}} source
 * @returns {import('./injections.mjs').Injections}
 */
export function nestInjections(pack, { root, text }) {
  const out = { types: [], wants: [], gives: [] };
  const nest = injects(text);
  const tops = new Set();

  function readClass(n) {
    const name = n.childForFieldName('name').text;
    const decorated = nest && decoratorsOf(n).length > 0;
    const constructor = CLASSES.has(n.type) ? constructorOf(n) : null;
    const supers = heritageOf(n);
    out.types.push({
      name, line: line(n), ...(n.type !== 'class_declaration' && { abstract: true }), ...(n.type === 'interface_declaration' && { erased: true }),
      ...(supers.length && { supers }), ...(decorated && { activated: true }), ...(constructor && { ctor: line(constructor) }),
    });
    if (!nest) return;
    for (const f of kids(n.childForFieldName('body'), 'public_field_definition')) want(f, decoratorsOf(f));
    for (const p of constructor?.childForFieldName('parameters').namedChildren ?? []) if (p.type !== 'comment') want(p, decoratorsOf(p), decorated);
  }

  /** One parameter or field; `byType` where its type alone asks: the constructor of a class Nest makes. */
  function want(at, decorators, byType = false) {
    const marks = decorators.filter((d) => d && !pack.passive.includes(d.call));
    const type = typeName(at.childForFieldName('type'));
    if (marks.length) out.wants.push({ marks, line: line(at), ...(type && { type }) });
    else if (byType && type) out.wants.push({ token: { ref: type }, line: line(at), byType });
  }

  function readTop(n) {
    if (n.type === 'export_statement') { const d = n.childForFieldName('declaration'); if (d) readTop(d); return; }
    if (n.type === 'import_statement') { if (nest) for (const id of n.descendantsOfType(['identifier'])) tops.add(id.text); return; }
    if (n.type === 'lexical_declaration' || n.type === 'variable_declaration') {
      for (const d of kids(n, 'variable_declarator')) tops.add(d.childForFieldName('name').text);
      return;
    }
    const name = n.childForFieldName('name')?.text;
    if (!name) return;
    tops.add(name);
    if (TYPES.has(n.type)) readClass(n);
  }

  /** `{provide, use…}`, wherever it stands: lists of providers are built in too many ways to follow. */
  function readProvider(n) {
    const props = new Map(n.namedChildren.map((p) => (p.type === 'pair' ? [nameOf(p.childForFieldName('key')), p.childForFieldName('value')]
      : p.type === 'shorthand_property_identifier' ? [p.text, p] : p.type === 'method_definition' ? [p.childForFieldName('name').text, p] : ['', p])));
    const form = pack.provides.find((k) => props.has(k));
    if (!props.has('provide') || !form) return;
    const read = (key) => { const v = props.get(key); return v?.type === 'shorthand_property_identifier' ? { ref: v.text } : exprOf(v); };
    const give = { token: read('provide') ?? { any: [] }, line: line(n) };
    const given = read(form);
    if (form === 'useClass') give.uses = [given].filter(Boolean);
    else if (form === 'useExisting') give.via = [given].filter(Boolean);
    else if (form === 'useValue') give.makes = [given].filter(Boolean);
    else {
      const list = props.get('inject');
      const inject = list?.type === 'array' ? list.namedChildren.filter((c) => c.type !== 'comment') : null;
      const tokenOf = (c) => (c.type === 'object' ? exprOf(kids(c, 'pair').find((p) => p.childForFieldName('key').text === 'token')?.childForFieldName('value')) : exprOf(c));
      const tokens = inject?.map(tokenOf);
      for (const [i, token] of tokens?.entries() ?? []) if (token) out.wants.push({ token, line: line(inject[i]) });
      const behind = ({ param, rest }) => (tokens ? (rest ? tokens.slice(param) : [tokens[param]]) : rest && !param && list ? [read('inject')] : []).filter(Boolean);
      const fn = props.get('useFactory');
      const { found, made } = isFunction(fn) ? factoryOf(fn) : { found: [given].filter(Boolean).map((e) => ({ call: e.ref ?? '' })), made: [] };
      const flat = found.flatMap(each);
      give.makes = flat.filter((e) => !('param' in e));
      give.via = flat.filter((e) => 'param' in e).flatMap(behind);
      // what a factory passes on is asked for by the class it makes
      for (const m of made) for (const a of m.args ?? []) if (a && 'param' in a) for (const token of behind(a)) out.wants.push({ token, line: line(n), to: m.new });
    }
    out.gives.push(give);
  }

  /** `moduleRef.get(TOKEN)`, on whatever this file declares as one. */
  function readLookups(calls) {
    const refs = new Set();
    for (const t of root.descendantsOfType(['type_annotation'])) {
      if (pack.locators.includes(typeName(t))) { const n = t.parent.childForFieldName('pattern') ?? t.parent.childForFieldName('name'); if (n) refs.add(n.text); }
    }
    for (const d of root.descendantsOfType(['variable_declarator'])) if (/\bNestFactory\b/.test(d.childForFieldName('value')?.text ?? '')) refs.add(d.childForFieldName('name').text);
    if (!refs.size) return;
    for (const c of calls) {
      const f = c.childForFieldName('function');
      if (f?.type !== 'member_expression' || !pack.locate.includes(f.childForFieldName('property').text)) continue;
      const on = f.childForFieldName('object');
      const arg = c.childForFieldName('arguments')?.namedChildren[0];
      if (!arg || !refs.has((on.childForFieldName('property') ?? on).text)) continue;
      const e = exprOf(arg);
      // a name declared inside a function holds what only the run knows
      const known = e && !('of' in e || 'obj' in e || 'tmpl' in e) && (!('ref' in e) || tops.has(e.ref.split('.')[0]));
      out.wants.push({ line: line(c), ...(known ? { token: e } : { unread: arg.text.slice(0, 80) }) });
    }
  }

  root.namedChildren.forEach(readTop);
  if (nest) {
    if (/\bprovide\b/.test(text)) root.descendantsOfType(['object']).forEach(readProvider);
    if (text.includes('NestFactory') || pack.locators.some((l) => text.includes(l))) readLookups(root.descendantsOfType(['call_expression']));
  }
  return out;
}
