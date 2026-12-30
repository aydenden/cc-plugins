/**
 * Ground truth for state links: which writes and reads of a Redux/NgRx action or a TanStack Query key
 * reach the same declaration. TypeScript's symbols say what a name stands for, and the value written
 * there is followed through constants, functions of the repo and options objects.
 *
 * Dependencies are not installed. What only a library's types (`createActionGroup`, `createSlice`) or a
 * caller (a parameter) could tell is left out of the score, with its reason. An action an effect emits
 * by returning it is no write here: only `dispatch(…)` is.
 *
 * The checker is TypeScript 7's, a process of its own: each question is a message, so the names a key
 * depends on are gathered and asked for together. Which file a specifier names is still oracle.mjs's to
 * say: TypeScript 7's resolver is slower here, and does not see all the packages a repo makes for itself.
 */
import fs from 'node:fs';
import path from 'node:path';
import ts5 from 'typescript';
import * as ts from 'typescript-7/ast';
import { API, JsxEmit, ModuleKind, ModuleResolutionKind, ScriptTarget, SymbolFlags } from 'typescript-7/sync';

import { resolverOf } from './oracle.mjs';

const TANSTACK = /^@tanstack\/[\w-]*query/;
const REDUX = /^(@ngrx\/(store|effects)|@reduxjs\/toolkit)$/;
const OPTIONS = new Set(['queryOptions', 'infiniteQueryOptions']);
const HOOKS = new Set([...OPTIONS, 'useQuery', 'useSuspenseQuery', 'useInfiniteQuery', 'useSuspenseInfiniteQuery']);
// client method → its role (`both`: a read and a write), how its key reaches others, and whether the key is the first argument or an option
const CLIENT = {
  getQueryData: ['read', 'exact', 'key'], getQueryState: ['read', 'exact', 'key'], setQueryData: ['write', 'exact', 'key'],
  ...Object.fromEntries(['prefetchQuery', 'prefetchInfiniteQuery'].map((n) => [n, ['write', 'exact', 'option']])),
  // hands back what it fetched, so it reads the key as well
  ...Object.fromEntries(['fetchQuery', 'ensureQueryData', 'fetchInfiniteQuery'].map((n) => [n, ['both', 'exact', 'option']])),
  ...Object.fromEntries(['invalidateQueries', 'refetchQueries', 'resetQueries', 'removeQueries', 'setQueriesData'].map((n) => [n, ['write', 'prefix', 'option']])),
};
const CHANGES = new Set(['push', 'unshift', 'splice', 'pop', 'shift']);
const NO_ARGS = new Map();

/**
 * @typedef {object} Key
 * @property {string[]} ids the declarations the key is made of: the creator or array, and the constant it starts with
 * @property {(string|null)[]} segments the key's written parts, null for a value not known
 * @typedef {object} Site one write or read
 * @property {string} file @property {number} line
 * @property {'action'|'query'} kind @property {'write'|'read'} role
 * @property {'exact'|'prefix'} match whether a write reaches every key under its own
 * @property {Key[]} keys @property {string[]} why what kept (part of) the key from being known
 * @property {string} home folder of the nearest package.json
 */

const isClassLike = (n) => ts.isClassDeclaration(n) || ts.isClassExpression(n);
const isStringLiteralLike = (n) => ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n);
const slashed = (p) => p.replaceAll('\\', '/');

// --- The program ---

/** Every specifier a file may name a module by, and maybe more: a full parse costs far more than asking for one too many. */
function specifiersOf(text) {
  const { importedFiles, ambientExternalModules } = ts5.preProcessFile(text, true, true);
  // `export * as ns from` is not in that list
  const after = [...text.matchAll(/\bfrom\s*(['"])([^'"\n]+)\1/g)].map((m) => m[2]);
  return new Set([...importedFiles.map((f) => f.fileName), ...ambientExternalModules ?? [], ...after]);
}

/**
 * The source each specifier names, as TypeScript 7 takes it: one answer for all files of a folder.
 * @returns {{entries: object[], asked: Set<string>, unlike: Map<string, string|null>}} asked: `file\0specifier` of each answer;
 *   unlike: those for which the folder's answer is another file's, with their own
 */
function modulesOf(root, files, sources) {
  const resolve = resolverOf(root, files);
  const known = new Set(sources);
  const answers = new Map();
  const asked = new Set();
  const unlike = new Map();
  for (const f of sources) for (const spec of specifiersOf(fs.readFileSync(path.join(root, f), 'utf8'))) {
    const { target } = resolve(f, spec);
    const to = known.has(target) ? target : null;
    const key = `${path.posix.dirname(f)}\0${spec}`;
    asked.add(`${f}\0${spec}`);
    if (!answers.has(key)) answers.set(key, to);
    else if (answers.get(key) !== to) unlike.set(`${f}\0${spec}`, to);
  }
  const entries = [...answers].filter(([, to]) => to).map(([key, to]) => {
    const [folder, moduleName] = key.split('\0');
    return { moduleName, containingDirectory: path.join(root, folder), result: { resolvedFileName: path.join(root, to) } };
  });
  return { entries, asked, unlike };
}

// a request holds this many questions
const AT_ONCE = 500;
function together(api, list, question) {
  const out = [];
  for (let i = 0; i < list.length; i += AT_ONCE) out.push(...api.batch(...list.slice(i, i + AT_ONCE).map(question)));
  return out;
}

/**
 * The checker's answers, asked for together. A question without an answer yet is noted and gives
 * undefined; `settle` runs the work that met one again once all noted ones are answered.
 */
function askedTogether(api, checker) {
  const kinds = {
    symbol: (ns) => checker.getSymbolAtLocation(ns),
    shorthand: (ns) => together(api, ns, (n) => checker.getShorthandAssignmentValueSymbol.gen(n)),
    aliased: (ss) => together(api, ss, (s) => checker.getAliasedSymbol.gen(s)),
  };
  const known = Object.fromEntries(Object.keys(kinds).map((k) => [k, new Map()]));
  const noted = Object.fromEntries(Object.keys(kinds).map((k) => [k, new Set()]));
  let missed = false;
  const look = (kind) => (x) => {
    if (!known[kind].has(x)) { noted[kind].add(x); missed = true; }
    return known[kind].get(x);
  };
  const ask = (kind, list) => { if (list.length) kinds[kind](list).forEach((answer, i) => known[kind].set(list[i], answer)); };
  const answer = () => {
    const names = [...noted.symbol];
    for (const kind of Object.keys(kinds)) { ask(kind, [...noted[kind]]); noted[kind].clear(); }
    // what an import stands for is asked next in every case
    ask('aliased', [...new Set(names.map((n) => known.symbol.get(n)))].filter((s) => s && s.flags & SymbolFlags.Alias && !known.aliased.has(s)));
  };
  return {
    symbolAt: look('symbol'), shorthandAt: look('shorthand'), aliasedOf: look('aliased'),
    /** @template T, R @param {T[]} list @param {(x: T) => R} work free of effects: it may run more than once @returns {R[]} */
    settle(list, work) {
      const done = new Map();
      for (let open = list; open.length; answer()) open = open.filter((x) => { missed = false; const got = work(x); if (!missed) done.set(x, got); return missed; });
      return list.map((x) => done.get(x));
    },
  };
}

/**
 * Every write and read of an action or a query key.
 * @param {string} root @param {string[]} files repo-relative tracked files @param {string[]} sources the TypeScript ones
 * @returns {Site[]}
 * @throws when a key depends on a specifier that names another file elsewhere in its folder
 */
export function stateSites(root, files, sources) {
  const modules = modulesOf(root, files, sources);
  const api = new API({ cwd: root });
  try {
    const options = { target: ScriptTarget.ESNext, module: ModuleKind.ESNext, moduleResolution: ModuleResolutionKind.Bundler,
      experimentalDecorators: true, strict: true, noEmit: true, types: [], skipLibCheck: true, jsx: JsxEmit.Preserve, allowImportingTsExtensions: true };
    const moduleResolver = api.createModuleResolver(options, { moduleResolutions: { fallback: 'unresolved', entries: modules.entries } });
    const program = api.createProgram(sources.map((f) => path.join(root, f)), options, { moduleResolver });
    return sitesOf({ api, program, modules, root, files, sources });
  } finally {
    api.close();
  }
}

function sitesOf({ api, program, modules, root, files, sources }) {
  const trees = together(api, sources.map((f) => path.join(root, f)), (f) => program.getSourceFile.gen(f)).filter(Boolean);
  const { symbolAt, shorthandAt, aliasedOf, settle } = askedTogether(api, program.getProject().checker);
  const own = new Set(trees.map((sf) => sf.path));
  const relative = (n) => slashed(path.relative(root, n.getSourceFile().fileName));
  const lineOf = (n) => n.getSourceFile().getLineAndCharacterOfPosition(n.getStart()).line + 1;
  const idOf = (n) => `${relative(n)}:${lineOf(n)}:${n.getStart()}`;
  const packages = files.filter((f) => path.posix.basename(f) === 'package.json').map((f) => path.posix.dirname(f)).sort((a, b) => b.length - a.length);
  const homeOf = (f) => packages.find((d) => d === '.' || f.startsWith(`${d}/`)) ?? '.';

  // --- names ---

  const bare = (e) => { while (e && (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e) || ts.isAwaitExpression(e) || ts.isTypeAssertion(e))) e = e.expression; return e; };
  const last = (e) => (ts.isPropertyAccessExpression(e) ? e.name : e);
  // a declaration comes as a handle, and one outside the repo is never fetched
  const inRepo = (d) => (d && own.has(d.path) ? d.resolve() : null);
  const specOf = (d) => ts.findAncestor(d, (x) => ts.isImportDeclaration(x) || ts.isExportDeclaration(x))?.moduleSpecifier;
  const keyOf = (spec) => `${relative(spec)}\0${spec.text}`;
  const isUnlike = (spec) => spec && modules.unlike.has(keyOf(spec));
  const unlike = (spec) => new Error(`${relative(spec)}: '${spec.text}' names another file than it does elsewhere in the folder, and TypeScript 7 takes one answer for a folder`);
  function declOf(n) {
    let s = symbolAt(n);
    if (s && ts.isShorthandPropertyAssignment(n.parent)) s = shorthandAt(n.parent);
    if (s && s.flags & SymbolFlags.Alias) {
      const spec = modules.unlike.size ? specOf(inRepo(s.declarations?.[0])) : null;
      if (isUnlike(spec)) throw unlike(spec);
      s = aliasedOf(s);
    }
    return inRepo(s?.valueDeclaration ?? s?.declarations?.[0]);
  }
  /** `{module, name}` when a name or `ns.name` is imported from outside the repo. */
  function outsider(n) {
    const id = ts.isPropertyAccessExpression(n) ? n.expression : n;
    const d = ts.isIdentifier(id) && inRepo(symbolAt(id)?.declarations?.[0]);
    if (!d || !(ts.isImportSpecifier(d) || ts.isImportClause(d) || ts.isNamespaceImport(d))) return null;
    const spec = specOf(d);
    if (isUnlike(spec) ? modules.unlike.get(keyOf(spec)) : declOf(last(n))) return null;
    return { module: spec.text, name: ts.isPropertyAccessExpression(n) ? n.name.text : ts.isImportSpecifier(d) ? (d.propertyName ?? d.name).text : id.text };
  }
  const from = (n, module) => { const o = outsider(n); return o && module.test(o.module) ? o.name : null; };

  const calls = [];
  const changes = []; // names given another value after the first
  for (const sf of trees) {
    for (const s of sf.statements) {
      const spec = ts.isImportDeclaration(s) || ts.isExportDeclaration(s) ? s.moduleSpecifier : null;
      if (spec && !modules.asked.has(keyOf(spec))) throw new Error(`${relative(spec)}: '${spec.text}' was not resolved: specifiersOf misses its form`);
      // what passes through here reaches other files without a trace of it
      if (ts.isExportDeclaration(s) && isUnlike(spec)) throw unlike(spec);
    }
    const visit = (n) => {
      if (ts.isCallExpression(n)) {
        calls.push(n);
        if (ts.isPropertyAccessExpression(n.expression) && CHANGES.has(n.expression.name.text)) changes.push(last(n.expression.expression));
      } else if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment) changes.push(last(n.left));
      n.forEachChild(visit);
    };
    visit(sf);
  }
  const changed = new Set(settle(changes, declOf));

  // --- values ---

  const returnsOf = (fn) => {
    if (!fn.body) return [];
    if (!ts.isBlock(fn.body)) return [fn.body];
    const out = [];
    const visit = (n) => { if (ts.isFunctionLike(n) || isClassLike(n)) return; if (ts.isReturnStatement(n) && n.expression) out.push(n.expression); n.forEachChild(visit); };
    fn.body.forEachChild(visit);
    return out;
  };

  /** The arguments of a call as its function's parameters see them, over what the function closes over. */
  function given({ fn, env }, args, callerEnv) {
    const own = new Map(env);
    fn.parameters.forEach((p, i) => {
      own.delete(p);
      if (!ts.isIdentifier(p.name) || p.dotDotDotToken || args.slice(0, i + 1).some(ts.isSpreadElement)) return;
      if (args[i]) own.set(p, { e: args[i], env: callerEnv }); else if (p.initializer) own.set(p, { e: p.initializer, env: own });
    });
    return own;
  }

  /**
   * What an expression can stand for, one entry per alternative: `{creator}` a createAction call,
   * `{action}` what calling one gives, `{object}`, `{array}`, `{text}`, `{fn}`, or `{why}` it is not known.
   * `env` holds what the calls on the way here gave each parameter, and goes with every value found.
   * @param {ts.Node} e @param {Map<ts.Node, {e: ts.Node, env: Map}>} [env]
   */
  function values(e, env = NO_ARGS, seen = new Set()) {
    e = bare(e);
    if (seen.has(e)) return [{ why: 'refers to itself' }];
    const inner = new Set(seen).add(e);
    const go = (x, at = env) => values(x, at, inner);
    if (isStringLiteralLike(e) || ts.isNumericLiteral(e)) return [{ text: e.text }];
    if (ts.isArrayLiteralExpression(e)) return [{ array: e, env }];
    if (ts.isObjectLiteralExpression(e)) return [{ object: e, env }];
    if (ts.isFunctionLike(e)) return [{ fn: e, env }];
    if (ts.isConditionalExpression(e)) return [...go(e.whenTrue), ...go(e.whenFalse)];
    if (ts.isBinaryExpression(e) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(e.operatorToken.kind)) return [...go(e.left), ...go(e.right)];
    if (ts.isCallExpression(e)) {
      if (from(e.expression, REDUX) === 'createAction') return [{ creator: e, env }];
      if (OPTIONS.has(from(e.expression, TANSTACK)) && e.arguments[0]) return go(e.arguments[0]);
      if (outsider(e.expression)) return [{ why: 'made by a library' }];
      return go(e.expression).flatMap((v) => (v.creator ? [{ action: v.creator, env: v.env }] : v.fn ? returnsOf(v.fn).flatMap((r) => go(r, given(v, e.arguments, env))) : [v.why ? v : { why: 'not a function of the repo' }]));
    }
    if (ts.isIdentifier(e) || ts.isPropertyAccessExpression(e)) {
      const d = declOf(last(e));
      if (d) {
        if (changed.has(d)) return [{ why: 'reassigned' }];
        if (ts.isFunctionLike(d)) return [{ fn: d, env }];
        if (ts.isParameterDeclaration(d)) return env.has(d) ? go(env.get(d).e, env.get(d).env) : [{ why: 'parameter' }];
        if (ts.isBindingElement(d)) return [{ why: ts.findAncestor(d, (x) => ts.isParameterDeclaration(x) || ts.isVariableDeclaration(x)).kind === ts.SyntaxKind.Parameter ? 'parameter' : 'destructured' }];
        if (ts.isShorthandPropertyAssignment(d)) return go(d.name);
        if ((ts.isVariableDeclaration(d) || ts.isPropertyAssignment(d) || ts.isPropertyDeclaration(d) || ts.isEnumMember(d)) && d.initializer) return go(d.initializer);
        return [{ why: 'only its type is known' }];
      }
      if (outsider(e)) return [{ why: 'made by a library' }];
      // a property of what an expression gives: `getOptions(id).queryKey`
      if (ts.isPropertyAccessExpression(e)) return go(e.expression).flatMap((v) => (v.object ? prop(v.object, e.name.text, v.env, inner) : [v.why ? v : { why: 'only its type is known' }]));
    }
    return [{ why: 'computed' }];
  }

  /** The values of an object's property; a spread is looked into, the last one written wins. */
  function prop(o, name, env, seen) {
    for (const p of o.properties.toReversed()) {
      if (ts.isSpreadAssignment(p)) {
        const got = values(p.expression, env, seen).flatMap((v) => (v.object ? prop(v.object, name, v.env, seen) ?? [] : []));
        if (got.length) return got;
      } else if (p.name && p.name.getText().replace(/['"]/g, '') === name) {
        return values(ts.isPropertyAssignment(p) ? p.initializer : ts.isShorthandPropertyAssignment(p) ? p.name : p, env, seen);
      }
    }
    return [{ why: 'no key' }];
  }

  // --- keys ---

  /**
   * What the first part of a key says of its identity: the constant it names, or, where a caller gave it,
   * the place it was given. `passed`: the array around it is then every caller's and identifies none.
   */
  function headOf(e, env) {
    e = bare(e);
    const d = ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) ? declOf(last(e)) : null;
    if (d && ts.isParameterDeclaration(d)) {
      const arg = env.get(d);
      if (!arg) return { ids: [], named: false, passed: true };
      const head = headOf(arg.e, arg.env);
      return { ids: head.ids.length ? head.ids : [idOf(bare(arg.e))], named: head.named, passed: true };
    }
    const named = Boolean(d) && !ts.isBindingElement(d);
    return { ids: named ? [idOf(d)] : [], named, passed: false };
  }
  const textOf = (e, env) => { const vs = values(e, env); return vs.length === 1 && vs[0].text !== undefined ? vs[0].text : null; };

  /** The key an array writes, or `{why}` when nothing says what it starts with. */
  function arrayKey(a, env) {
    let ids = [idOf(a)];
    const segments = [];
    for (const [i, e] of a.elements.entries()) {
      const spread = ts.isSpreadElement(e);
      const under = spread ? values(e.expression, env) : null;
      const inner = under?.length === 1 && under[0].array ? arrayKey(under[0].array, under[0].env) : null;
      const parts = spread ? inner?.segments ?? [null] : [textOf(e, env)];
      if (!i) {
        const head = headOf(spread ? e.expression : e, env);
        if (spread ? !inner : parts[0] === null && !head.named) return { why: inner?.why ?? 'first part not known' };
        if (inner?.why) return inner;
        ids = [...(head.passed ? [] : ids), ...(inner?.ids ?? head.ids)];
      }
      segments.push(...parts);
    }
    return { ids, segments };
  }
  const actionKey = (creator, env) => {
    const [type] = creator.arguments;
    const head = type ? headOf(type, env) : { ids: [], passed: false };
    return { ids: [...(head.passed ? [] : [idOf(creator)]), ...head.ids], segments: [type ? textOf(type, env) : null] };
  };

  /** A site, its values turned into keys by `read`, which gives null for a value that is none. */
  function siteOf(call, kind, role, match, vs, read) {
    const keys = [];
    const why = new Set();
    for (const v of vs) {
      const k = v.why ? v : read(v);
      if (k && !k.why) keys.push(k); else why.add(k?.why ?? `not ${kind === 'action' ? 'an action' : 'an array'}`);
    }
    const file = relative(call);
    return { file, line: lineOf(call), kind, role, match, keys, why: [...why], home: homeOf(file) };
  }
  const queryKey = (v) => (v.array ? arrayKey(v.array, v.env) : null);
  const optionKey = (arg) => (arg ? values(arg).flatMap((v) => (v.object ? prop(v.object, 'queryKey', v.env) : v.array ? [v] : [v.why ? v : { why: 'no key' }])) : [{ why: 'no key' }]);
  const written = (v) => {
    if (v.action) return actionKey(v.action, v.env);
    const p = v.object?.properties.find((x) => ts.isPropertyAssignment(x) && x.name.getText() === 'type');
    return p ? { ids: headOf(p.initializer, v.env).ids, segments: [textOf(p.initializer, v.env)] } : null;
  };
  const handled = (v) => (v.creator ? actionKey(v.creator, v.env) : v.text !== undefined ? { ids: [], segments: [v.text] } : null);
  /** The values of listed arguments, a spread array's elements among them. */
  const listed = (args) => args.flatMap((a) => (ts.isSpreadElement(a) ? values(a.expression).flatMap((v) => (v.array ? listed([...v.array.elements]) : [{ why: v.why ?? 'computed' }])) : values(a)));

  /** What a call writes or reads; null for any other call. */
  function read(c) {
    const name = last(c.expression).text;
    const args = [...c.arguments];
    if (name === 'dispatch' && args.length) return siteOf(c, 'action', 'write', 'exact', values(args[0]), written);
    if (from(c.expression, REDUX) === 'ofType') return siteOf(c, 'action', 'read', 'exact', listed(args), handled);
    if (from(c.expression, REDUX) === 'on') return siteOf(c, 'action', 'read', 'exact', listed(args.slice(0, -1)), handled);
    if (HOOKS.has(from(c.expression, TANSTACK))) return siteOf(c, 'query', 'read', 'exact', optionKey(args[0]), queryKey);
    if (ts.isPropertyAccessExpression(c.expression) && Object.hasOwn(CLIENT, name)) {
      const [role, match, where] = CLIENT[name];
      const exact = args[0] && ts.isObjectLiteralExpression(args[0]) && args[0].properties.some((p) => ts.isPropertyAssignment(p) && p.name.getText() === 'exact' && p.initializer.kind === ts.SyntaxKind.TrueKeyword);
      return siteOf(c, 'query', role, exact ? 'exact' : match, where === 'key' ? (args[0] ? values(args[0]) : [{ why: 'no key' }]) : optionKey(args[0]), queryKey);
    }
    return null;
  }
  return settle(calls, read).filter(Boolean).flatMap((s) => (s.role === 'both' ? ['read', 'write'].map((role) => ({ ...s, role })) : [s]));
}
