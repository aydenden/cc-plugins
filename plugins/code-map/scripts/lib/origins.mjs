/**
 * Where a called function, or the object it is called on, comes from — the one place that answers it for
 * JavaScript and TypeScript. A name alone tells little: many things have a `dispatch`. What a file does not
 * settle is kept as an expression, and the graph follows it to the declaration (names.mjs).
 */

import { packageOf } from './pack-rows.mjs';

/**
 * @typedef {{imp: string, name: string} | {made: Origin} | {inst: Origin} | {of: Origin, at: string} | {alias: Origin|null}
 *   | {any: Origin[]} | {here: true, gives?: Origin, passes?: Origin, base?: Origin} | {builtin: true} | null} Origin what a module
 *   exports (`default`, or `*` for all of it); what a call of something gives; an object of a class or a type; a member; a type
 *   by another name; the first of several that says something; a function or a class of the repository, with what it gives,
 *   what it hands its first argument on to, and what it extends; a class of the language. null where the file does not say
 * @typedef {{spec: string, path: string} | {here: true, builtin?: true} | null} Found a package with the way from what it exports:
 *   `useStore().dispatch`, `QueryClient#.clear`; or made by the repository, or `builtin` by the language; null not known
 */

const FUNCTIONS = new Set(['arrow_function', 'function_expression', 'function_declaration', 'generator_function_declaration', 'method_definition']);
const CLASSES = new Set(['class_declaration', 'class', 'abstract_class_declaration']);
const SCOPES = new Set([...FUNCTIONS, 'program', 'statement_block', 'switch_case', 'for_in_statement', 'catch_clause']);
const SEEN_THROUGH = new Set(['parenthesized_expression', 'non_null_expression', 'await_expression', 'instantiation_expression']);
/** What asks a container for a class is given one of it: `inject(Store)`, `TestBed.inject(Store)`, `injector.get(Store)`. */
const ASKS_FOR = /^(inject|get)$/;
const DEPTH = 12; // of one expression, and of what it is made of

const real = (n) => n?.namedChildren.filter((c) => c.type !== 'comment') ?? [];
const unquoted = (n) => n?.text.replace(/^['"`]|['"`]$/g, '');
const anyOf = (os) => { const known = os.filter(Boolean); return known.length > 1 ? { any: known } : known[0] ?? null; };
const memberOf = (o, at) => o && { of: o, at };

// --- What a file says ---

/** Per tree: what it imports, what the statements of a scope declare, and the names looked up already. */
const files = new WeakMap();
function fileOf(tree) {
  if (!files.has(tree)) files.set(tree, { imports: null, declared: new Map(), known: new Map(), busy: new Set() });
  return files.get(tree);
}

function importsOf(root) {
  const out = new Map();
  for (const i of root.namedChildren) {
    if (i.type !== 'import_statement') continue;
    const imp = unquoted(i.childForFieldName('source'));
    for (const c of i.namedChildren.find((x) => x.type === 'import_clause')?.namedChildren ?? []) {
      if (c.type === 'identifier') out.set(c.text, { imp, name: 'default' });
      else if (c.type === 'namespace_import') out.set(real(c)[0].text, { imp, name: '*' });
      else for (const s of real(c)) {
        const name = unquoted(s.childForFieldName('name'));
        out.set(s.childForFieldName('alias')?.text ?? name, { imp, name });
      }
    }
  }
  return out;
}

/** The value a type is written for: an object of it. */
function typed(n) {
  let t = n?.type === 'type_annotation' ? real(n)[0] : n;
  while (t?.type === 'parenthesized_type' || t?.type === 'readonly_type') t = real(t)[0];
  switch (t?.type) {
    case 'generic_type': {
      const name = t.childForFieldName('name') ?? real(t)[0];
      // `ReturnType<typeof useStore>`: what it gives
      const [of] = name.text === 'ReturnType' ? real(t.childForFieldName('type_arguments')) : [];
      if (of?.type !== 'type_query') return typed(name);
      const made = originOf(real(of)[0]);
      return made && { made };
    }
    case 'type_identifier': case 'nested_type_identifier': { const inst = typeNamed(t); return inst && { inst }; }
    case 'union_type': case 'intersection_type': return anyOf(real(t).map(typed));
    case 'type_query': return originOf(real(t)[0]);
    default: return null;
  }
}
const typeNamed = (t) => (t.type === 'nested_type_identifier' ? memberOf(lookup(t, t.childForFieldName('module').text), t.childForFieldName('name').text) : lookup(t, t.text));

/**
 * What an expression is, by where it comes from.
 * @param {import('web-tree-sitter').Node|null|undefined} n
 * @returns {Origin}
 */
export function originOf(n, depth = 0) {
  if (!n || depth > DEPTH) return null;
  const type = n.type; // every read of it crosses into the parser
  const go = (x) => originOf(x, depth + 1);
  const field = (name) => n.childForFieldName(name);
  if (SEEN_THROUGH.has(type)) return go(real(n)[0]);
  if (FUNCTIONS.has(type)) return functionOf(n, depth + 1);
  if (CLASSES.has(type)) return classOf(n);
  switch (type) {
    case 'identifier': case 'shorthand_property_identifier': return lookup(n, n.text);
    case 'as_expression': case 'satisfies_expression': { const [value, as] = real(n); return anyOf([typed(as), go(value)]); }
    case 'this': { const cls = around(n, CLASSES); return cls && { inst: classOf(cls) }; }
    case 'member_expression': {
      const on = field('object');
      const at = field('property').text;
      const own = on.type === 'this' ? fieldOf(on, at) : undefined;
      return own === undefined ? memberOf(go(on), at) : own;
    }
    case 'call_expression': {
      const f = field('function');
      const name = f.type === 'member_expression' ? f.childForFieldName('property').text : f.text;
      if (ASKS_FOR.test(name)) {
        const [first] = real(field('arguments'));
        if (first?.type === 'identifier' && /^[A-Z]/.test(first.text)) return { inst: lookup(first, first.text) };
      }
      const made = go(f);
      return made && { made };
    }
    case 'new_expression': {
      const c = field('constructor');
      // neither imported nor declared: a class of the language
      return { inst: go(c) ?? (c.type === 'identifier' && !isDeclared(c, c.text) ? { builtin: true } : null) };
    }
    case 'ternary_expression': return anyOf([go(field('consequence')), go(field('alternative'))]);
    case 'binary_expression': return /^(\?\?|\|\||&&)$/.test(field('operator')?.type) ? anyOf([go(field('left')), go(field('right'))]) : null;
    default: return null;
  }
}

/** A function of the repository: what it gives, and what it hands the first thing it is given on to. */
function functionOf(fn, depth = 0) {
  const body = fn.childForFieldName('body');
  let said = body;
  if (body?.type === 'statement_block') {
    const last = real(body).at(-1);
    said = last?.type === 'return_statement' || last?.type === 'expression_statement' ? real(last)[0] : null;
    if (last?.type !== 'return_statement') said = said?.type === 'call_expression' ? said : null;
  }
  const gives = typed(fn.childForFieldName('return_type')) ?? originOf(said, depth + 1);
  const [param] = fn.childForFieldName('parameter') ? [fn.childForFieldName('parameter')] : real(fn.childForFieldName('parameters'));
  const name = (param?.childForFieldName('pattern') ?? param)?.text;
  const call = said?.type === 'call_expression' ? said : null;
  const passes = name && real(call?.childForFieldName('arguments'))[0]?.text === name ? originOf(call.childForFieldName('function'), depth + 1) : null;
  return { here: true, ...(gives && { gives }), ...(passes && { passes }) };
}

function classOf(cls) {
  const ext = cls.namedChildren.find((c) => c.type === 'class_heritage')?.namedChildren.find((c) => c.type === 'extends_clause');
  const base = ext && originOf(ext.childForFieldName('value') ?? real(ext)[0]);
  return { here: true, ...(base && { base }) };
}

function around(n, types) { let p = n.parent; while (p && !types.has(p.type)) p = p.parent; return p; }

/** A field of the class around; undefined where the class does not declare it. */
function fieldOf(self, name) {
  const cls = around(self, CLASSES);
  const file = fileOf(self.tree);
  const id = `${cls?.id} this.${name}`;
  if (file.busy.has(id)) return null;
  if (!file.known.has(id)) {
    file.busy.add(id);
    file.known.set(id, declaredField(cls, name));
    file.busy.delete(id);
  }
  return file.known.get(id);
}

function declaredField(cls, name) {
  for (const m of cls?.childForFieldName('body')?.namedChildren ?? []) {
    const at = (m.childForFieldName('name') ?? m.childForFieldName('property'))?.text;
    if (at === 'constructor') {
      const own = real(m.childForFieldName('parameters')).find((p) => p.childForFieldName('pattern')?.text === name && p.children.some((c) => /^(accessibility_modifier|readonly|override_modifier)$/.test(c.type)));
      if (own) return typed(own.childForFieldName('type'));
    }
    if (at !== name) continue;
    if (m.type !== 'method_definition') return anyOf([typed(m.childForFieldName('type')), originOf(m.childForFieldName('value'))]);
    const f = functionOf(m);
    return m.children.some((c) => c.type === 'get') ? f.gives ?? null : f;
  }
  return undefined;
}

/** The part of `from` a name of a pattern takes; undefined where the pattern has no such name. */
function boundIn(p, name, from) {
  const within = (parts) => { for (const [c, o] of parts) { const got = boundIn(c, name, o); if (got !== undefined) return got; } return undefined; };
  switch (p?.type) {
    case 'identifier': return p.text === name ? from : undefined;
    case 'shorthand_property_identifier_pattern': return p.text === name ? memberOf(from, name) : undefined;
    case 'assignment_pattern': case 'object_assignment_pattern': return boundIn(p.childForFieldName('left'), name, from);
    case 'pair_pattern': return boundIn(p.childForFieldName('value'), name, memberOf(from, unquoted(p.childForFieldName('key'))));
    case 'rest_pattern': return boundIn(real(p)[0], name, null);
    case 'object_pattern': return within(real(p).map((c) => [c, from]));
    case 'array_pattern': {
      let at = 0;
      return within(p.children.flatMap((c) => { if (c.type === ',') at++; return c.isNamed ? [[c, memberOf(from, String(at))]] : []; }));
    }
    default: return undefined;
  }
}

/** Whether a declaration may declare a name, read from the parser once for all the names asked of its scope; null for what declares none. */
function namesIn(d) {
  const type = d.type;
  if (type === 'lexical_declaration' || type === 'variable_declaration') {
    const patterns = real(d).map((v) => v.childForFieldName('name')).filter(Boolean).map((p) => [p.type === 'identifier', p.text]);
    return (name) => patterns.some(([isName, text]) => (isName ? text === name : text.includes(name)));
  }
  if (!FUNCTIONS.has(type) && !CLASSES.has(type) && type !== 'type_alias_declaration' && type !== 'interface_declaration') return null;
  const own = d.childForFieldName('name')?.text;
  return (name) => own === name;
}

/** The declarations among the statements of a scope, each with whether it may declare a name. */
function declarationsIn(scope) {
  const { declared } = fileOf(scope.tree);
  if (!declared.has(scope.id)) {
    declared.set(scope.id, scope.namedChildren.flatMap((s) => {
      const d = s.type === 'export_statement' ? s.childForFieldName('declaration') : s;
      const may = d && namesIn(d);
      return may ? [{ d, may }] : [];
    }));
  }
  return declared.get(scope.id);
}

/** What a declaration says of a name; undefined where it declares no such name. */
function declaredBy(d, name) {
  const type = d.type;
  if (type === 'lexical_declaration' || type === 'variable_declaration') {
    for (const v of real(d)) {
      const p = v.childForFieldName('name');
      if (p?.type === 'identifier' ? p.text !== name : !p?.text.includes(name) || boundIn(p, name, null) === undefined) continue;
      return boundIn(p, name, anyOf([typed(v.childForFieldName('type')), originOf(v.childForFieldName('value'))]));
    }
    return undefined;
  }
  const isFunction = FUNCTIONS.has(type);
  if (!isFunction && !CLASSES.has(type) && type !== 'type_alias_declaration' && type !== 'interface_declaration') return undefined;
  if (d.childForFieldName('name')?.text !== name) return undefined;
  if (isFunction) return functionOf(d);
  if (CLASSES.has(type)) return classOf(d);
  if (type === 'type_alias_declaration') return { alias: typed(d.childForFieldName('value')) };
  const ext = d.namedChildren.find((c) => c.type === 'extends_type_clause');
  return { alias: ext ? typed(real(ext)[0]) : null };
}

function inScope(p, name) {
  const type = p.type;
  if (FUNCTIONS.has(type)) {
    const one = p.childForFieldName('parameter');
    if (one) return one.text === name ? null : undefined;
    for (const a of real(p.childForFieldName('parameters'))) {
      const p = a.childForFieldName('pattern') ?? a;
      // what the types of the others are is not asked
      if (boundIn(p, name, null) !== undefined) return boundIn(p, name, typed(a.childForFieldName('type')));
    }
    return undefined;
  }
  if (type === 'for_in_statement') return boundIn(p.childForFieldName('left'), name, null);
  if (type === 'catch_clause') return boundIn(p.childForFieldName('parameter'), name, null);
  for (const { d, may } of declarationsIn(p)) {
    const got = may(name) ? declaredBy(d, name) : undefined;
    // `let client; beforeEach(() => { client = new QueryClient(); })`
    if (got !== undefined) return got ?? assignedIn(p, name);
  }
  return undefined;
}

function assignedIn(scope, name) {
  if (!new RegExp(`(^|[^\\w$.])${name.replace(/\$/g, '\\$')}\\s*=[^=>]`).test(scope.text)) return null;
  const at = scope.descendantsOfType('assignment_expression').find((a) => a.childForFieldName('left')?.text === name);
  return at ? originOf(at.childForFieldName('right')) : null;
}

/** What the scopes around a node say of a name, from the inside out; undefined where none declares it. */
function found(n, name) {
  const file = fileOf(n.tree);
  for (let p = n.parent; p; p = p.parent) {
    const type = p.type;
    if (!SCOPES.has(type)) continue;
    const id = `${p.id} ${name}`;
    if (file.busy.has(id)) return null; // named in what it is made of
    if (!file.known.has(id)) {
      file.busy.add(id);
      let got = inScope(p, name);
      if (got === undefined && type === 'program') got = (file.imports ??= importsOf(p)).get(name);
      file.known.set(id, got);
      file.busy.delete(id);
    }
    const got = file.known.get(id);
    if (got !== undefined) return got;
  }
  return undefined;
}
const lookup = (n, name) => found(n, name) ?? null;
const isDeclared = (n, name) => found(n, name) !== undefined;

/** Values that come from nowhere. */
const NO_ORIGIN = new Set(['object', 'array', 'string', 'template_string', 'number', 'true', 'false', 'null', 'regex']);
const MOST_STATEMENTS = 3; // a function that gives a store or passes an action on says little else
/** Whether a function may give a store or pass an action on: a component does not, and there are many of them. */
const mayTell = (name, n) => { if (/^[A-Z]/.test(name)) return false; const body = n.childForFieldName('body'); return body?.type !== 'statement_block' || body.namedChildCount <= MOST_STATEMENTS; };

/**
 * What the names a file exports come from, for the files that import them, where they are worth it.
 * @param {import('web-tree-sitter').Node} root
 * @param {import('./pack-rows.mjs').Rules} rules
 * @returns {Record<string, Origin>}
 */
export function exportedOrigins(root, rules) {
  const out = [];
  const keep = (name, o) => { const kept = worth(o, rules); if (kept) out.push([name, kept]); };
  for (const s of root.namedChildren) {
    if (s.type !== 'export_statement') continue;
    const d = s.childForFieldName('declaration');
    const type = d?.type;
    if (type === 'interface_declaration' && !d.namedChildren.some((c) => c.type === 'extends_type_clause')) continue;
    if (type === 'lexical_declaration' || type === 'variable_declaration') {
      for (const v of real(d)) {
        const p = v.childForFieldName('name');
        const value = v.childForFieldName('value');
        if (NO_ORIGIN.has(value?.type) || (value && FUNCTIONS.has(value.type) && !mayTell(p.text, value))) continue;
        for (const name of p.type === 'identifier' ? [p.text] : p.descendantsOfType(['identifier', 'shorthand_property_identifier_pattern']).map((x) => x.text)) keep(name, declaredBy(d, name));
      }
    } else if (d) {
      const name = d.childForFieldName('name')?.text;
      if (name && !(FUNCTIONS.has(type) && !mayTell(name, d))) keep(name, declaredBy(d, name));
    } else if (!s.childForFieldName('source')) {
      const value = s.childForFieldName('value');
      if (value) keep('default', value.type === 'identifier' ? lookup(value, value.text) : originOf(value));
      for (const c of real(s.namedChildren.find((x) => x.type === 'export_clause'))) {
        const name = unquoted(c.childForFieldName('name'));
        const o = lookup(c, name);
        // an import passed on is followed as the export it is
        if (!o?.imp) keep(name, o);
      }
    }
  }
  return Object.fromEntries(out);
}

/** A module that is a file of the repository by the way it is written; one by a bare name is mostly a package. */
export const OWN_MODULE = /^([.~#]|@\/)/;

/**
 * What is worth keeping of the origin of an exported name: what may lead to a known library, or is a class of the
 * language. What a function of a library makes that is a key, or a method of the repository gives, is called for nothing.
 * @param {Origin} o
 * @param {import('./pack-rows.mjs').Rules} rules
 * @returns {Origin}
 */
function worth(o, rules) {
  const { isLibrary, makes } = rules;
  const go = (x) => worth(x, rules);
  if (!o) return null;
  if (o.builtin) return o;
  if (o.imp) return isLibrary(o.imp) || OWN_MODULE.test(o.imp) ? o : null;
  if (o.any) return anyOf(o.any.map(go));
  if (o.of) return memberOf(go(o.of), o.at);
  if ('alias' in o) { const alias = go(o.alias); return alias && { alias }; }
  if (o.inst) { const inst = go(o.inst); return inst && { inst }; }
  if (o.made) {
    if (o.made.here) return go(o.made.gives);
    const made = go(o.made);
    let root = made;
    while (root?.of) root = root.of;
    return !made || (root.imp && (isLibrary(root.imp) ? makes.has(root.name) : made.of)) ? null : { made };
  }
  const parts = ['gives', 'passes', 'base'].map((k) => [k, go(o[k])]).filter(([, v]) => v);
  return parts.length ? { here: true, ...Object.fromEntries(parts) } : null;
}

// --- Following ---

const PENDING = { pending: true };

/**
 * What an origin comes to.
 * @param {(file: string, o: {imp: string, name: string}, ats: string[]) => {file: string, o: Origin, ats: string[]}|Found|typeof PENDING} imported
 *   what a name of a module is, with the members after it
 */
function settler(imported) {
  const joined = (got, more) => ({ spec: got.spec, path: got.path ? got.path + more : more.replace(/^\./, '') });
  function settle(file, o, depth = 0) {
    if (!o || depth > 2 * DEPTH) return null;
    const go = (x, at = file) => settle(at, x, depth + 1);
    const members = (at, inner, ats) => go(ats.reduce(memberOf, inner), at);
    const ats = [];
    let root = o;
    for (; root?.of; root = root.of) ats.unshift(root.at);
    if (root?.imp) {
      const got = imported(file, root, ats);
      return got && 'o' in got ? members(got.file, got.o, got.ats) : got;
    }
    if (o.any) {
      const all = o.any.map((x) => go(x));
      return all.find((g) => g?.spec) ?? all.find((g) => g === PENDING) ?? all.find(Boolean) ?? null;
    }
    if (o.builtin) return { here: true, builtin: true };
    if (o.here) return { ...o, file };
    if ('alias' in o) { const type = go(o.alias); return type === PENDING ? type : type && { type }; }
    if (o.made) {
      const f = go(o.made);
      if (f?.spec) return joined(f, '()');
      return f?.gives ? go(f.gives, f.file) : f === PENDING ? f : null;
    }
    if (o.inst) {
      const c = go(o.inst);
      if (c?.builtin) return c;
      if (c?.spec) return joined(c, '#');
      if (c?.type) return c.type;
      if (!c?.base) return c === PENDING ? c : null;
      const base = go(c.base, c.file);
      return base?.spec ? joined(base, '#') : base === PENDING ? base : null;
    }
    if (o.of) {
      const on = go(o.of);
      if (on?.spec) return joined(on, `.${o.at}`);
      // a member of a class of the language is its own; of what the repository makes it may be anything
      return on === PENDING || on?.builtin ? on : null;
    }
    return null;
  }
  /** Through functions that only hand on what they are given, to what they hand it to. */
  return (file, o) => {
    let got = settle(file, o);
    for (let i = 0; got?.passes && i < DEPTH; i++) got = settle(got.file, got.passes);
    if (got?.type) return null;
    return got?.here ? { here: true, ...(got.builtin && { builtin: true }) } : got;
  };
}

/** What a name of a library's module is. */
const exported = ({ imp, name }, ats) => ({ spec: imp, path: [...(name === '*' ? [] : [name]), ...ats].join('.') });

const inFile = new WeakMap();
/**
 * What an origin comes to by the file alone; undefined where other files may tell.
 * @param {Origin} o
 * @param {import('./pack-rows.mjs').Rules} rules
 * @returns {Found|undefined}
 */
export function settledInFile(o, rules) {
  if (!inFile.has(rules)) inFile.set(rules, settler((_, imp, ats) => (rules.isLibrary(imp.imp) ? exported(imp, ats) : PENDING)));
  const got = inFile.get(rules)('', o);
  return got === PENDING ? undefined : got;
}

/**
 * The calls of a file that are of a library, or may be by what other files say.
 * @param {{nodes: import('web-tree-sitter').Node[], types: string[]}} walk
 * @param {import('./pack-rows.mjs').Rules} rules
 * @returns {Array<{of: Origin, as?: string, line: number}>} as: the name the file gives the default export it is of
 */
export function libraryCalls({ nodes, types }, rules) {
  return nodes.filter((_, i) => types[i] === 'call_expression').flatMap((c) => {
    const of = originOf(c.childForFieldName('function'));
    const got = settledInFile(of, rules);
    if (got !== undefined && !got?.spec) return [];
    const imports = got?.path.startsWith('default') ? fileOf(c.tree).imports : null;
    const as = imports && [...imports].find(([, o]) => o.imp === got.spec && o.name === 'default')?.[0];
    return [{ of, ...(as && { as }), line: c.startPosition.row + 1 }];
  });
}

/**
 * What origins come to across the files.
 * @param {import('./facts.mjs').Fact[]} facts
 * @param {ReturnType<typeof import('./names.mjs').declarationFinder>} declared one that takes the packages of known libraries for outside
 * @param {(file: string) => string|null} libraryOf the known library whose own source a file is
 * @param {import('./pack-rows.mjs').Rules} rules
 * @returns {{of: (file: string, o: Origin) => Found, named: (file: string, ref: string) => Found}} named: of a name as a file writes it
 */
export function originFinder(facts, declared, libraryOf, { isLibrary }) {
  const byPath = new Map(facts.map((f) => [f.path, f]));
  const at = (to) => {
    if (!to) return null;
    if (to.outside) return { spec: to.from, path: to.name };
    const spec = libraryOf(to.file);
    if (spec) return { spec, path: to.name };
    const [head, ...ats] = to.name.split('.');
    const f = byPath.get(to.file);
    if (f.origins && Object.hasOwn(f.origins, head)) return { file: to.file, o: f.origins[head], ats };
    return !ats.length && f.defs.some((d) => d.name === head && d.kind === 'function') ? { here: true } : null;
  };
  const settle = settler((file, { imp, name }, ats) => (isLibrary(imp) ? exported({ imp, name }, ats) : at(declared.from(file, imp, [name, ...ats]))));
  const known = new Map();
  const of = (file, o) => {
    if (!o) return null;
    const id = `${file}\0${JSON.stringify(o)}`;
    if (!known.has(id)) known.set(id, settle(file, o));
    return known.get(id);
  };
  return {
    of,
    named(file, ref) {
      const got = at(declared(file, ref));
      return got && 'o' in got ? of(got.file, got.ats.reduce(memberOf, got.o)) : got;
    },
  };
}

// --- Libraries ---

/** Whether any of these specifiers is of a library. */
export const usesLibrary = (library, specs) => specs.some((spec) => library.packages.includes(packageOf(spec)));

/** What React makes a state of one component with: it is of no store. */
const OWN_STATE = /^(default\.)?use(Reducer|State|ActionState|Optimistic)\(\)/;

/**
 * Whether what a row of a library names is what a call is of.
 * @param {{packages: string[], ways: string[], defaults: string[]}} library of a row (pack-rows.mjs)
 * @param {Found} got
 * @param {string|undefined} called the name it is called by, which is all a default export has
 * @param {import('./pack-rows.mjs').Rules} rules
 * @returns {'yes'|'no'|'unknown'}
 */
export function verdictOf(library, got, called, { isLibrary }) {
  if (!got) return 'unknown';
  if (got.here) return 'no';
  const { spec, path } = got;
  if (library.packages.includes(packageOf(spec))) {
    return library.ways.includes(path) || library.ways.includes(`${spec} ${path}`) || (path === 'default' && library.defaults.includes(called)) ? 'yes' : 'no';
  }
  if (isLibrary(spec) || (packageOf(spec) === 'react' && OWN_STATE.test(path))) return 'no';
  // what another package exports or an object of its class is its own; what it hands back or holds may be anything
  return /^[\w$]+(#\.[\w$]+)?$/.test(path) ? 'no' : 'unknown';
}
