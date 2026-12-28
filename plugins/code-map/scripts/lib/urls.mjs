/**
 * URLs among the expressions of JavaScript and TypeScript, and the functions of a repository that stand
 * between a call and the request it makes. Whether a function sends what it is given is said by the file
 * declaring it, so a file's calls are kept by what they are given and the graph puts the two together.
 */

import { exprOf, isFunction, keptKey, leads, scopeAt } from './exprs.mjs';

/**
 * @typedef {import('./exprs.mjs').Expr} Expr
 * @typedef {{fn: string, url: Expr, method?: Expr|'given'}} Wraps a function declared at the top of a file that
 *   sends a URL made of what it is given: its name, the URL and the method in terms of its parameters;
 *   `given` for a method said among the options a caller passes
 * @typedef {{to: string, args: Array<Expr|null>, line: number, wraps?: {fn: string, args: Array<Expr|null>}}} Handed a call of a function by its name,
 *   after that of the module where the whole of one is imported, with
 *   what of its arguments may be a URL or a method; `wraps` the function around it that hands on what it is
 *   given itself, with the arguments in terms of its parameters
 */

/** A URL up to its query string, which is no part of its path; each of several so. */
export function pathOnly(e) {
  if (e?.any) return { any: e.any.map(pathOnly) };
  if (e?.text) return { text: e.text.replace(/[?#][^]*$/, '') };
  const at = e?.tmpl?.findIndex((x) => typeof x === 'string' && /[?#]/.test(x)) ?? -1;
  return at < 0 ? e : { tmpl: [...e.tmpl.slice(0, at), e.tmpl[at].replace(/[?#][^]*$/, '')].filter((x) => x !== '') };
}

/** Whether an expression may be a URL: an object is none, nor is text without a slash. */
export function mayBeUrl(e) {
  if (!e || e.obj || e.list || e.fn || e.new) return false;
  const text = [e.text, ...(e.tmpl ?? [])].filter((x) => typeof x === 'string');
  return !text.length || typeof e.tmpl?.[0] === 'object' || text.some((x) => x.includes('/'));
}

// --- Functions around a request ---

/** The function declared at the top of the file that a node is in, by the name it is declared under. */
function topFunction(n) {
  let fn = null;
  for (let p = n.parent; p; p = p.parent) if (isFunction(p)) fn = p;
  const holder = fn?.parent;
  const atTop = (x) => x?.type === 'program' || x?.type === 'export_statement';
  if (atTop(holder)) return { fn, name: fn.childForFieldName('name')?.text ?? 'default' };
  if (holder?.type !== 'variable_declarator' || !atTop(holder.parent?.parent)) return null;
  return { fn, name: holder.childForFieldName('name').text };
}

const isParam = (e) => Boolean(e && typeof e === 'object' && ('param' in e || (e.of && isParam(e.of))));

/** Whether a URL goes on with a path that is given: after a slash of its own, what is given is a value in it. */
function takesPath(e) {
  if (!e?.tmpl) return e?.any ? e.any.some(takesPath) : isParam(e);
  const at = e.tmpl.findIndex(isParam);
  const before = e.tmpl[at - 1];
  return at >= 0 && (typeof before !== 'string' || before === '/' || !before.endsWith('/'));
}

/**
 * What the function around a request sends of what it is given.
 * @param {import('web-tree-sitter').Node} url the URL as written in the request
 * @param {{method: import('web-tree-sitter').Node|null, passed: boolean}} options the method where it is not
 *   written out, and whether options made elsewhere are passed on
 * @returns {Wraps|null}
 */
export function wrapsOf(url, { method, passed }) {
  const top = topFunction(url);
  if (!top) return null;
  const read = (n) => keptKey(exprOf(n, scopeAt(n, top.fn)));
  const e = pathOnly(read(url));
  if (!takesPath(e)) return null;
  const said = method ? read(method) : passed && 'given';
  return { fn: top.name, url: e, ...(said && { method: said }) };
}

// --- Calls handing a URL on ---

const CALLEE = /(?:([A-Za-z_$][\w$]*)\.)?([A-Za-z_$][\w$]*)\s*[(<]/y;
const ARGUMENTS_SEEN = 200; // characters from the callee on: a URL stands among the first arguments
const URL_WRITTEN = /["'`}]\/|["'`]https?:/;
/** Functions named so are taken to send what they are given, though no URL is written in place. */
const SENDS = /[fF]etch|[rR]equest|[hH]ttp|HTTP|[aA]xios|[aA]jax|Api(?![a-z])|API|^api(?![a-z])/;
/** Read as requests where they are called (point-packs.mjs), or no functions that send: a class, a component. */
const READ_ELSEWHERE = /^([A-Z].*|\$?fetch|ofetch|use(Lazy)?Fetch|useSWR\w*|axios|httpResource|require|import|super)$/;
/** Functions that ask or tell something of what they are given, or go to the disk with it. */
const SENDS_NOTHING = /^((is|has|assert|expect|parse|format|normalize|join|resolve)([A-Z]\w*)?|(read|write|copy|move|remove|delete|open)(File|Dir|Path)\w*|exists\w*|mkdir\w*)$/;
const NAMED = new Set(['identifier', 'member_expression']);
const METHOD = /^(get|post|put|patch|delete|head|options)$/i;

/** A module of a package by its name: `next/link`, `@scope/ui`, but not `./api`, `@/lib/api` or `~/api`. */
const PACKAGE = /^(@[\w-]+\/)?[\w-]/;

/** Whether a URL is written in an expression, or — `loose` — may come out of it. */
function holdsUrl(e, loose) {
  if (!e) return false;
  if (e.tmpl?.[0]?.ref === '__dirname') return false;
  if ('text' in e) return loose ? e.text.includes('/') : /^(\/|https?:\/\/)/.test(e.text);
  if (e.any) return e.any.some((x) => holdsUrl(x, loose));
  if (e.obj) return Object.values(e.obj).some((x) => holdsUrl(x, loose));
  if (e.tmpl) return typeof e.tmpl[0] === 'string' ? holdsUrl({ text: e.tmpl[0] }, loose) : e.tmpl.some((x, i) => typeof x === 'string' && (loose ? x.includes('/') : i === 1 && x.startsWith('/'))) || (loose && leads(e.tmpl[0]));
  return (loose && leads(e)) || (e.args ?? []).some((x) => !x?.obj && holdsUrl(x, loose));
}

function argumentOf(n, scope, loose) {
  if (isFunction(n) || n.type === 'array') return null;
  const holds = (e, wide) => holdsUrl(e, wide) || takesPath(e);
  const isMethod = (e) => 'text' in e && METHOD.test(e.text);
  if (n.type !== 'object') {
    const e = keptKey(pathOnly(exprOf(n, scope)));
    return e && (isMethod(e) || holds(e, loose)) ? e : null;
  }
  const kept = n.namedChildren.flatMap((p) => {
    const short = p.type === 'shorthand_property_identifier';
    if (!short && p.type !== 'pair') return [];
    const name = short ? p.text : p.childForFieldName('key').text;
    const value = short ? p : p.childForFieldName('value');
    if (isFunction(value)) return [];
    const e = keptKey(pathOnly(exprOf(value, scope)));
    // a method not known is not one left out
    return name === 'method' || (e && holds(e, false)) ? [[name, e]] : [];
  });
  return kept.length ? { obj: Object.fromEntries(kept) } : null;
}

/**
 * The calls of a file that may hand a URL to a function of the repository.
 * @param {string} text the file's
 * @param {{nodes: object[], types: string[]}} walk the tree's nodes with their types, every call among them
 * @param {Map<string, string>} binds each name the file imports, by the module it comes from
 * @param {Map<string, string>} renames of those, the ones the module calls otherwise: `*` for the whole module
 * @param {Set<string>} own the functions of the file itself that send what they are given
 * @returns {Handed[]}
 */
export function handedOf(text, { nodes, types }, binds, renames, own) {
  if (!binds.size && !own.size) return [];
  return nodes.flatMap((n, i) => {
    if (types[i] !== 'call_expression') return [];
    // the text turns most calls away: a node's children cost far more to reach
    const start = CALLEE.lastIndex = n.startIndex;
    const [, whole, name] = CALLEE.exec(text) ?? [];
    if (!name || READ_ELSEWHERE.test(name) || SENDS_NOTHING.test(name)) return [];
    if (whole && renames.get(whole) !== '*') return [];
    const to = whole ? `${whole}.${name}` : name;
    const spec = own.has(to) ? '' : binds.get(whole ?? name);
    if (spec === undefined) return [];
    const loose = SENDS.test(name);
    // a package may be one of the repository, but most are not: its function has to say so by its name
    if (!loose && PACKAGE.test(spec)) return [];
    if (!loose && !own.has(to) && !URL_WRITTEN.test(text.slice(start, start + ARGUMENTS_SEEN))) return [];
    // the call may go on from another that starts at the same place: `load(a).then(b)`
    if (n.childForFieldName('function')?.endIndex !== start + to.length) return [];
    const scope = scopeAt(n);
    if (scope.has(whole ?? name)) return [];
    const written = (n.childForFieldName('arguments')?.namedChildren ?? []).filter((a) => a.type !== 'comment');
    const read = (within) => {
      const args = written.map((a) => argumentOf(a, within, loose));
      while (args.length && !args.at(-1)) args.pop();
      return args;
    };
    const args = read(scope);
    // beside a URL, a constant of the module may be the method
    if (args.some(Boolean)) {
      const constants = written.map((a, at) => (!args[at] && NAMED.has(a.type) ? exprOf(a, scope) : null)).map((e) => (e?.ref ? e : null));
      for (let at = 0; at <= constants.findLastIndex(Boolean); at++) args[at] ??= constants[at];
    }
    // with a value in every place, nothing is left that could be handed on
    const top = (loose || own.has(to)) && (args.length < written.length || JSON.stringify(args).includes('null')) ? topFunction(n) : null;
    const given = top ? read(scopeAt(n, top.fn)) : [];
    const wraps = given.some((a) => takesPath(a) || Object.values(a?.obj ?? {}).some(takesPath)) && { fn: top.name, args: given };
    return wraps || args.some((a) => a && !('text' in a && METHOD.test(a.text))) ? [{ to, args, line: n.startPosition.row + 1, ...(wraps && { wraps }) }] : [];
  });
}
