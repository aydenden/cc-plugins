/**
 * Ground truth for C# without a compiler: which repo files each type name in a source means, and
 * which classes the ASP.NET container would hand to each injection point. Pure: parsed trees and
 * project files come in, data goes out.
 *
 * Names are looked up in the order of the C# specification (7.8): type parameters, member types of
 * the enclosing types with the inherited ones, then outwards through the namespaces, each with its
 * own usings, the project's global usings last. Types are told apart by their type parameter count
 * and must lie in the file's project or one it references. It shares the parser with code-map only.
 *
 * Not modelled: conditional compilation, generated code, and what a type inherits from a library.
 * `Name.Member` may read a property a library base class has, so a file reached only that way from a
 * class with such a base is reported as unsure rather than as truth.
 */
import path from 'node:path';

const TYPE_DECL = new Set(['class_declaration', 'interface_declaration', 'enum_declaration', 'record_declaration', 'struct_declaration', 'record_struct_declaration', 'delegate_declaration']);
const MEMBER_NAMES = new Set(['property_declaration', 'method_declaration', 'event_declaration', 'enum_member_declaration', 'parameter', 'variable_declarator']);
const REGISTER = /^(Try)?Add(Keyed)?(Scoped|Transient|Singleton)$/;
const DESCRIBE = /^(Scoped|Transient|Singleton|Describe)$/;
const ITSELF = /^Add(HostedService|DbContext|DbContextPool|\w*DbContext|HttpClient)$/;
const LOCATE = /^Get(Required)?(Keyed)?Services?$/;
const WRAPPERS = new Set(['IEnumerable', 'Lazy', 'Func', 'IReadOnlyList', 'IReadOnlyCollection']);
const MAP = /^Map(Get|Post|Put|Patch|Delete|Methods)?$/;

/** @typedef {{chain: Array<{name: string, arity: number}>, args: Ref[]}} Ref a type as written */

const last = (xs) => xs[xs.length - 1];
const named = (n, ...types) => (n ? n.namedChildren.filter((c) => types.includes(c.type)) : []);
const key = ({ name, arity }) => (arity ? `${name}\`${arity}` : name);

/** Every type a type node names, the outermost first; [] for predefined types and `var`. */
function refsOf(n) {
  if (!n) return [];
  switch (n.type) {
    case 'identifier': return [{ chain: [{ name: n.text, arity: 0 }], args: [] }];
    case 'generic_name': {
      const list = named(n, 'type_argument_list')[0];
      const args = list.namedChildren.map((a) => refsOf(a));
      // `typeof(I<,>)` writes no arguments, only the commas between them
      const arity = list.namedChildren.length || list.text.split(',').length;
      return [{ chain: [{ name: n.namedChildren[0].text, arity }], args: args.map((a) => a[0]).filter(Boolean) }, ...args.flat()];
    }
    case 'qualified_name': case 'member_access_expression': {
      const [q, name] = [n.childForFieldName('qualifier') ?? n.childForFieldName('expression'), n.childForFieldName('name')];
      const [left, right] = [refsOf(q), refsOf(name)];
      if (!left.length || !right.length) return [];
      return [{ chain: [...left[0].chain, ...right[0].chain], args: right[0].args }, ...left.slice(1), ...right.slice(1)];
    }
    case 'alias_qualified_name': return refsOf(n.childForFieldName('name'));
    case 'primary_constructor_base_type': return refsOf(n.childForFieldName('type') ?? n.namedChildren[0]);
    case 'nullable_type': case 'array_type': case 'pointer_type': case 'ref_type': case 'scoped_type':
      return refsOf(n.childForFieldName('type'));
    case 'tuple_type': return n.namedChildren.flatMap((e) => refsOf(e.childForFieldName('type')));
    default: return [];
  }
}
const refOf = (n) => refsOf(n)[0] ?? null;

/** What a registration's argument builds: `new T()`, `sp => new T()`, `sp => sp.GetRequiredService<T>()`. */
function madeBy(arg) {
  let n = arg?.type === 'argument' ? last(arg.namedChildren) : arg;
  while (n && ['lambda_expression', 'cast_expression', 'parenthesized_expression', 'block', 'return_statement'].includes(n.type)) {
    n = n.type === 'lambda_expression' ? n.childForFieldName('body') : n.type === 'block' ? last(named(n, 'return_statement')) : last(n.namedChildren);
  }
  if (n?.type === 'object_creation_expression') return refOf(n.childForFieldName('type'));
  if (n?.type === 'invocation_expression') {
    const name = calleeOf(n);
    if (name && (LOCATE.test(name.text) || name.text === 'CreateInstance')) return name.args[0] ?? null;
  }
  return null;
}

/** The method a call names, with its type arguments. */
function calleeOf(call) {
  const f = call.childForFieldName('function');
  const n = f?.type === 'member_access_expression' ? f.childForFieldName('name') : f;
  if (n?.type === 'identifier') return { text: n.text, args: [] };
  if (n?.type === 'generic_name') return { text: n.namedChildren[0].text, args: named(n, 'type_argument_list')[0].namedChildren.map(refOf) };
  return null;
}

/** Read one parsed source into data. */
export function readCSharp(file, root) {
  const out = { file, spaces: [], types: [], mentions: [], registers: [], asks: [], handlers: [], methods: new Map(), extensions: [], calls: [] };
  const top = { space: '', usings: [], outer: null };
  out.spaces.push(top);

  const attributes = (n) => named(n, 'attribute_list').flatMap((l) => named(l, 'attribute').map((a) => last(refOf(a.childForFieldName('name'))?.chain ?? [{ name: '' }]).name));
  const paramsOf = (n) => named(n?.childForFieldName?.('parameters') ?? named(n, 'parameter_list')[0], 'parameter')
    .map((p) => ({ type: refOf(p.childForFieldName('type')), anns: attributes(p), self: p.children.some((c) => c.text === 'this') }));
  const typeParams = (n) => named(n, 'type_parameter_list').flatMap((l) => l.namedChildren.map((p) => p.childForFieldName('name')?.text));
  const modifiers = (n) => named(n, 'modifier').map((m) => m.text);

  function using(n, scope) {
    const alias = n.childForFieldName('name');
    const target = refOf(last(n.namedChildren));
    if (target) scope.usings.push({ target, alias: alias?.text ?? null, static: n.children.some((c) => c.type === 'static'), global: n.children.some((c) => c.type === 'global') });
  }

  function declare(n, at) {
    const params = typeParams(n);
    const mods = modifiers(n);
    const t = {
      file, name: n.childForFieldName('name').text, arity: params.length, params, outer: at.type, scope: at.scope,
      concrete: /^(class|record)/.test(n.type) && !mods.includes('abstract') && !mods.includes('static'), kind: n.type.split('_')[0],
      anns: attributes(n), supers: named(n, 'base_list').flatMap((b) => b.namedChildren.map(refOf)).filter(Boolean), names: new Set(), ctor: [],
    };
    const body = n.childForFieldName('body');
    const ctors = named(body, 'constructor_declaration').filter((c) => !modifiers(c).includes('static'));
    const primary = named(n, 'parameter_list')[0];
    // the container takes the constructor with the most parameters it can fill
    t.ctor = primary ? paramsOf(n) : ctors.map(paramsOf).toSorted((a, b) => b.length - a.length)[0] ?? [];
    out.types.push(t);
    return t;
  }

  function visit(n, at) {
    if (n.type === 'using_directive') return using(n, at.scope);
    if (n.type === 'file_scoped_namespace_declaration' || n.type === 'namespace_declaration') {
      const name = n.childForFieldName('name').text.replace(/\s/g, '');
      const scope = { space: at.scope.space ? `${at.scope.space}.${name}` : name, usings: [], outer: at.scope };
      out.spaces.push(scope);
      const inside = { ...at, scope };
      for (const c of n.namedChildren) if (c.type === 'declaration_list') c.namedChildren.forEach((d) => visit(d, inside)); else if (c.id !== n.childForFieldName('name').id) visit(c, inside);
      return inside;
    }
    let here = at;
    if (TYPE_DECL.has(n.type)) here = { ...at, type: declare(n, at), params: at.params };
    else if (named(n, 'type_parameter_list').length) here = { ...at, params: [...at.params, ...typeParams(n)] };
    const say = (refs, how) => { for (const r of refs) out.mentions.push({ chain: r.chain, at: here, how }); };

    if (MEMBER_NAMES.has(n.type)) here.type?.names.add(n.childForFieldName('name')?.text);
    for (const f of ['type', 'returns']) say(refsOf(n.childForFieldName(f)), 'type');
    if (n.type === 'base_list') say(n.namedChildren.flatMap(refsOf), 'type');
    if (n.type === 'type_argument_list') say(n.namedChildren.flatMap(refsOf), 'type');
    if (n.type === 'attribute') say(refsOf(n.childForFieldName('name')), 'attribute');
    if (n.type === 'as_expression' || n.type === 'is_expression') say(refsOf(n.childForFieldName('right')), 'type');
    if (n.type === 'explicit_interface_specifier') say(refsOf(n.namedChildren[0]), 'type');
    if (n.type === 'constant_pattern') say(refsOf(n.namedChildren[0]), 'expression');
    if (n.type === 'member_access_expression' && n.parent.type !== 'member_access_expression') say(refsOf(n), 'expression');
    if (n.type === 'invocation_expression') {
      const callee = calleeOf(n);
      const args = named(n.childForFieldName('arguments'), 'argument');
      if (callee?.text === 'nameof') say(refsOf(args[0]?.namedChildren[0]), 'expression');
      if (callee) call(n, callee, args, here);
    }
    if (n.type === 'method_declaration') {
      const params = paramsOf(n);
      const name = n.childForFieldName('name').text;
      out.methods.set(`${here.type?.name}.${name}`, { params, at: here });
      if (params[0]?.self) out.extensions.push({ name, type: here.type, on: params[0].type });
      for (const p of params) if (p.anns.includes('FromServices') && p.type) out.asks.push({ type: p.type, how: 'method', at: here });
    }
    let inner = here;
    for (const c of n.namedChildren) { const next = visit(c, inner); if (next) inner = next; }
  }

  function call(n, callee, args, at) {
    if (n.childForFieldName('function').type === 'member_access_expression') out.calls.push({ name: callee.text, at });
    const typeofs = args.map((a) => a.namedChildren[0]).filter((a) => a?.type === 'typeof_expression').map((a) => refOf(a.childForFieldName('type')));
    const receiver = n.childForFieldName('function').childForFieldName?.('expression')?.text ?? '';
    if (REGISTER.test(callee.text) || (DESCRIBE.test(callee.text) && receiver.endsWith('ServiceDescriptor'))) {
      const [service, impl] = callee.args.length ? callee.args : typeofs;
      const made = args.map(madeBy).find(Boolean) ?? null;
      out.registers.push({
        service: service ?? made, impl: impl ?? made ?? (callee.args.length === 1 && !args.length ? service : typeofs.length === 1 ? service : null), at,
        form: impl ? (callee.args.length ? 'pair' : 'typeof') : callee.args.length && !args.length ? 'itself' : made ? 'factory' : 'opaque',
      });
    } else if (ITSELF.test(callee.text) && callee.args.length) {
      out.registers.push({ service: callee.args[0], impl: last(callee.args), at, form: callee.args.length > 1 ? 'pair' : 'itself' });
    }
    if (LOCATE.test(callee.text) && callee.args[0]) out.asks.push({ type: callee.args[0], how: 'locator', at });
    if (MAP.test(callee.text)) for (const a of args) {
      const f = last(a.namedChildren);
      if (f?.type === 'lambda_expression') for (const p of paramsOf(f)) { if (p.type) out.asks.push({ type: p.type, how: 'endpoint', at }); }
      else if (f?.type === 'identifier') out.handlers.push({ method: `${at.type?.name}.${f.text}` });
    }
  }
  visit(root, { type: null, params: [], scope: top });
  return out;
}

/** Each project file's folder, references, global usings and linked sources; pure over their texts. */
export function readProjects(files, text) {
  const projects = new Map();
  const props = files.filter((f) => /(^|\/)Directory\.Build\.(props|targets)$/.test(f)).map((f) => [path.posix.dirname(f), text(f)]);
  const usingsOf = (xml) => [...xml.matchAll(/<Using\s+Include="([^"]+)"([^>]*)>/g)].map(([, name, rest]) => ({ name, static: /Static="true"/i.test(rest), alias: /Alias="([^"]+)"/.exec(rest)?.[1] ?? null }));
  for (const f of files.filter((x) => x.endsWith('.csproj'))) {
    const dir = path.posix.dirname(f);
    const xml = text(f);
    const at = (p) => path.posix.normalize(path.posix.join(dir, p.replaceAll('\\', '/')));
    const above = props.filter(([d]) => d === '.' || dir === d || dir.startsWith(`${d}/`)).map(([, x]) => x);
    projects.set(f, {
      dir, refs: [...xml.matchAll(/<ProjectReference\s+Include="([^"]+)"/g)].map(([, p]) => at(p)),
      links: [...xml.matchAll(/<Compile\s+Include="([^"]+)"/g)].map(([, p]) => at(p)), usings: [xml, ...above].flatMap(usingsOf),
    });
  }
  return projects;
}

/** Name lookup over a whole repo. */
export function csharpIndex(read, projects = new Map()) {
  const byDepth = [...projects].toSorted((a, b) => b[1].dir.length - a[1].dir.length);
  const matches = (glob, f) => (glob.includes('*') ? new RegExp(`^${glob.replace(/[.+^$()|[\]{}]/g, '\\$&').replace(/\*\*\//g, '(.*/)?').replace(/(?<!\.)\*/g, '[^/]*')}$`).test(f) : glob === f);
  const homes = new Map(read.map(({ file }) => {
    const own = byDepth.find(([, p]) => p.dir === '.' || file.startsWith(`${p.dir}/`))?.[0];
    const linked = byDepth.filter(([, p]) => p.links.some((l) => matches(l, file))).map(([n]) => n);
    return [file, new Set([own, ...linked].filter(Boolean))];
  }));
  const reaches = new Map();
  const reachOf = (p) => {
    if (!reaches.has(p)) { const seen = new Set([p]); reaches.set(p, seen); const left = [p]; while (left.length) for (const r of projects.get(left.pop())?.refs ?? []) if (!seen.has(r)) { seen.add(r); left.push(r); } }
    return reaches.get(p);
  };
  const visible = new Map();
  const sees = (from, to) => {
    if (!homes.get(from).size || !homes.get(to).size) return true;
    if (!visible.has(from)) visible.set(from, new Set([...homes.get(from)].flatMap((p) => [...reachOf(p)])));
    return [...homes.get(to)].some((p) => visible.get(from).has(p));
  };

  /** Whether some project compiles against both files, so one container can hold both. */
  const together = (a, b) => {
    const [x, y] = [homes.get(a), homes.get(b)];
    return !x.size || !y.size || [...projects.keys()].some((p) => [x, y].every((of) => [...of].some((h) => reachOf(p).has(h))));
  };

  // full name → its declarations: the parts of a partial type, or one name in several projects
  const byFull = new Map();
  const spaces = new Set();
  const types = read.flatMap((r) => r.types);
  for (const t of types) {
    t.full = t.outer ? `${t.outer.full}+${key(t)}` : [t.scope.space, key(t)].filter(Boolean).join('.');
    byFull.set(t.full, [...(byFull.get(t.full) ?? []), t]);
  }
  for (const s of read.flatMap((r) => r.spaces)) for (let n = s.space; n; n = n.includes('.') ? n.slice(0, n.lastIndexOf('.')) : '') spaces.add(n);
  const get = (full, from) => { const l = (byFull.get(full) ?? []).filter((t) => sees(from, t.file)); return l.length ? l : null; };

  const globals = new Map();
  for (const r of read) for (const u of r.spaces.flatMap((s) => s.usings)) if (u.global) for (const p of homes.get(r.file)) globals.set(p, [...(globals.get(p) ?? []), u]);
  for (const [p, { usings }] of projects) for (const u of usings) globals.set(p, [...(globals.get(p) ?? []), { alias: u.alias, static: u.static, global: true, target: { chain: u.name.split('.').map((name) => ({ name, arity: 0 })), args: [] } }]);

  /** The types a chain names below a namespace: `N` + [A, B] tries N.A.B, N.A+B … */
  function below(space, chain, from) {
    let at = space;
    for (let i = 0; i < chain.length; i++) {
      const hit = get([at, key(chain[i])].filter(Boolean).join('.'), from);
      if (hit) return into(hit, chain.slice(i + 1), from);
      at = [at, chain[i].name].filter(Boolean).join('.');
      if (!spaces.has(at)) return null;
    }
    return null;
  }
  function into(types, rest, from) {
    let at = types;
    for (const part of rest) { const next = member(at, part, from); if (!next) break; at = next; }
    return at;
  }
  function member(ts, part, from, seen = new Set()) {
    for (const t of ts) {
      if (seen.has(t.full)) continue;
      const own = get(`${t.full}+${key(part)}`, from);
      if (own) return own;
    }
    for (const t of ts) {
      if (seen.has(t.full)) continue;
      seen.add(t.full);
      for (const s of supersOf(t)) { const hit = member(s, part, from, seen); if (hit) return hit; }
    }
    return null;
  }

  function throughUsings(usings, chain, from, how) {
    for (const u of usings) if (u.alias === chain[0].name && !chain[0].arity) {
      const hit = below('', u.target.chain, from);
      return { types: hit && into(hit, chain.slice(1), from), how, settled: true };
    }
    for (const u of usings) if (!u.alias) {
      const base = u.target.chain.map((c) => c.name).join('.');
      if (u.static) { const holder = below('', u.target.chain, from); const hit = holder && member(holder, chain[0], from); if (hit) return { types: into(hit, chain.slice(1), from), how }; continue; }
      const hit = get(`${base}.${key(chain[0])}`, from);
      if (hit) return { types: into(hit, chain.slice(1), from), how };
    }
    return null;
  }

  /** @returns {{types?: object[], how?: string, param?: true}} */
  function lookup(chain, { type, params, scope }, file, { header = false } = {}) {
    const [first] = chain;
    if (!first.arity && chain.length === 1 && params.includes(first.name)) return { param: true };
    for (let t = type, inner = true; t; t = t.outer, inner = false) {
      if (!first.arity && chain.length === 1 && t.params.includes(first.name)) return { param: true };
      if (inner && header) continue;
      const hit = member(get(t.full, file) ?? [t], first, file);
      if (hit) return { types: into(hit, chain.slice(1), file), how: 'nested' };
    }
    const own = scope.space;
    for (let s = scope; s; s = s.outer) {
      const stop = s.outer?.space ?? null;
      for (let space = s.space; space !== stop && space !== null; space = space.includes('.') ? space.slice(0, space.lastIndexOf('.')) : space === '' ? null : '') {
        if (space === '' && s.outer) break;
        const hit = below(space, chain, file);
        if (hit) return { types: hit, how: chain.length > 1 && !get([space, key(first)].filter(Boolean).join('.'), file) ? 'qualified' : space === own ? 'same namespace' : 'enclosing namespace' };
        if (space === s.space) {
          const via = throughUsings(s.usings.filter((u) => !u.global), chain, file, 'using');
          if (via) return via;
        }
      }
      if (!s.outer && s.space === '') {
        const via = throughUsings([...homes.get(file)].flatMap((p) => globals.get(p) ?? []), chain, file, 'global using');
        if (via) return via;
      }
    }
    return {};
  }

  const supers = new Map();
  function supersOf(t) {
    if (!supers.has(t)) {
      supers.set(t, []); // a class looking itself up through its own header ends here
      supers.set(t, t.supers.map((s) => lookup(s.chain, { type: t, params: [], scope: t.scope }, t.file, { header: true }).types).filter(Boolean));
    }
    return supers.get(t);
  }
  /** Whether everything a type inherits is in the repo, so its member names are all known. */
  const closed = (t, seen = new Set()) => {
    if (!t || seen.has(t.full)) return true;
    seen.add(t.full);
    return (byFull.get(t.full) ?? [t]).every((p) => p.supers.length === supersOf(p).length && supersOf(p).flat().every((s) => closed(s, seen)));
  };
  const hasName = (t, name, seen = new Set()) => {
    if (!t || seen.has(t.full)) return false;
    seen.add(t.full);
    return (byFull.get(t.full) ?? [t]).some((p) => p.names.has(name) || supersOf(p).flat().some((s) => hasName(s, name, seen))) || hasName(t.outer, name, seen);
  };
  return { read, types, lookup, supersOf, closed, hasName, parts: (t) => byFull.get(t.full), below, sees, together };
}

/** File → the repo files whose types it names, and the ones a library's member could explain instead. */
export function csharpEdges(index) {
  const edges = new Map();
  const unsure = new Map();
  for (const { file, spaces, mentions } of index.read) {
    const to = new Map();
    const maybe = new Set();
    const add = (types, how) => { for (const t of types ?? []) if (t.file !== file && !to.has(t.file)) to.set(t.file, how); };
    for (const u of spaces.flatMap((s) => s.usings)) if (u.static || u.alias) add(index.below('', u.target.chain, file), 'using');
    for (const { chain, at, how } of mentions) {
      if (how === 'attribute') {
        const long = [...chain.slice(0, -1), { ...last(chain), name: `${last(chain).name}Attribute` }];
        const full = index.lookup(chain, at, file);
        if (full.types) add(full.types, full.how); else add(index.lookup(long, at, file).types, 'attribute, suffix left out');
        continue;
      }
      if (how === 'expression') {
        if (!/^[A-Z]/.test(chain[0].name)) continue;
        if (index.hasName(at.type, chain[0].name)) continue;
        const hit = index.lookup(chain, at, file);
        if (hit.types && !index.closed(at.type)) hit.types.forEach((t) => maybe.add(t.file)); else add(hit.types, hit.how);
        continue;
      }
      const hit = index.lookup(chain, at, file);
      add(hit.types, hit.how);
    }
    for (const f of to.keys()) maybe.delete(f);
    maybe.delete(file);
    edges.set(file, to);
    unsure.set(file, maybe);
  }
  return { edges, unsure };
}

/**
 * Every injection point and the classes registered for it, in the shape of java-oracle.mjs
 * springInjections. `config` means the type is registered but the call does not spell the class;
 * `none` that no call registers it (a scan, a library, or nothing). A type of a library is known by its
 * name and type parameter count, among files one project holds together; it is `outside` unless a call
 * registers a class of the repo for it, or no class at all.
 * @returns {{points: object[], forms: Record<string, number>}}
 */
export function aspnetInjections(index, { skip = () => false } = {}) {
  const read = index.read.filter((r) => !skip(r.file));
  const types = read.flatMap((r) => r.types);
  const library = new Map();
  const libraryType = (chain) => {
    const full = `library ${key(last(chain))}`;
    if (!library.has(full)) library.set(full, { full, library: true, file: null, kind: null });
    return library.get(full);
  };
  const find = (ref, at, file) => {
    const hit = ref ? index.lookup(ref.chain, at, file) : { param: true };
    return hit.types ?? (hit.param ? null : [libraryType(ref.chain)]);
  };
  const reach = (t, seen = new Map()) => {
    if (seen.has(t.full)) return seen;
    seen.set(t.full, t);
    for (const p of t.library ? [] : index.parts(t)) for (const s of p.supers) {
      const at = { type: p, params: [], scope: p.scope };
      const hit = index.lookup(s.chain, at, p.file, { header: true });
      for (const up of hit.types ?? (hit.param ? [] : [libraryType(s.chain)])) reach(up, seen);
    }
    return seen;
  };
  // a partial class stands as the part with its constructor, else the one naming its base
  const homeOf = (t) => (index.parts(t).find((p) => p.ctor.length) ?? index.parts(t).find((p) => p.supers.length) ?? t).file;

  const provided = new Map(); // service → {classes, configs}
  const beans = new Set();
  const forms = Object.create(null);
  for (const { file, registers } of read) for (const { service, impl, at, form } of registers) {
    forms[form] = (forms[form] ?? 0) + 1;
    const s = find(service, at, file)?.[0];
    const c = find(impl, at, file)?.find((t) => !t.library);
    if (c) beans.add(c.full);
    if (!s || s.library) forms['service outside the repo'] = (forms['service outside the repo'] ?? 0) + 1;
    if (!s) continue;
    if (!provided.has(s.full)) provided.set(s.full, { classes: new Map(), configs: new Set(), unwritten: new Set() });
    const p = provided.get(s.full);
    p.configs.add(file);
    if (!impl) p.unwritten.add(file);
    if (c?.concrete) p.classes.set(c.full, c);
  }
  const under = new Map();
  for (const t of types) if (t.concrete) for (const s of reach(t).keys()) if (s !== t.full) under.set(s, new Set([...(under.get(s) ?? []), homeOf(t)]));

  const unwrap = (ref) => { let r = ref; while (WRAPPERS.has(last(r.chain).name) && r.args.length) r = last(r.args); return r; };
  const asks = [];
  const activated = (t) => beans.has(t.full) || t.anns.includes('ApiController') || /Controller$/.test(t.name);
  for (const t of types) if (t.concrete) for (const { type } of t.ctor) if (type) {
    const at = { type: t, params: [], scope: t.scope };
    const known = activated(t);
    // a class something else activates — a handler, a hub, a middleware — shows by asking for a registered type
    if (known || provided.has(find(unwrap(type), at, t.file)?.[0]?.full)) asks.push({ type, how: known ? 'constructor' : 'constructor of an unregistered class', at, file: t.file, bean: t.full });
  }
  for (const r of read) {
    for (const a of r.asks) if (a.how !== 'endpoint' || provided.has(find(unwrap(a.type), a.at, r.file)?.[0]?.full)) asks.push({ ...a, file: r.file, bean: a.at.type?.full ?? '' });
    for (const { method } of r.handlers) {
      const m = r.methods.get(method);
      for (const { type } of m?.params ?? []) if (type && provided.has(find(unwrap(type), m.at, r.file)?.[0]?.full)) asks.push({ type, how: 'endpoint', at: m.at, file: r.file, bean: method });
    }
  }
  const points = asks.map(({ type, how, at, file, bean }) => {
    const ref = unwrap(type);
    const hit = find(ref, at, file)?.[0] ?? null;
    const p = hit && provided.get(hit.full);
    const classes = [...(p?.classes.values() ?? [])].filter((c) => !hit.library || index.together(file, c.file));
    const cls = !hit || (hit.library && !classes.length && ![...(p?.unwritten ?? [])].some((f) => index.together(file, f))) ? 'outside' : !p ? 'none' : !classes.length ? 'config' : classes.length > 1 ? 'many' : classes[0].full === hit.full ? 'itself' : 'one';
    return {
      file, bean, how, wants: last(ref.chain).name, type: hit?.file ?? null, typeKind: hit?.kind ?? null, class: cls,
      impls: [...new Set(classes.map(homeOf))], via: [...(p?.configs ?? [])], subtypes: cls === 'outside' ? [] : [...(under.get(hit.full) ?? [])],
    };
  });
  return { points, forms };
}

const STARTUP = /ServiceCollection$|ApplicationBuilder$|HostBuilder$|AppBuilder$|^WebApplication$/;

/**
 * Calls of the repo's own startup extension methods: `services.AddOrdering()` names no type, so
 * nothing above sees the file that registers. Matched by name, only for methods that extend a
 * service collection or an application builder and that one type declares.
 * @returns {Array<{from: string, to: string, name: string}>}
 */
export function startupCalls(index) {
  const byName = new Map();
  for (const e of index.read.flatMap((r) => r.extensions)) {
    if (e.on && STARTUP.test(last(e.on.chain).name)) byName.set(e.name, new Map([...(byName.get(e.name) ?? []), [e.type.full, e.type]]));
  }
  const out = new Map();
  for (const r of index.read) for (const { name } of r.calls) {
    const types = [...(byName.get(name)?.values() ?? [])].filter((t) => index.sees(r.file, t.file));
    if (types.length === 1 && types[0].file !== r.file) out.set(`${r.file}\0${types[0].file}`, { from: r.file, to: types[0].file, name });
  }
  return [...out.values()];
}
