/**
 * What one JavaScript or TypeScript file says about dependency injection. A Nest token is a value, so
 * what is asked for and registered are expressions: they are kept as small data here, with the constants
 * and functions they may lead to, and di-tokens.mjs follows them across files.
 */

/**
 * @typedef {{text: string} | {ref: string} | {param: number, rest?: true} | {any: Expr[]} | {fn: Expr[]}
 *   | {new: string, args?: Expr[]} | {call: string, args?: Expr[]}} Expr what an expression may stand
 *   for: a string, a name with its members, a parameter of the function around it, any of several, a
 *   function by what it returns, a class made, a call
 */

const CLASSES = new Set(['class_declaration', 'abstract_class_declaration']);
const TYPES = new Set([...CLASSES, 'interface_declaration']);
const FUNCTIONS = new Set(['arrow_function', 'function_expression', 'function_declaration', 'generator_function_declaration', 'method_definition']);
// a `return` inside one of these does not leave the function around it
const OWN_RETURNS = new Set([...FUNCTIONS, 'class_body']);
const SEEN_THROUGH = new Set(['parenthesized_expression', 'as_expression', 'satisfies_expression', 'non_null_expression', 'await_expression', 'spread_element', 'type_assertion', 'instantiation_expression']);
const NEST_FILE = /['"]@nestjs\/|\buse(Class|Existing|Factory|Value)\b/;
// Angular writes its providers the same way and is not read
const ANGULAR = /['"]@angular\/core['"]/;

const LONGEST_TOKEN = 120; // longer strings are data, and would swell the cached facts

const line = (n) => n.startPosition.row + 1;
const kids = (n, type) => n?.namedChildren.filter((c) => c.type === type) ?? [];
const stringOf = (n) => (n.type === 'string' || (n.type === 'template_string' && !kids(n, 'template_substitution').length) ? n.text.slice(1, -1) : null);
const nameOf = (n) => stringOf(n) ?? n.text;

/** `A.b.c` as written; null when what is before the last name is no plain name. */
function pathOf(n) {
  if (n.type === 'identifier' || n.type === 'type_identifier') return n.text;
  if (n.type !== 'member_expression' && n.type !== 'nested_type_identifier') return null;
  const on = pathOf(n.childForFieldName('object') ?? n.childForFieldName('module'));
  return on && `${on}.${(n.childForFieldName('property') ?? n.childForFieldName('name')).text}`;
}

/** The first type a class can stand for: `A | null` → A. */
function typeName(n) {
  if (!n) return null;
  if (n.type === 'type_annotation' || n.type === 'union_type' || n.type === 'parenthesized_type') return n.namedChildren.map(typeName).find(Boolean) ?? null;
  if (n.type === 'generic_type') return typeName(n.childForFieldName('name'));
  return pathOf(n);
}

/** @returns {Expr|null} null for what cannot be read, or stands for nothing of interest */
function exprOf(n, scope = new Map()) {
  if (!n) return null;
  const go = (x) => exprOf(x, scope);
  const some = (ns) => { const any = ns.map(go).filter(Boolean); return any.length > 1 ? { any } : any[0] ?? null; };
  if (SEEN_THROUGH.has(n.type)) return go(n.namedChildren.find((c) => c.type !== 'comment'));
  if (FUNCTIONS.has(n.type)) return { fn: returned(n).found };
  const text = stringOf(n);
  if (text !== null) return text.length > LONGEST_TOKEN ? null : { text };
  switch (n.type) {
    case 'identifier': return scope.has(n.text) ? scope.get(n.text) : { ref: n.text };
    case 'member_expression': { const ref = pathOf(n); return ref && !scope.has(ref.split('.')[0]) ? { ref } : null; }
    case 'array': { const any = n.namedChildren.map(go).filter(Boolean); return { any }; }
    case 'ternary_expression': return some([n.childForFieldName('consequence'), n.childForFieldName('alternative')]);
    case 'binary_expression': return n.childForFieldName('operator')?.type === '&&' ? go(n.childForFieldName('right')) : some([n.childForFieldName('left'), n.childForFieldName('right')]);
    case 'new_expression': case 'call_expression': {
      const callee = pathOf(n.childForFieldName(n.type === 'new_expression' ? 'constructor' : 'function'));
      const args = (n.childForFieldName('arguments')?.namedChildren ?? []).map(go);
      return { [n.type === 'new_expression' ? 'new' : 'call']: callee ?? '', ...(args.some(Boolean) && { args: args.map((a) => a ?? { any: [] }) }) };
    }
    default: return null;
  }
}

/** The parameters of a function, and the constants of its body in place of their names. */
function returned(fn) {
  const scope = new Map();
  const list = fn.childForFieldName('parameters')?.namedChildren.filter((p) => p.type !== 'comment') ?? [fn.childForFieldName('parameter')].filter(Boolean);
  list.forEach((p, i) => {
    const name = p.childForFieldName('pattern') ?? p;
    const rest = name.type === 'rest_pattern';
    const id = rest ? name.namedChildren[0] : name;
    if (id?.type === 'identifier') scope.set(id.text, { param: i, ...(rest && { rest }) });
  });
  const made = [];
  const body = fn.childForFieldName('body');
  if (body && body.type !== 'statement_block') return { found: [exprOf(body, scope)].filter(Boolean), made: madeIn(body, scope) };
  const found = [];
  const visit = (n) => {
    for (const c of n.namedChildren) {
      if (OWN_RETURNS.has(c.type)) continue;
      if (c.type === 'variable_declarator' && c.childForFieldName('name').type === 'identifier') {
        const e = exprOf(c.childForFieldName('value'), scope);
        scope.set(c.childForFieldName('name').text, e);
      }
      if (c.type === 'return_statement') { const e = exprOf(c.namedChildren[0], scope); if (e) found.push(e); }
      visit(c);
    }
  };
  if (body) { visit(body); made.push(...madeIn(body, scope)); }
  return { found, made };
}

const madeIn = (body, scope) => body.descendantsOfType(['new_expression']).map((n) => exprOf(n, scope));

const decoratorsOf = (n) => [...kids(n, 'decorator'), ...(n.parent?.type === 'export_statement' ? kids(n.parent, 'decorator') : [])].map((d) => exprOf(d.namedChildren[0]));
const heritageOf = (n) => (n.type === 'interface_declaration' ? kids(n, 'extends_type_clause') : kids(kids(n, 'class_heritage')[0], 'extends_clause').concat(kids(kids(n, 'class_heritage')[0], 'implements_clause')))
  .flatMap((c) => c.namedChildren.filter((t) => t.type !== 'type_arguments').map(typeName)).filter(Boolean);
const constructorOf = (n) => kids(n.childForFieldName('body'), 'method_definition').find((m) => m.childForFieldName('name').text === 'constructor') ?? null;

/** Local name → the name it has in the module it is imported from; `*` for the whole module. */
function renamed(statement) {
  const clause = kids(statement, 'import_clause')[0];
  const out = [];
  for (const c of clause?.namedChildren ?? []) {
    if (c.type === 'identifier') out.push([c.text, 'default']);
    else if (c.type === 'namespace_import') out.push([c.namedChildren[0].text, '*']);
    else for (const s of kids(c, 'import_specifier')) if (s.childForFieldName('alias')) out.push([s.childForFieldName('alias').text, nameOf(s.childForFieldName('name'))]);
  }
  return out;
}

/**
 * @param {typeof import('./di-packs.mjs').DI_PACKS[number]} pack
 * @param {{root: import('web-tree-sitter').Node, text: string}} source
 * @returns {import('./injections.mjs').Injections}
 */
export function nestInjections(pack, { root, text }) {
  const out = { types: [], wants: [], gives: [] };
  const [values, renames] = [{}, {}];
  const nest = NEST_FILE.test(text) && !ANGULAR.test(text);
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
    for (const f of kids(n.childForFieldName('body'), 'public_field_definition')) {
      const value = f.childForFieldName('value');
      const e = value && f.children.some((c) => c.type === 'static') ? exprOf(value) : null;
      if (e && (nest || 'text' in e)) values[`${name}.${f.childForFieldName('name').text}`] = e;
      if (nest) want(f, decoratorsOf(f));
    }
    if (!nest) return;
    for (const m of kids(n.childForFieldName('body'), 'method_definition')) {
      if (m.children.some((c) => c.type === 'static')) values[`${name}.${m.childForFieldName('name').text}`] = exprOf(m);
    }
    for (const p of constructor?.childForFieldName('parameters').namedChildren ?? []) if (p.type !== 'comment') want(p, decoratorsOf(p), decorated);
  }

  /** One parameter or field; `byType` where its type alone asks: the constructor of a class Nest makes. */
  function want(at, decorators, byType = false) {
    const marks = decorators.filter((d) => d && !pack.passive.includes(d.call));
    const type = typeName(at.childForFieldName('type'));
    if (marks.length) out.wants.push({ marks, line: line(at), ...(type && { type }) });
    else if (byType && type) out.wants.push({ token: { ref: type }, line: line(at), byType });
  }

  function readValue(name, value) {
    if (!value) return;
    if (value.type === 'object') {
      if (nest) for (const p of kids(value, 'pair')) { const e = exprOf(p.childForFieldName('value')); if (e) values[`${name}.${nameOf(p.childForFieldName('key'))}`] = e; }
      return;
    }
    const e = exprOf(value);
    // outside the files that inject, only what a token or an injected value may be
    if (e && (nest || 'text' in e || 'new' in e || (e.any?.length && e.any.every((x) => 'ref' in x)))) values[name] = nest || !e.new ? e : { new: e.new };
  }

  function readTop(n) {
    if (n.type === 'export_statement') {
      const d = n.childForFieldName('declaration');
      if (d) readTop(d);
      if (n.children.some((c) => c.type === 'default')) { const name = d?.childForFieldName('name')?.text ?? n.childForFieldName('value')?.text; if (name && /^[\w$]+$/.test(name)) values.default = { ref: name }; }
      return;
    }
    if (n.type === 'import_statement') { if (!nest) return; if (!n.children.some((c) => c.type === 'type')) for (const [to, from] of renamed(n)) renames[to] = from; for (const id of n.descendantsOfType(['identifier'])) tops.add(id.text); return; }
    if (n.type === 'lexical_declaration' || n.type === 'variable_declaration') {
      for (const d of kids(n, 'variable_declarator')) { tops.add(d.childForFieldName('name').text); readValue(d.childForFieldName('name').text, d.childForFieldName('value')); }
      return;
    }
    const name = n.childForFieldName('name')?.text;
    if (!name) return;
    tops.add(name);
    if (TYPES.has(n.type)) readClass(n);
    else if (n.type === 'enum_declaration') for (const m of kids(n.childForFieldName('body'), 'enum_assignment')) { const e = exprOf(m.childForFieldName('value')); if (e && 'text' in e) values[`${name}.${nameOf(m.childForFieldName('name'))}`] = e; }
    else if (nest && FUNCTIONS.has(n.type)) values[name] = exprOf(n);
  }

  /** `{provide, use…}`, wherever it stands: lists of providers are built in too many ways to follow. */
  function readProvider(n) {
    const props = new Map(n.namedChildren.map((p) => (p.type === 'pair' ? [nameOf(p.childForFieldName('key')), p.childForFieldName('value')]
      : p.type === 'shorthand_property_identifier' ? [p.text, p] : p.type === 'method_definition' ? [p.childForFieldName('name').text, p] : ['', p])));
    const form = pack.provides.find((k) => props.has(k));
    if (!props.has('provide') || !form) return;
    const read = (key) => { const v = props.get(key); return v?.type === 'shorthand_property_identifier' ? { ref: v.text } : exprOf(v); };
    const give = { token: read('provide'), line: line(n) };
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
      const { found, made } = FUNCTIONS.has(fn.type) ? returned(fn) : { found: [given].filter(Boolean).map((e) => ({ call: e.ref ?? '' })), made: [] };
      const flat = found.flatMap((e) => e.any ?? [e]);
      give.makes = flat.filter((e) => !('param' in e));
      give.via = flat.filter((e) => 'param' in e).flatMap(behind);
      // what a factory passes on is asked for by the class it makes
      for (const m of made) for (const a of m.args ?? []) if ('param' in a) for (const token of behind(a)) out.wants.push({ token, line: line(n), to: m.new });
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
      const known = e && (!('ref' in e) || tops.has(e.ref.split('.')[0]));
      out.wants.push({ line: line(c), ...(known ? { token: e } : { unread: arg.text.slice(0, 80) }) });
    }
  }

  root.namedChildren.forEach(readTop);
  if (nest) {
    if (/\bprovide\b/.test(text)) root.descendantsOfType(['object']).forEach(readProvider);
    if (text.includes('NestFactory') || pack.locators.some((l) => text.includes(l))) readLookups(root.descendantsOfType(['call_expression']));
  }
  if (Object.keys(values).length) out.values = values;
  if (Object.keys(renames).length) out.renames = renames;
  return out;
}
