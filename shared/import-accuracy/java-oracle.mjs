/**
 * Ground truth for Java without a compiler: which repo file each type name in a source means, and
 * which classes Spring would hand to each injection point. Pure: parsed trees come in, data goes out.
 *
 * Names are looked up in the order of the Java Language Specification (6.4.1, 6.5.5): type parameters,
 * member types of the enclosing classes with the inherited ones, types of the file, single-type
 * imports, the package, then on-demand imports. It shares the parser with code-map and nothing else.
 *
 * Not modelled: classpath visibility between build modules (of two types with one full name the
 * nearest by folder is taken), and beans registered by code, XML or an outside library.
 */
import path from 'node:path';

const TYPE_DECL = new Set(['class_declaration', 'interface_declaration', 'enum_declaration', 'record_declaration', 'annotation_type_declaration']);
const STEREOTYPES = new Set(['Component', 'Service', 'Repository', 'Controller', 'RestController', 'Configuration', 'ControllerAdvice', 'RestControllerAdvice', 'SpringBootApplication', 'Named']);
const INJECT = new Set(['Autowired', 'Inject', 'Resource']);
const WRAPPERS = new Set(['List', 'Set', 'Collection', 'Map', 'Optional', 'ObjectProvider', 'Provider', 'ObjectFactory', 'Stream']);

/**
 * @typedef {{chain: string[], args: Ref[]}} Ref a type as written: `a.B<C>` → chain [a, B], args [C]
 * @typedef {object} Type
 * @property {string} name @property {string} full package and enclosing classes included
 * @property {string} file @property {boolean} concrete a class that can be instantiated
 * @property {Ref[]} supers @property {string[]} anns @property {Type|null} outer
 * @property {string[]} params type parameters @property {Array<{type: Ref, how: string}>} injects
 * @property {Array<{returns: Ref, makes: Ref[], params: Ref[]}>} beans @property {Map<string, Type>} members
 */

const last = (chain) => chain[chain.length - 1];
const named = (n, ...types) => n.namedChildren.filter((c) => types.includes(c.type));
const modifiersOf = (n) => named(n, 'modifiers')[0];
const annotationsOf = (n) => (modifiersOf(n)?.namedChildren ?? [])
  .filter((a) => a.type.endsWith('annotation')).map((a) => last(a.childForFieldName('name').text.split('.')));
const has = (n, word) => modifiersOf(n)?.children.some((c) => c.type === word) ?? false;

/** A type node as a Ref; null for primitives, `var` and `void`. */
function refOf(n) {
  if (!n) return null;
  if (n.type === 'type_identifier') return n.text === 'var' ? null : { chain: [n.text], args: [] };
  if (n.type === 'scoped_type_identifier') return { chain: n.text.replace(/@\w+\s*|\s/g, '').replace(/<.*?>/g, '').split('.'), args: [] };
  if (n.type === 'generic_type') {
    const base = refOf(n.namedChildren[0]);
    return base && { ...base, args: named(n, 'type_arguments').flatMap((a) => a.namedChildren.map(refOf)).filter(Boolean) };
  }
  if (['array_type', 'annotated_type', 'wildcard'].includes(n.type)) return n.namedChildren.map(refOf).find(Boolean) ?? null;
  return null;
}

/**
 * Read one parsed source.
 * @param {string} file
 * @param {object} root the tree-sitter root node
 */
export function readJava(file, root) {
  const pkg = named(root, 'package_declaration')[0]?.namedChildren.find((c) => /identifier/.test(c.type))?.text ?? '';
  const imports = named(root, 'import_declaration').map((n) => ({
    name: n.namedChildren.find((c) => /identifier/.test(c.type)).text,
    all: n.namedChildren.some((c) => c.type === 'asterisk'), static: n.children.some((c) => c.type === 'static'),
  }));
  const types = [];
  const mentions = [];
  const mention = (chain, scope) => mentions.push({ chain, scope });

  const paramTypes = (n) => named(n.childForFieldName('parameters') ?? n, 'formal_parameter', 'spread_parameter')
    .filter((p) => !annotationsOf(p).includes('Value'))
    .map((p) => refOf(p.childForFieldName('type') ?? p.namedChildren.find((c) => refOf(c)))).filter(Boolean);

  function declare(n, outer) {
    const name = n.childForFieldName('name').text;
    const t = {
      name, file, outer, full: outer ? `${outer.full}.${name}` : [pkg, name].filter(Boolean).join('.'),
      kind: n.type.replace('_declaration', ''), concrete: /^(class|record|enum)/.test(n.type) && !has(n, 'abstract'),
      anns: annotationsOf(n), supers: [], params: named(n, 'type_parameters').flatMap((p) => p.namedChildren.map((c) => c.namedChildren.find((x) => x.type === 'type_identifier')?.text)),
      injects: [], beans: [], members: new Map(),
    };
    for (const s of named(n, 'superclass', 'super_interfaces', 'extends_interfaces')) {
      const list = named(s, 'type_list')[0] ?? s;
      t.supers.push(...list.namedChildren.map(refOf).filter(Boolean));
    }
    const body = n.childForFieldName('body');
    const ctors = named(body, 'constructor_declaration');
    const wired = ctors.filter((c) => annotationsOf(c).some((a) => INJECT.has(a)));
    for (const c of wired.length ? wired : ctors.length === 1 ? ctors : []) for (const type of paramTypes(c)) t.injects.push({ type, how: 'constructor' });
    const lombok = t.anns.includes('AllArgsConstructor') ? 'all' : t.anns.includes('RequiredArgsConstructor') || t.anns.includes('Data') ? 'final' : null;
    for (const f of named(body, 'field_declaration')) {
      const type = refOf(f.childForFieldName('type'));
      const anns = annotationsOf(f);
      if (!type || anns.includes('Value') || has(f, 'static')) continue;
      if (anns.some((a) => INJECT.has(a))) t.injects.push({ type, how: 'field' });
      else if (lombok && !ctors.length && !f.childForFieldName('declarator').childForFieldName('value')
        && (lombok === 'all' || has(f, 'final') || anns.includes('NonNull'))) t.injects.push({ type, how: 'lombok' });
    }
    for (const m of named(body, 'method_declaration')) {
      const anns = annotationsOf(m);
      if (anns.includes('Bean')) {
        const makes = (m.childForFieldName('body')?.descendantsOfType('object_creation_expression') ?? [])
          .filter((o) => o.parent.type === 'return_statement').map((o) => refOf(o.childForFieldName('type'))).filter(Boolean);
        t.beans.push({ returns: refOf(m.childForFieldName('type')), makes, params: paramTypes(m) });
      } else if (anns.some((a) => INJECT.has(a))) for (const type of paramTypes(m)) t.injects.push({ type, how: 'method' });
    }
    types.push(t);
    outer?.members.set(name, t);
    return t;
  }

  // scope: the class a name is written in, and the type parameters of the methods around it
  function visit(n, scope) {
    if (n.type === 'import_declaration' || n.type === 'package_declaration') return;
    let inner = scope;
    if (TYPE_DECL.has(n.type)) inner = { type: declare(n, scope.type), params: scope.params };
    else if (named(n, 'type_parameters').length) {
      inner = { ...scope, params: [...scope.params, ...named(n, 'type_parameters').flatMap((p) => p.namedChildren.map((c) => c.namedChildren.find((x) => x.type === 'type_identifier')?.text))] };
    }
    if (n.type === 'type_identifier') { if (n.text !== 'var') mention([n.text], inner); return; }
    if (n.type === 'scoped_type_identifier') { mention(refOf(n).chain, inner); n.namedChildren.filter((c) => c.type === 'generic_type').forEach((c) => visit(c, inner)); return; }
    if (n.type.endsWith('annotation')) mention(n.childForFieldName('name').text.split('.'), inner);
    // `Type.member`, `a.b.Type.member`, `Type::member`: an expression name, a type when nothing else is declared so
    const head = n.type === 'method_invocation' || n.type === 'field_access' ? n.childForFieldName('object') : n.type === 'method_reference' ? n.namedChildren[0] : null;
    if (head && /^[\w$]+(\.[\w$]+)*$/.test(head.text) && /(^|\.)[A-Z]/.test(head.text)) mention(head.text.split('.'), inner);
    for (const c of n.namedChildren) visit(c, inner);
  }
  visit(root, { type: null, params: [] });
  return { file, pkg, imports, types, mentions };
}

const shared = (a, b) => {
  const [x, y] = [a.split('/'), b.split('/')];
  let n = 0;
  while (n < x.length && x[n] === y[n]) n++;
  return n;
};

/** Name lookup over a whole repo. @param {ReturnType<typeof readJava>[]} read */
export function javaIndex(read) {
  const byFull = new Map();
  for (const t of read.flatMap((r) => r.types)) byFull.set(t.full, [...(byFull.get(t.full) ?? []), t]);
  const of = new Map(read.map((r) => [r.file, r]));
  const full = (name, from) => (byFull.get(name) ?? []).toSorted((a, b) => shared(b.file, from) - shared(a.file, from))[0] ?? null;

  function member(t, name, seen = new Set()) {
    if (!t || seen.has(t)) return null;
    seen.add(t);
    if (t.members.has(name)) return t.members.get(name);
    for (const s of supersOf(t)) { const hit = member(s, name, seen); if (hit) return hit; }
    return null;
  }

  function simple(name, file, scope) {
    if (scope.params.includes(name)) return { param: true };
    for (let t = scope.type; t; t = t.outer) {
      if (t.params.includes(name)) return { param: true };
      if (t.name === name) return { type: t, how: 'own' };
      const hit = scope.header === t ? null : member(t, name);
      if (hit) return { type: hit, how: hit.file === file ? 'own' : 'inherited' };
    }
    const { pkg, imports, types } = of.get(file);
    const own = types.find((t) => !t.outer && t.name === name);
    if (own) return { type: own, how: 'own' };
    for (const i of imports) if (!i.all && last(i.name.split('.')) === name) {
      const type = full(i.name, file);
      if (type || !i.static) return type ? { type, how: 'import' } : { outside: true };
    }
    const near = full([pkg, name].filter(Boolean).join('.'), file);
    if (near) return { type: near, how: 'package' };
    for (const i of imports) if (i.all) { const type = full(`${i.name}.${name}`, file); if (type) return { type, how: 'wildcard' }; }
    return { outside: true };
  }

  /** What a written type means: `{type, how}`, `{param}` or `{outside}`. */
  function lookup(chain, file, scope) {
    let hit = simple(chain[0], file, scope);
    let at = 1;
    if (hit.outside && chain.length > 1) {
      for (let n = 2; n <= chain.length && !hit.type; n++) { const type = full(chain.slice(0, n).join('.'), file); if (type) { hit = { type, how: 'qualified' }; at = n; } }
    }
    while (hit.type && at < chain.length) { const next = member(hit.type, chain[at++]); if (!next) break; hit = { ...hit, type: next }; }
    return hit;
  }

  const supers = new Map();
  function supersOf(t) {
    if (!supers.has(t)) {
      supers.set(t, []); // a class looking itself up through its own header ends here
      supers.set(t, t.supers.map((s) => lookup(s.chain, t.file, { type: t, params: [], header: t }).type).filter(Boolean));
    }
    return supers.get(t);
  }
  return { lookup, supersOf, full, types: read.flatMap((r) => r.types), read };
}

/**
 * File → the repo files it needs, each with how the name got there (`import`, `package`, `wildcard`,
 * `qualified`, `inherited`). An import counts even when nothing uses it.
 */
export function javaEdges(index) {
  const out = new Map();
  for (const { file, imports, mentions } of index.read) {
    const to = new Map();
    const add = (type, how) => { if (type && type.file !== file && !to.has(type.file)) to.set(type.file, how); };
    for (const i of imports) if (!i.all || i.static) {
      add(index.full(i.name, file) ?? (i.static ? index.full(i.name.split('.').slice(0, -1).join('.'), file) : null), 'import');
    }
    for (const { chain, scope } of mentions) { const hit = index.lookup(chain, file, scope); add(hit.type, hit.how); }
    out.set(file, to);
  }
  return out;
}

/**
 * Every injection point of the repo's beans and the classes that could fill it.
 * @returns {Array<{file: string, bean: string, how: string, wants: string, type: string|null, impls: string[], via: string[], class: string, subtypes: string[]}>}
 *   subtypes: files of every concrete class under the type, whether or not Spring knows it
 *   class: `outside` the type is no repo type · `itself` a concrete bean is asked for by its own type ·
 *   `one`/`many` classes behind an interface or base class · `config` only a @Bean method whose class
 *   is not written there · `none` nothing in the repo provides it (a generated proxy, a library)
 *   A type of a library that a bean of the repo is one of is `one`/`many` too, told by the whole name its
 *   import writes, and `config` where a @Bean method returns it without writing any class.
 */
export function springInjections(index, { skip = () => false } = {}) {
  const types = index.types.filter((t) => !skip(t.file));
  const stereotyped = (anns, file, seen = new Set()) => anns.some((a) => {
    if (STEREOTYPES.has(a)) return true;
    const t = index.lookup([a], file, { type: null, params: [] }).type;
    if (!t || seen.has(t)) return false;
    seen.add(t);
    return stereotyped(t.anns, t.file, seen);
  });
  const beans = types.filter((t) => stereotyped(t.anns, t.file) && !t.kind.startsWith('annotation'));
  const scopeOf = (t) => ({ type: t, params: [] });
  const imports = new Map(index.read.map((r) => [r.file, r.imports]));
  const library = new Map(); // whole name → a type of a library
  const typeOf = (chain, file, scope) => {
    const hit = index.lookup(chain, file, scope);
    const from = hit.outside && imports.get(file).find((i) => !i.all && !i.static && last(i.name.split('.')) === chain[0]);
    if (!from) return hit.type ?? null;
    const full = [from.name, ...chain.slice(1)].join('.');
    if (!library.has(full)) library.set(full, { full, library: true, file: null, kind: null, supers: [] });
    return library.get(full);
  };
  const reach = (t, seen = new Set()) => {
    if (seen.has(t)) return seen;
    seen.add(t);
    for (const s of t.supers) { const up = typeOf(s.chain, t.file, { ...scopeOf(t), header: t }); if (up) reach(up, seen); }
    return seen;
  };
  const provides = new Map(); // type → {classes, configs}
  const provide = (t, cls, config, { settings } = {}) => {
    for (const s of reach(t)) {
      // Spring Boot checks settings by the Validator they implement; what is injected as one is its own
      if (settings && s.library) continue;
      if (!provides.has(s)) provides.set(s, { classes: new Set(), configs: new Set() });
      if (cls) provides.get(s).classes.add(cls);
      if (config) provides.get(s).configs.add(config);
    }
  };
  for (const b of beans) if (b.concrete) provide(b, b, null);
  // bound from settings and registered by a scan or @EnableConfigurationProperties: a bean nothing is injected into
  for (const t of types) if (t.concrete && t.anns.includes('ConfigurationProperties')) provide(t, t, null, { settings: true });
  for (const t of types) for (const m of t.beans) {
    const returns = m.returns && typeOf(m.returns.chain, t.file, scopeOf(t));
    const made = m.makes.map((r) => index.lookup(r.chain, t.file, scopeOf(t)).type).filter(Boolean);
    if (made.length) for (const c of made) { provide(c, c, t.file); if (returns?.library) provide(returns, c, t.file); }
    else if (returns && !(returns.library && m.makes.length)) provide(returns, returns.concrete ? returns : null, t.file);
  }
  const under = new Map(); // type → the classes that extend or implement it, bean or not
  for (const t of types) if (t.concrete) for (const s of reach(t)) if (s !== t && !(s.library && t.anns.includes('ConfigurationProperties'))) under.set(s, [...(under.get(s) ?? []), t]);
  const points = [...beans.flatMap((b) => b.injects.map((i) => ({ ...i, at: b }))),
    ...types.flatMap((t) => t.beans.flatMap((m) => m.params.map((type) => ({ type, how: 'bean-method', at: t }))))];
  return points.map(({ type, how, at }) => {
    let ref = type;
    while (WRAPPERS.has(last(ref.chain)) && ref.args.length) ref = last(ref.args);
    const hit = typeOf(ref.chain, at.file, scopeOf(at));
    const p = hit && provides.get(hit);
    const classes = [...(p?.classes ?? [])];
    const cls = !hit || (hit.library && !p) ? 'outside' : !p ? 'none' : !classes.length ? 'config'
      : classes.length > 1 ? 'many' : classes[0] === hit ? 'itself' : 'one';
    return { file: at.file, bean: at.full, how, wants: last(ref.chain), type: hit?.file ?? null, typeKind: hit?.kind ?? null, impls: [...new Set(classes.map((c) => c.file))], via: [...(p?.configs ?? [])], class: cls, subtypes: cls === 'outside' ? [] : [...new Set((under.get(hit) ?? []).map((c) => c.file))] };
  });
}
