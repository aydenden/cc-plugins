/**
 * Ground truth for NestJS without a build: which classes the container hands to each injection point.
 * TypeScript's own checker says what every name means, so a token is matched by what it is, not by how
 * it is spelled; the module metadata is then read the way the container scans it.
 *
 * Dependencies are not installed, so a name from a package stays unknown and is only known by the
 * package it is imported from. A provider list built at run time (from an options argument, a dynamic
 * `require`) cannot be read and is counted as opaque.
 */
import path from 'node:path';
import ts from 'typescript';

import { resolverOf, truthOf } from './oracle.mjs';

const NEST = /^@nestjs\//;
const ENHANCERS = new Set(['UseGuards', 'UseInterceptors', 'UsePipes', 'UseFilters']);
const LOOKUPS = new Set(['get', 'resolve', 'create']);
const PROVIDES = ['useClass', 'useExisting', 'useFactory', 'useValue'];

/**
 * The repo's sources as one TypeScript program.
 * @param {string} root @param {string[]} files repo-relative tracked files @param {string[]} sources
 */
export function nestProgram(root, files, sources) {
  const resolve = resolverOf(root, files);
  const options = { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    experimentalDecorators: true, strict: true, noEmit: true, types: [], skipLibCheck: true, jsx: ts.JsxEmit.Preserve, allowImportingTsExtensions: true };
  const host = ts.createCompilerHost(options, true);
  const known = new Set(sources.map((f) => path.join(root, f)));
  const answers = new Map();
  host.resolveModuleNameLiterals = (literals, from) => literals.map(({ text }) => {
    const file = path.relative(root, from).replaceAll('\\', '/');
    if (file.startsWith('..')) return { resolvedModule: undefined };
    const key = `${file}\0${text}`;
    if (!answers.has(key)) answers.set(key, resolve(file, text).target ?? null);
    const to = answers.get(key) && path.join(root, answers.get(key));
    return { resolvedModule: to && known.has(to) ? { resolvedFileName: to, extension: path.extname(to), isExternalLibraryImport: false } : undefined };
  });
  const program = ts.createProgram({ rootNames: [...known], options, host });
  return { program, root, files, sources, resolve };
}

/**
 * File → the repo files whose modules it loads at run time, as truthOf gives them. unsure: the files of
 * a workspace package whose entry is a build output, which no reader of the sources can name.
 */
export function nestEdges({ root, files, sources, resolve }) {
  const known = new Set(sources);
  const folders = new Map();
  for (const f of files) if (path.posix.basename(f) === 'package.json') {
    const { config } = ts.readConfigFile(path.join(root, f), ts.sys.readFile);
    if (config?.name) folders.set(config.name, `${path.posix.dirname(f)}/`);
  }
  const edges = new Map(sources.map((f) => [f, new Map()]));
  const unsure = new Map();
  for (const [f, { specs }] of Object.entries(truthOf(root, files, sources, resolve))) for (const [spec, a] of Object.entries(specs)) {
    if (a.target && a.target !== f && known.has(a.target)) edges.get(f).set(a.target, 'import');
    const folder = a.unscored && folders.get(spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/'));
    if (folder) { if (!unsure.has(f)) unsure.set(f, new Set()); for (const x of sources) if (x.startsWith(folder)) unsure.get(f).add(x); }
  }
  return { edges, unsure };
}

/**
 * @typedef {object} Point see java-oracle.mjs springInjections for the shared fields
 * @property {string} token what the token is: class, symbol, string, library, or unknown when it cannot be read
 *   (`class` of the answer is then `opaque`; the other answers are those of springInjections)
 * @property {string[]} anywhere the classes behind the token when module boundaries are ignored
 * @property {boolean} scoped whether the answer comes from the modules the consumer can see
 */

/**
 * Every injection point and the classes that could fill it.
 * @param {ReturnType<typeof nestProgram>} index
 * @returns {{points: Point[], forms: Record<string, number>}}
 */
export function nestInjections({ program, root, sources }, { skip = () => false } = {}) {
  const checker = program.getTypeChecker();
  const relative = (n) => path.relative(root, n.getSourceFile().fileName).replaceAll('\\', '/');
  const own = new Set(sources);
  const inRepo = (n) => own.has(relative(n));
  const trees = sources.filter((f) => !skip(f)).map((f) => program.getSourceFile(path.join(root, f))).filter(Boolean);
  const forms = Object.create(null);
  const tally = (k) => { forms[k] = (forms[k] ?? 0) + 1; };

  // --- names ---

  const bare = (e) => { while (e && (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e) || ts.isAwaitExpression(e) || ts.isExpressionWithTypeArguments(e) || ts.isTypeAssertionExpression(e))) e = e.expression; return e; };
  function declOf(n) {
    let s = checker.getSymbolAtLocation(n);
    if (s && ts.isShorthandPropertyAssignment(n.parent)) s = checker.getShorthandAssignmentValueSymbol(n.parent);
    if (s && s.flags & ts.SymbolFlags.Alias) s = checker.getAliasedSymbol(s);
    const d = s?.declarations?.find((x) => !ts.isInterfaceDeclaration(x)) ?? s?.declarations?.[0];
    return d && inRepo(d) ? d : null;
  }
  /** `{module, name}` when an identifier is imported from outside the repo. */
  function outsider(n) {
    const id = ts.isPropertyAccessExpression(n) || ts.isQualifiedName(n) ? n.expression ?? n.left : n;
    const d = ts.isIdentifier(id) && checker.getSymbolAtLocation(id)?.declarations?.[0];
    if (!d || !(ts.isImportSpecifier(d) || ts.isImportClause(d) || ts.isNamespaceImport(d))) return null;
    const from = ts.findAncestor(d, ts.isImportDeclaration).moduleSpecifier.text;
    if (declOf(id)) return null;
    return { module: from, name: ts.isImportSpecifier(d) ? (d.propertyName ?? d.name).text : n.getText() };
  }
  const nestName = (n) => { const o = n && ts.isIdentifier(n) ? outsider(n) : null; return o && NEST.test(o.module) ? o.name : null; };
  const decorators = (n) => (ts.canHaveDecorators(n) ? ts.getDecorators(n) ?? [] : []).map((d) => {
    const call = ts.isCallExpression(d.expression) ? d.expression : null;
    const callee = call?.expression ?? d.expression;
    return { callee, args: [...(call?.arguments ?? [])], nest: nestName(callee) };
  });
  const returnsOf = (fn) => {
    if (!fn?.body) return [];
    if (!ts.isBlock(fn.body)) return [fn.body];
    const out = [];
    const visit = (n) => { if (ts.isFunctionLike(n) || ts.isClassLike(n)) return; if (ts.isReturnStatement(n) && n.expression) out.push(n.expression); ts.forEachChild(n, visit); };
    ts.forEachChild(fn.body, visit);
    return out;
  };
  const functionOf = (d) => (!d ? null : ts.isFunctionLike(d) ? d : ts.isVariableDeclaration(d) && d.initializer && ts.isFunctionLike(bare(d.initializer)) ? bare(d.initializer) : null);
  const prop = (o, name) => { const p = o.properties.find((x) => x.name && x.name.getText().replace(/['"]/g, '') === name); return !p ? null : ts.isPropertyAssignment(p) ? p.initializer : ts.isShorthandPropertyAssignment(p) ? p.name : ts.isMethodDeclaration(p) ? p : null; };

  /**
   * What an expression can stand for: `{cls}`, `{object}`, `{made}` (a `new`), `{outside}` or `{opaque}`.
   * Lists are flattened and both sides of a condition are taken.
   */
  function values(e, seen = new Set()) {
    e = bare(e);
    if (!e || seen.has(e)) return [];
    const inner = new Set(seen).add(e);
    const go = (x) => values(x, inner);
    if (ts.isArrayLiteralExpression(e)) return e.elements.flatMap(go);
    if (ts.isSpreadElement(e)) return go(e.expression);
    if (ts.isConditionalExpression(e)) return [...go(e.whenTrue), ...go(e.whenFalse)];
    if (ts.isBinaryExpression(e)) return e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ? go(e.right) : [...go(e.left), ...go(e.right)];
    if (ts.isObjectLiteralExpression(e)) return [{ object: e }];
    if (ts.isNewExpression(e)) { const d = declOf(e.expression); return [d && ts.isClassLike(d) ? { made: d, node: e } : { outside: e, node: e }]; }
    if (ts.isClassLike(e)) return [{ cls: e }];
    if (ts.isCallExpression(e)) {
      if (nestName(e.expression) === 'forwardRef') return returnsOf(bare(e.arguments[0])).flatMap(go);
      const at = ts.isPropertyAccessExpression(e.expression) ? e.expression : null;
      const on = at && declOf(at.expression);
      if (on && modules.has(on)) return [{ cls: on }];
      if (at && ['filter', 'concat', 'slice'].includes(at.name.text)) return [...go(at.expression), ...(at.name.text === 'concat' ? e.arguments.flatMap(go) : [])];
      if (at && at.expression.getText() === 'Object' && at.name.text === 'values') return go(e.arguments[0]).flatMap((v) => (v.object ? v.object.properties.flatMap((p) => go(ts.isPropertyAssignment(p) ? p.initializer : p.name)) : [v]));
      const fn = functionOf(declOf(at ? at.name : e.expression));
      if (fn) return returnsOf(fn).flatMap(go);
      return [outsider(e.expression) || (at && outsider(at.expression)) ? { outside: e } : { opaque: e }];
    }
    if (ts.isIdentifier(e) || ts.isPropertyAccessExpression(e)) {
      if (e.getText() === 'undefined') return [];
      const d = declOf(ts.isIdentifier(e) ? e : e.name);
      if (d && ts.isClassLike(d)) return [{ cls: d }];
      const init = d && (ts.isVariableDeclaration(d) || ts.isPropertyAssignment(d) || ts.isPropertyDeclaration(d)) ? d.initializer : null;
      if (init) return go(init);
      return [outsider(e) ? { outside: e } : { opaque: e }];
    }
    return [{ opaque: e }];
  }

  /** What a token is, as something two places can be compared by. */
  function tokenOf(e) {
    e = bare(e);
    if (!e) return null;
    if (ts.isCallExpression(e) && nestName(e.expression) === 'forwardRef') return tokenOf(returnsOf(bare(e.arguments[0]))[0]);
    if (ts.isStringLiteralLike(e)) return { key: `text ${e.text}`, kind: 'string' };
    const name = ts.isIdentifier(e) ? e : ts.isPropertyAccessExpression(e) ? e.name : null;
    const d = name && declOf(name);
    if (d && ts.isClassLike(d)) return { key: d, kind: 'class', decl: d };
    if (d && ts.isPropertyAccessExpression(e) && e.name.text === 'name') return { key: d, kind: 'string' };
    if (d) {
      const init = (ts.isVariableDeclaration(d) || ts.isPropertyAssignment(d) || ts.isEnumMember(d) || ts.isPropertyDeclaration(d)) && d.initializer ? bare(d.initializer) : null;
      if (init && ts.isStringLiteralLike(init)) return { key: `text ${init.text}`, kind: 'string' };
      if (init && (ts.isIdentifier(init) || ts.isPropertyAccessExpression(init))) return tokenOf(init) ?? { key: d, kind: 'symbol' };
      if (ts.isParameter(d) || ts.isBindingElement(d)) return null;
      return { key: d, kind: init && /^Symbol\b/.test(init.getText()) ? 'symbol' : 'string' };
    }
    if (ts.isPropertyAccessExpression(e) && e.name.text === 'name') { const c = declOf(e.expression); if (c) return { key: `text ${c.name?.text}`, kind: 'string' }; }
    // a member of what a library call made, as `registerAs(…).KEY`
    if (ts.isPropertyAccessExpression(e)) {
      const on = declOf(e.expression);
      const init = on && ts.isVariableDeclaration(on) && on.initializer ? bare(on.initializer) : null;
      if (init && ts.isCallExpression(init) && outsider(init.expression)) return { key: `outside ${relative(on)} ${e.getText()}`, kind: 'library' };
    }
    const o = outsider(ts.isCallExpression(e) ? e.expression : e);
    return o ? { key: `outside ${o.module} ${ts.isCallExpression(e) ? e.getText() : o.name}`, kind: 'library' } : null;
  }

  /** The repo classes a factory's result is built from: made, wrapped by what is made, or handed to a library call. */
  function madeOf(v, seen = new Set()) {
    const at = v.node ?? v.opaque ?? v.outside;
    if (seen.has(at)) return [];
    seen.add(at);
    const args = at && (ts.isNewExpression(at) || ts.isCallExpression(at)) ? at.arguments ?? [] : [];
    return [...(v.made ? [v.made] : []), ...args.flatMap((a) => values(a)).flatMap((x) => (x.cls && !v.made ? [x.cls] : madeOf(x, seen)))];
  }

  // --- declarations ---

  const classes = [];
  const objects = [];
  const calls = [];
  for (const sf of trees) {
    const visit = (n) => {
      if (ts.isClassLike(n)) classes.push(n);
      else if (ts.isObjectLiteralExpression(n)) objects.push(n);
      else if (ts.isCallExpression(n)) calls.push(n);
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  const marks = new Map(classes.map((c) => [c, decorators(c)]));
  const modules = new Map(classes.filter((c) => marks.get(c).some((d) => d.nest === 'Module'))
    .map((c) => [c, { cls: c, providers: [], controllers: [], imports: [], exports: [], handed: [], global: marks.get(c).some((d) => d.nest === 'Global') }]));

  /** One entry of a provider list. */
  function providerOf(v) {
    if (v.cls) { tally('provider: class'); return { token: { key: v.cls, kind: 'class', decl: v.cls }, classes: [v.cls], file: relative(v.cls), own: true }; }
    if (!v.object) { tally(v.opaque ? 'provider: opaque' : 'provider: from a library'); return null; }
    return customOf(v.object);
  }
  /** The entries of a list written in place or held by a constant. */
  function elementsOf(e) {
    const list = bare(e);
    if (list && ts.isArrayLiteralExpression(list)) return list.elements.flatMap((x) => (ts.isSpreadElement(x) ? elementsOf(x.expression) : [x]));
    const d = list && ts.isIdentifier(list) ? declOf(list) : null;
    return d && ts.isVariableDeclaration(d) && d.initializer ? elementsOf(d.initializer) : [];
  }
  const customs = new Map();
  /** A `{provide, use…}` object, read once however many lists hold it. */
  function customOf(o) {
    if (customs.has(o)) return customs.get(o);
    const form = PROVIDES.find((k) => prop(o, k));
    const token = prop(o, 'provide') && tokenOf(prop(o, 'provide'));
    if (!form || !prop(o, 'provide')) { customs.set(o, null); return null; }
    tally(`provider: ${form}`);
    if (!token) tally('provider: token not known');
    const out = { token, classes: [], file: relative(o), form, inject: [] };
    customs.set(o, out);
    const given = prop(o, form);
    if (form === 'useClass') out.classes = values(given).map((v) => v.cls).filter(Boolean);
    else if (form === 'useExisting') out.alias = tokenOf(given);
    else if (form === 'useValue') out.classes = values(given).map((v) => v.made).filter(Boolean);
    else {
      const fn = ts.isMethodDeclaration(given) || ts.isFunctionLike(bare(given)) ? bare(given) : functionOf(declOf(ts.isPropertyAccessExpression(given) ? given.name : given));
      out.classes = [...new Set(returnsOf(fn).flatMap((r) => values(r)).flatMap((v) => madeOf(v)))];
      tally(out.classes.length ? 'factory: makes a repo class' : 'factory: no repo class seen');
      out.inject = elementsOf(prop(o, 'inject'));
      out.returned = returnsOf(fn).map(bare).flatMap((r) => (ts.isArrayLiteralExpression(r) ? r.elements.map((x) => bare(ts.isSpreadElement(x) ? x.expression : x)) : [r])).filter((r) => ts.isIdentifier(r));
      out.fn = fn;
    }
    return out;
  }

  const fill = (m, o) => {
    m.providers.push(...values(prop(o, 'providers')).map(providerOf).filter(Boolean));
    m.controllers.push(...values(prop(o, 'controllers')).map((v) => v.cls).filter(Boolean));
    for (const v of values(prop(o, 'imports'))) {
      // a class handed to a library's forRootAsync({ useClass }) is made by the container too
      const call = v.opaque ?? v.outside;
      if (call && ts.isCallExpression(call)) for (const a of call.arguments.flatMap((x) => values(x))) if (a.object && prop(a.object, 'useClass')) m.handed.push(...values(prop(a.object, 'useClass')).map((x) => x.cls).filter(Boolean));
      const cls = v.cls ?? (v.object && prop(v.object, 'module') ? values(prop(v.object, 'module'))[0]?.cls : null);
      if (cls && modules.has(cls)) m.imports.push(cls); else tally(v.opaque ? 'module import: opaque' : 'module import: from a library');
    }
    m.exports.push(...values(prop(o, 'exports')).flatMap((v) => (v.cls ? [v.cls] : v.object ? [prop(v.object, 'module') ? values(prop(v.object, 'module'))[0]?.cls : customOf(v.object)?.token?.key] : [])));
    for (const e of [bare(prop(o, 'exports'))].filter((x) => x && ts.isArrayLiteralExpression(x)).flatMap((x) => x.elements)) { const t = !ts.isSpreadElement(e) && tokenOf(e); if (t) m.exports.push(t.key); }
    // `global: options.global` is left to the caller: taken as global, since the consumers rely on it
    if (prop(o, 'global') && bare(prop(o, 'global')).kind !== ts.SyntaxKind.FalseKeyword) m.global = true;
  };
  for (const [c, m] of modules) for (const d of marks.get(c)) if (d.nest === 'Module') for (const v of values(d.args[0])) if (v.object) fill(m, v.object);
  for (const o of objects) {
    // `return { global, ...super.register(options) }` names its module only through the class around it
    const heir = !prop(o, 'module') && ts.isReturnStatement(o.parent) && o.properties.some((x) => ts.isSpreadAssignment(x) && /^super\./.test(x.expression.getText()));
    const m = prop(o, 'module') ? modules.get(values(prop(o, 'module'))[0]?.cls) : heir ? modules.get(ts.findAncestor(o, ts.isClassLike)) : null;
    if (m) { tally('dynamic module objects'); fill(m, o); }
  }
  for (const o of objects) if (prop(o, 'provide')) customOf(o);

  // --- who sees what ---

  const every = [...new Set([...[...modules.values()].flatMap((m) => m.providers), ...[...customs.values()].filter(Boolean)])];
  const byToken = new Map();
  for (const p of every) if (p.token) byToken.set(p.token.key, [...(byToken.get(p.token.key) ?? []), p]);
  const homes = new Map(); // class → modules that hold it
  const home = (c, m) => homes.set(c, (homes.get(c) ?? new Set()).add(m));
  for (const m of modules.values()) {
    home(m.cls, m);
    for (const c of [...m.controllers, ...m.handed]) home(c, m);
    for (const p of m.providers) p.classes.forEach((c) => home(c, m));
  }
  for (const c of classes) for (const at of [c, ...c.members]) for (const d of decorators(at)) if (ENHANCERS.has(d.nest)) {
    for (const v of d.args.flatMap((a) => values(a))) if (v.cls) for (const m of homes.get(c) ?? []) home(v.cls, m);
  }
  for (const c of calls) if (ts.isPropertyAccessExpression(c.expression) && c.expression.name.text === 'apply') {
    const m = modules.get(ts.findAncestor(c, ts.isClassLike));
    if (m) for (const v of c.arguments.flatMap((a) => values(a))) if (v.cls) home(v.cls, m);
  }
  const holderOf = new Map();
  for (const m of modules.values()) for (const p of m.providers) holderOf.set(p, [...(holderOf.get(p) ?? []), m]);
  function exported(m, key, seen = new Set()) {
    if (seen.has(m)) return [];
    seen.add(m);
    return [...(m.exports.includes(key) ? m.providers.filter((p) => p.token?.key === key) : []),
      ...m.exports.filter((x) => modules.has(x)).flatMap((x) => exported(modules.get(x), key, seen))];
  }
  const globals = [...modules.values()].filter((m) => m.global);
  function visible(m, key) {
    const mine = m.providers.filter((p) => p.token?.key === key);
    if (mine.length) return mine;
    const near = m.imports.flatMap((c) => exported(modules.get(c), key));
    return near.length ? near : globals.flatMap((g) => exported(g, key));
  }
  /** The providers of a token as seen from some modules, and the classes in the end behind them. */
  function find(key, from, seen = new Set()) {
    if (seen.has(key)) return { providers: [], classes: [], scoped: true };
    seen.add(key);
    const near = [...new Set([...(from ?? [])].flatMap((m) => visible(m, key)))];
    const providers = near.length ? near : byToken.get(key) ?? [];
    const classesOf = (p) => {
      if (p.alias) return find(p.alias.key, holderOf.get(p), seen).classes;
      if (p.classes.length || !p.fn) return p.classes;
      // a factory that hands back one of the things injected into it
      return p.returned.flatMap((r) => {
        const at = p.fn.parameters.findIndex((x) => x === declOf(r));
        const given = at < 0 ? [] : p.fn.parameters[at].dotDotDotToken ? p.inject.slice(at) : p.inject.slice(at, at + 1);
        return given.map(tokenOf).filter(Boolean).flatMap((t) => find(t.key, holderOf.get(p), seen).classes);
      });
    };
    return { providers, classes: [...new Set(providers.flatMap(classesOf))], scoped: near.length > 0 };
  }

  // --- classes under a type ---

  const typeDecl = (t) => {
    if (!t) return null;
    if (ts.isUnionTypeNode(t)) return t.types.map(typeDecl).find(Boolean) ?? null;
    if (ts.isArrayTypeNode(t)) return typeDecl(t.elementType);
    return ts.isTypeReferenceNode(t) ? declOf(ts.isIdentifier(t.typeName) ? t.typeName : t.typeName.right) : null;
  };
  const supers = new Map(); // class or interface → what its header names
  const supersOf = (d) => {
    if (!supers.has(d)) supers.set(d, ts.isClassLike(d) || ts.isInterfaceDeclaration(d) ? (d.heritageClauses ?? []).flatMap((h) => h.types.map((t) => (ts.isIdentifier(t.expression) || ts.isPropertyAccessExpression(t.expression) ? declOf(t.expression) : null))).filter(Boolean) : []);
    return supers.get(d);
  };
  const under = new Map();
  const abstract = (c) => c.modifiers?.some((m) => m.kind === ts.SyntaxKind.AbstractKeyword) ?? false;
  for (const c of classes) if (!abstract(c)) {
    const seen = new Set();
    const left = [c];
    while (left.length) for (const s of supersOf(left.pop())) if (!seen.has(s)) { seen.add(s); left.push(s); under.set(s, [...(under.get(s) ?? []), c]); }
  }

  // --- injection points ---

  const points = [];
  function add(at, how, token, typeNode, from, wants) {
    const type = typeDecl(typeNode);
    if (!token) { points.push({ file: relative(at), bean: ownerName(at), how, wants, token: 'unknown', type: type && relative(type), typeKind: null, impls: [], anywhere: [], scoped: false, via: [], class: 'opaque', subtypes: [] }); return; }
    const got = find(token.key, from);
    const all = find(token.key, null);
    const below = under.get(token.decl ?? type) ?? [];
    const cls = !got.providers.length ? (token.kind === 'library' || (typeNode && !type && token.kind !== 'class') ? 'outside' : 'none')
      : !got.classes.length ? 'config' : got.classes.length > 1 ? 'many' : got.classes[0] === token.decl ? 'itself' : 'one';
    const fileList = (cs) => [...new Set(cs.map(relative))];
    points.push({ file: relative(at), bean: ownerName(at), how, wants, token: token.kind, optional: (ts.isParameter(at) || ts.isPropertyDeclaration(at)) && decorators(at).some((d) => d.nest === 'Optional'), type: token.decl ? relative(token.decl) : type && relative(type),
      typeKind: token.decl ? (abstract(token.decl) ? 'abstract class' : 'class') : type ? ts.SyntaxKind[type.kind] : null,
      impls: fileList(got.classes), anywhere: fileList(all.classes), scoped: got.scoped, homeless: !from?.size, typeOnly: !token.decl && !type,
      via: [...new Set(got.providers.filter((p) => !p.own).map((p) => p.file))], class: cls, subtypes: fileList(below) });
  }
  const ownerName = (n) => ts.findAncestor(n, ts.isClassLike)?.name?.text ?? '';

  const heirs = new Map(); // class → itself and the classes that take over its constructor
  const ctorOf = (c) => c.members.find((m) => ts.isConstructorDeclaration(m) && m.body);
  const wired = (c) => homes.has(c) || marks.get(c).some((d) => d.nest);
  const kin = new Map(classes.map((c) => [c, [c]])); // class → itself and every class below it
  for (const [d, cs] of under) if (kin.has(d)) kin.get(d).push(...cs);
  for (const c of classes) if (wired(c)) {
    // a base class nobody registers is only built through super(...), by the class below it
    if (!homes.has(c) && kin.get(c).some((k) => k !== c && ctorOf(k))) { tally('base classes left to their subclasses'); continue; }
    let at = c;
    for (const seen = new Set(); at && !ctorOf(at) && !seen.has(at);) { seen.add(at); at = supersOf(at).find((s) => ts.isClassLike(s)) ?? null; }
    if (at && !skip(relative(at))) heirs.set(at, [...(heirs.get(at) ?? []), c]);
  }
  const homesOf = (cs) => new Set(cs.flatMap((c) => [...(homes.get(c) ?? [])]));

  /** The token a parameter or property decorator names; undefined when there is none, null when it cannot be read. */
  function asked(node) {
    for (const d of decorators(node)) {
      if (d.nest === 'Inject') return { token: d.args.length ? tokenOf(d.args[0]) : undefined };
      if (d.nest === 'Optional' || d.nest === 'Self') continue;
      const fn = functionOf(declOf(d.callee));
      const inner = fn && returnsOf(fn).map(bare).find((r) => ts.isCallExpression(r) && nestName(r.expression) === 'Inject');
      if (inner) return { token: tokenOf(inner.arguments[0]) };
      if (outsider(d.callee)) return { library: true };
    }
    return null;
  }
  const typeToken = (t) => {
    const d = typeDecl(t);
    if (d) return ts.isClassLike(d) ? { key: d, kind: 'class', decl: d } : null;
    const o = t && ts.isTypeReferenceNode(t) && outsider(t.typeName);
    return o ? { key: `outside ${o.module} ${o.name}`, kind: 'library' } : null;
  };
  function site(node, how, from) {
    const want = asked(node);
    const text = node.type?.getText() ?? '';
    if (want?.library) { add(node, `${how}, library decorator`, { key: {}, kind: 'library' }, null, from, text); return; }
    if (want && want.token !== undefined) { add(node, `${how}, @Inject(token)`, want.token, node.type, from, text); return; }
    const token = typeToken(node.type);
    if (token) add(node, `${how}, by type`, token, node.type, from, text);
    else tally('parameters with no usable type');
  }
  for (const [c, all] of heirs) for (const p of ctorOf(c).parameters) site(p, 'constructor', homesOf(all));
  for (const c of classes) for (const m of c.members) if (ts.isPropertyDeclaration(m) && decorators(m).some((d) => d.nest === 'Inject')) site(m, 'property', homesOf(kin.get(c)));
  for (const p of customs.values()) for (const e of p?.inject ?? []) {
    const o = bare(e);
    add(e, 'factory inject', tokenOf(ts.isObjectLiteralExpression(o) ? prop(o, 'token') : o), null, new Set(holderOf.get(p) ?? []), e.getText());
  }
  // what a factory passes on is injected into the class it makes, whose file the module only names
  for (const p of customs.values()) if (p?.fn?.body && p.inject.length) {
    const visit = (n) => {
      const made = ts.isNewExpression(n) ? declOf(n.expression) : null;
      const ctor = made && ts.isClassLike(made) && !skip(relative(made)) ? ctorOf(made) : null;
      n.arguments?.forEach((a, i) => {
        const at = ctor && ts.isIdentifier(a) ? p.fn.parameters.indexOf(declOf(a)) : -1;
        const given = p.inject[at] && bare(p.inject[at]);
        if (given && ctor.parameters[i]) add(ctor.parameters[i], 'constructor, filled by a factory', tokenOf(ts.isObjectLiteralExpression(given) ? prop(given, 'token') : given), ctor.parameters[i].type, new Set(holderOf.get(p) ?? []), given.getText());
      });
      ts.forEachChild(n, visit);
    };
    visit(p.fn.body);
  }
  for (const c of calls) {
    if (!ts.isPropertyAccessExpression(c.expression) || !LOOKUPS.has(c.expression.name.text) || !c.arguments.length) continue;
    const on = c.expression.expression;
    const s = checker.getSymbolAtLocation(ts.isPropertyAccessExpression(on) ? on.name : on)?.declarations?.[0];
    const ref = s && 'type' in s && s.type && ts.isTypeReferenceNode(s.type) ? nestName(s.type.typeName) : null;
    const made = s && ts.isVariableDeclaration(s) && s.initializer && /\bNestFactory\b/.test(s.initializer.getText());
    if (ref === 'ModuleRef') add(c, 'ModuleRef', tokenOf(c.arguments[0]), null, homes.get(ts.findAncestor(c, ts.isClassLike)), c.arguments[0].getText());
    else if (made || ['INestApplication', 'INestApplicationContext', 'NestExpressApplication', 'NestFastifyApplication'].includes(ref)) add(c, 'app.get', tokenOf(c.arguments[0]), null, null, c.arguments[0].getText());
  }
  forms.modules = modules.size;
  forms['global modules'] = globals.length;
  return { points, forms };
}

/** Files TypeScript reports a syntax error in. */
export const nestBroken = ({ program, root }) => program.getSourceFiles()
  .filter((sf) => sf.fileName.startsWith(root) && program.getSyntacticDiagnostics(sf).length).map((sf) => path.relative(root, sf.fileName));
