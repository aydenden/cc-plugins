/**
 * Ground truth for state links: which writes and reads of a Redux/NgRx action or a TanStack Query key
 * reach the same declaration. TypeScript's symbols say what a name stands for, and the value written
 * there is followed through constants, functions of the repo and options objects.
 *
 * Dependencies are not installed. What only a library's types (`createActionGroup`, `createSlice`) or a
 * caller (a parameter) could tell is left out of the score, with its reason. An action an effect emits
 * by returning it is no write here: only `dispatch(…)` is.
 */
import path from 'node:path';
import ts from 'typescript';

import { nestProgram } from './nest-oracle.mjs';

/** The repo's sources as one TypeScript program; nothing in it is specific to NestJS. */
export const stateProgram = nestProgram;

const TANSTACK = /^@tanstack\/[\w-]*query/;
const REDUX = /^(@ngrx\/(store|effects)|@reduxjs\/toolkit)$/;
const OPTIONS = new Set(['queryOptions', 'infiniteQueryOptions']);
const HOOKS = new Set([...OPTIONS, 'useQuery', 'useSuspenseQuery', 'useInfiniteQuery', 'useSuspenseInfiniteQuery']);
// client method → its role, how its key reaches others, and whether the key is the first argument or an option
const CLIENT = {
  getQueryData: ['read', 'exact', 'key'], getQueryState: ['read', 'exact', 'key'], setQueryData: ['write', 'exact', 'key'],
  ...Object.fromEntries(['fetchQuery', 'prefetchQuery', 'ensureQueryData', 'fetchInfiniteQuery', 'prefetchInfiniteQuery'].map((n) => [n, ['write', 'exact', 'option']])),
  ...Object.fromEntries(['invalidateQueries', 'refetchQueries', 'resetQueries', 'removeQueries', 'setQueriesData'].map((n) => [n, ['write', 'prefix', 'option']])),
};
const CHANGES = new Set(['push', 'unshift', 'splice', 'pop', 'shift']);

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

/**
 * Every write and read of an action or a query key.
 * @param {ReturnType<typeof stateProgram>} index
 * @returns {Site[]}
 */
export function stateSites({ program, root, files, sources }) {
  const checker = program.getTypeChecker();
  const own = new Set(sources);
  const relative = (n) => path.relative(root, n.getSourceFile().fileName).replaceAll('\\', '/');
  const lineOf = (n) => n.getSourceFile().getLineAndCharacterOfPosition(n.getStart()).line + 1;
  const idOf = (n) => `${relative(n)}:${lineOf(n)}:${n.getStart()}`;
  const packages = files.filter((f) => path.posix.basename(f) === 'package.json').map((f) => path.posix.dirname(f)).sort((a, b) => b.length - a.length);
  const homeOf = (f) => packages.find((d) => d === '.' || f.startsWith(`${d}/`)) ?? '.';

  // --- names ---

  const bare = (e) => { while (e && (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e) || ts.isAwaitExpression(e) || ts.isTypeAssertionExpression(e))) e = e.expression; return e; };
  const last = (e) => (ts.isPropertyAccessExpression(e) ? e.name : e);
  function declOf(n) {
    let s = checker.getSymbolAtLocation(n);
    if (s && ts.isShorthandPropertyAssignment(n.parent)) s = checker.getShorthandAssignmentValueSymbol(n.parent);
    if (s && s.flags & ts.SymbolFlags.Alias) s = checker.getAliasedSymbol(s);
    const d = s?.valueDeclaration ?? s?.declarations?.[0];
    return d && own.has(relative(d)) ? d : null;
  }
  /** `{module, name}` when a name or `ns.name` is imported from outside the repo. */
  function outsider(n) {
    const id = ts.isPropertyAccessExpression(n) ? n.expression : n;
    const d = ts.isIdentifier(id) && checker.getSymbolAtLocation(id)?.declarations?.[0];
    if (!d || !(ts.isImportSpecifier(d) || ts.isImportClause(d) || ts.isNamespaceImport(d)) || declOf(last(n))) return null;
    const module = ts.findAncestor(d, ts.isImportDeclaration).moduleSpecifier.text;
    return { module, name: ts.isPropertyAccessExpression(n) ? n.name.text : ts.isImportSpecifier(d) ? (d.propertyName ?? d.name).text : id.text };
  }
  const from = (n, module) => { const o = outsider(n); return o && module.test(o.module) ? o.name : null; };

  const calls = [];
  const changed = new Set(); // declarations given another value after the first
  for (const f of sources) {
    const visit = (n) => {
      if (ts.isCallExpression(n)) {
        calls.push(n);
        if (ts.isPropertyAccessExpression(n.expression) && CHANGES.has(n.expression.name.text)) changed.add(declOf(last(n.expression.expression)));
      } else if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment) changed.add(declOf(last(n.left)));
      ts.forEachChild(n, visit);
    };
    const sf = program.getSourceFile(path.join(root, f));
    if (sf) visit(sf);
  }

  // --- values ---

  const returnsOf = (fn) => {
    if (!fn.body) return [];
    if (!ts.isBlock(fn.body)) return [fn.body];
    const out = [];
    const visit = (n) => { if (ts.isFunctionLike(n) || ts.isClassLike(n)) return; if (ts.isReturnStatement(n) && n.expression) out.push(n.expression); ts.forEachChild(n, visit); };
    ts.forEachChild(fn.body, visit);
    return out;
  };

  /**
   * What an expression can stand for, one entry per alternative: `{creator}` a createAction call,
   * `{action}` what calling one gives, `{object}`, `{array}`, `{text}`, `{fn}`, or `{why}` it is not known.
   */
  function values(e, seen = new Set()) {
    e = bare(e);
    if (seen.has(e)) return [{ why: 'refers to itself' }];
    const inner = new Set(seen).add(e);
    const go = (x) => values(x, inner);
    if (ts.isStringLiteralLike(e) || ts.isNumericLiteral(e)) return [{ text: e.text }];
    if (ts.isArrayLiteralExpression(e)) return [{ array: e }];
    if (ts.isObjectLiteralExpression(e)) return [{ object: e }];
    if (ts.isFunctionLike(e)) return [{ fn: e }];
    if (ts.isConditionalExpression(e)) return [...go(e.whenTrue), ...go(e.whenFalse)];
    if (ts.isBinaryExpression(e) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(e.operatorToken.kind)) return [...go(e.left), ...go(e.right)];
    if (ts.isCallExpression(e)) {
      if (from(e.expression, REDUX) === 'createAction') return [{ creator: e }];
      if (OPTIONS.has(from(e.expression, TANSTACK)) && e.arguments[0]) return go(e.arguments[0]);
      if (outsider(e.expression)) return [{ why: 'made by a library' }];
      return go(e.expression).flatMap((v) => (v.creator ? [{ action: v.creator }] : v.fn ? returnsOf(v.fn).flatMap(go) : [v.why ? v : { why: 'not a function of the repo' }]));
    }
    if (ts.isIdentifier(e) || ts.isPropertyAccessExpression(e)) {
      const d = declOf(last(e));
      if (d) {
        if (changed.has(d)) return [{ why: 'reassigned' }];
        if (ts.isFunctionLike(d)) return [{ fn: d }];
        if (ts.isParameter(d)) return [{ why: 'parameter' }];
        if (ts.isBindingElement(d)) return [{ why: ts.findAncestor(d, (x) => ts.isParameter(x) || ts.isVariableDeclaration(x)).kind === ts.SyntaxKind.Parameter ? 'parameter' : 'destructured' }];
        if (ts.isShorthandPropertyAssignment(d)) return go(d.name);
        if ((ts.isVariableDeclaration(d) || ts.isPropertyAssignment(d) || ts.isPropertyDeclaration(d) || ts.isEnumMember(d)) && d.initializer) return go(d.initializer);
        return [{ why: 'only its type is known' }];
      }
      if (outsider(e)) return [{ why: 'made by a library' }];
      // a property of what an expression gives: `getOptions(id).queryKey`
      if (ts.isPropertyAccessExpression(e)) return go(e.expression).flatMap((v) => (v.object ? prop(v.object, e.name.text, inner) : [v.why ? v : { why: 'only its type is known' }]));
    }
    return [{ why: 'computed' }];
  }

  /** The values of an object's property; a spread is looked into, the last one written wins. */
  function prop(o, name, seen) {
    for (const p of o.properties.toReversed()) {
      if (ts.isSpreadAssignment(p)) {
        const got = values(p.expression, seen).flatMap((v) => (v.object ? prop(v.object, name, seen) ?? [] : []));
        if (got.length) return got;
      } else if (p.name && p.name.getText().replace(/['"]/g, '') === name) {
        return values(ts.isPropertyAssignment(p) ? p.initializer : ts.isShorthandPropertyAssignment(p) ? p.name : p, seen);
      }
    }
    return [{ why: 'no key' }];
  }

  // --- keys ---

  /** The id of the constant an expression names, if it names one. */
  const constant = (e) => {
    const d = ts.isIdentifier(bare(e)) || ts.isPropertyAccessExpression(bare(e)) ? declOf(last(bare(e))) : null;
    return d && !ts.isParameter(d) && !ts.isBindingElement(d) ? [idOf(d)] : [];
  };
  const textOf = (e) => { const vs = values(e); return vs.length === 1 && vs[0].text !== undefined ? vs[0].text : null; };

  function arrayKey(a) {
    const ids = [idOf(a)];
    const segments = [];
    a.elements.forEach((e, i) => {
      if (!ts.isSpreadElement(e)) {
        if (!i) ids.push(...constant(e));
        segments.push(textOf(e));
        return;
      }
      const vs = values(e.expression);
      const under = vs.length === 1 && vs[0].array ? arrayKey(vs[0].array) : null;
      if (!i && under) ids.push(...under.ids);
      segments.push(...(under?.segments ?? [null]));
    });
    return { ids, segments };
  }
  const actionKey = (creator) => {
    const [type] = creator.arguments;
    return { ids: [idOf(creator), ...(type ? constant(type) : [])], segments: [type ? textOf(type) : null] };
  };

  const sites = [];
  /** Add a site, its values turned into keys by `read`, which gives null for a value that is none. */
  function add(call, kind, role, match, vs, read) {
    const keys = [];
    const why = new Set();
    for (const v of vs) {
      const k = v.why ? null : read(v);
      if (k) keys.push(k); else why.add(v.why ?? `not ${kind === 'action' ? 'an action' : 'an array'}`);
    }
    const file = relative(call);
    sites.push({ file, line: lineOf(call), kind, role, match, keys, why: [...why], home: homeOf(file) });
  }
  const queryKey = (v) => (v.array ? arrayKey(v.array) : null);
  const optionKey = (arg) => (arg ? values(arg).flatMap((v) => (v.object ? prop(v.object, 'queryKey') : v.array ? [v] : [v.why ? v : { why: 'no key' }])) : [{ why: 'no key' }]);
  const written = (v) => {
    if (v.action) return actionKey(v.action);
    const p = v.object?.properties.find((x) => ts.isPropertyAssignment(x) && x.name.getText() === 'type');
    return p ? { ids: constant(p.initializer), segments: [textOf(p.initializer)] } : null;
  };
  const handled = (v) => (v.creator ? actionKey(v.creator) : v.text !== undefined ? { ids: [], segments: [v.text] } : null);
  /** The values of listed arguments, a spread array's elements among them. */
  const listed = (args) => args.flatMap((a) => (ts.isSpreadElement(a) ? values(a.expression).flatMap((v) => (v.array ? listed(v.array.elements) : [{ why: v.why ?? 'computed' }])) : values(a)));

  for (const c of calls) {
    const name = last(c.expression).text;
    const args = [...c.arguments];
    if (name === 'dispatch' && args.length) add(c, 'action', 'write', 'exact', values(args[0]), written);
    else if (from(c.expression, REDUX) === 'ofType') add(c, 'action', 'read', 'exact', listed(args), handled);
    else if (from(c.expression, REDUX) === 'on') add(c, 'action', 'read', 'exact', listed(args.slice(0, -1)), handled);
    else if (HOOKS.has(from(c.expression, TANSTACK))) add(c, 'query', 'read', 'exact', optionKey(args[0]), queryKey);
    else if (ts.isPropertyAccessExpression(c.expression) && Object.hasOwn(CLIENT, name)) {
      const [role, match, where] = CLIENT[name];
      const exact = args[0] && ts.isObjectLiteralExpression(args[0]) && args[0].properties.some((p) => ts.isPropertyAssignment(p) && p.name.getText() === 'exact' && p.initializer.kind === ts.SyntaxKind.TrueKeyword);
      add(c, 'query', role, exact ? 'exact' : match, where === 'key' ? (args[0] ? values(args[0]) : [{ why: 'no key' }]) : optionKey(args[0]), queryKey);
    }
  }
  return sites;
}
