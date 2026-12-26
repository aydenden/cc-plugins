/**
 * Focus lens without a code index: who depends on a file (the graph, reversed), the chain between
 * two files, the hub files, and who mentions a symbol — declarations and references from the
 * extracted facts, whole-word text where no grammar read the file. Pure.
 *
 * A symbol is matched by name, so a different symbol of the same name counts and a call through an
 * alias does not. When codegraph is installed its `callers`/`impact` answers replace this.
 */

import { langOf } from './graph.mjs';
import { DI_KIND } from './link.mjs';

/** Hops of importers fileFocus follows when none is given. */
export const DEFAULT_FOCUS_DEPTH = 2;
/** Files of each kind hubs lists when no count is given. */
export const DEFAULT_TOP = 10;

/**
 * Files that import `file`, directly or through up to `depth` hops, and the files it imports.
 * @param {{edges: Array<{from: string, to: string}>}} graph
 * @param {string} file
 * @param {number} [depth]
 * @returns {{nodes: Map<string, number>, edges: Array<{from: string, to: string}>}} node → hop (0 = the focus, -1 = imported by the focus)
 */
export function fileFocus(graph, file, depth = DEFAULT_FOCUS_DEPTH) {
  const nodes = new Map([[file, 0]]);
  const edges = [];
  let frontier = [file];
  for (let hop = 1; hop <= depth && frontier.length; hop++) {
    const next = [];
    for (const target of frontier) {
      for (const e of graph.edges) {
        if (e.to !== target) continue;
        edges.push(e);
        if (!nodes.has(e.from)) { nodes.set(e.from, hop); next.push(e.from); }
      }
    }
    frontier = next;
  }
  for (const e of graph.edges) {
    if (e.from !== file) continue;
    edges.push(e);
    if (!nodes.has(e.to)) nodes.set(e.to, -1);
  }
  return { nodes, edges };
}

// files or names listed in one note before the rest are only counted
const NOTED = 10;
const listed = (xs) => `${xs.slice(0, NOTED).join(', ')}${xs.length > NOTED ? ` and ${xs.length - NOTED} more` : ''}`;

/**
 * What is not known about the injections a file takes part in, a line each: types it asks for or
 * declares whose implementation was not found, and implementations it registers that no file was
 * found to ask for. Without these an empty answer would read as "nothing depends on it".
 * @param {{unresolved?: Array<{file: string, line: number, kind: string, why: string, key?: string, of?: string}>, unasked?: Array<{file: string, name: string}>}} graph
 * @param {string} file
 * @returns {string[]}
 */
export function injectionNotes({ unresolved = [], unasked = [] }, file) {
  const missing = unresolved.filter((u) => u.kind === DI_KIND);
  const asks = missing.filter((u) => u.file === file);
  const notes = asks.length ? [`injected here, implementation not found: ${listed(asks.map((u) => `${u.key} (line ${u.line}, ${u.why})`))}`] : [];
  for (const [key, us] of Map.groupBy(missing.filter((u) => u.of === file && u.file !== file), (u) => u.key)) {
    notes.push(`${key} is injected into ${us.length} file(s), implementation not found (${us[0].why}): ${listed(us.map((u) => u.file))}`);
  }
  const idle = unasked.filter((u) => u.file === file).map((u) => u.name);
  if (idle.length) notes.push(`registered for injection, no file asking for it found: ${listed(idle)} — not proof that nothing uses it`);
  return notes;
}

/**
 * The shortest chain of edges from one file to another, following edge direction.
 * @param {{edges: Array<{from: string, to: string}>}} graph
 * @param {string} from
 * @param {string} to
 * @returns {Array<{from: string, to: string}>|null} [] when from is to, null when no chain exists
 */
export function pathBetween(graph, from, to) {
  if (from === to) return [];
  const out = new Map();
  for (const e of graph.edges) {
    if (!out.has(e.from)) out.set(e.from, []);
    out.get(e.from).push(e);
  }
  const via = new Map([[from, null]]);
  let frontier = [from];
  while (frontier.length && !via.has(to)) {
    const next = [];
    for (const node of frontier) {
      for (const e of out.get(node) ?? []) {
        if (via.has(e.to)) continue;
        via.set(e.to, e);
        next.push(e.to);
      }
    }
    frontier = next;
  }
  if (!via.has(to)) return null;
  const steps = [];
  for (let e = via.get(to); e; e = via.get(e.from)) steps.unshift(e);
  return steps;
}

/**
 * The files with the most incoming edges (depended on) and the most outgoing ones (depend on most).
 * @param {{edges: Array<{from: string, to: string, count?: number}>}} graph an edge of a collapsed
 *   graph weighs as many file edges as it stands for
 * @param {number} [top]
 * @returns {{in: Array<{file: string, count: number}>, out: Array<{file: string, count: number}>}}
 */
export function hubs(graph, top = DEFAULT_TOP) {
  const count = (key) => {
    const n = new Map();
    for (const e of graph.edges) n.set(e[key], (n.get(e[key]) ?? 0) + (e.count ?? 1));
    return [...n].map(([file, c]) => ({ file, count: c }))
      .sort((a, b) => b.count - a.count || a.file.localeCompare(b.file)).slice(0, top);
  };
  return { in: count('to'), out: count('from') };
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Declaration patterns per language; `N` is replaced with the escaped symbol name. */
const DEF = {
  js: ['(?:function\\*?|class|interface|type|enum)\\s+N\\b', '(?:const|let|var)\\s+N\\s*[=:]', '^\\s*(?:async\\s+)?N\\s*\\([^)]*\\)\\s*\\{'],
  py: ['^\\s*(?:async\\s+)?def\\s+N\\b', '^\\s*class\\s+N\\b', '^N\\s*='],
  go: ['^func\\s+(?:\\([^)]*\\)\\s*)?N\\b', '^type\\s+N\\b', '^(?:var|const)\\s+N\\b'],
  java: ['(?:class|interface|enum|record)\\s+N\\b', '\\b[\\w<>\\[\\],]+\\s+N\\s*\\([^;{]*\\)\\s*(?:throws[^{]*)?\\{', '\\bfun\\s+N\\b'],
  c: ['^[\\w\\s\\*]+\\bN\\s*\\([^;]*\\)\\s*\\{', '(?:struct|enum|class)\\s+N\\b', '#define\\s+N\\b'],
  rust: ['\\bfn\\s+N\\b', '\\b(?:struct|enum|trait|type)\\s+N\\b', '\\b(?:const|static)\\s+N\\b'],
};

/**
 * Whether a file declares the symbol.
 * @param {string} file
 * @param {string} text
 * @param {string} name
 */
export function declares(file, text, name) {
  const patterns = DEF[langOf(file)];
  if (!patterns) return false;
  return patterns.some((p) => new RegExp(p.replace(/N/g, escapeRe(name)), 'm').test(text));
}

const checkName = (name) => {
  if (!/^[A-Za-z_$][\w$]*$/.test(name)) throw new Error(`not a symbol name: "${name}"`);
};

/**
 * Files that declare the symbol and files whose code mentions it, from extracted facts.
 * A user with no edge to any declaring file may mean a different symbol of the same name, so it is
 * marked suspect rather than dropped.
 * @param {import('./facts.mjs').Fact[]} facts
 * @param {string} name
 * @param {{edges: Array<{from: string, to: string}>}} graph
 * @returns {{defs: string[], users: Array<{file: string, suspect: boolean}>}} users reached by an edge first
 */
export function symbolFocus(facts, name, graph) {
  checkName(name);
  const defs = facts.filter((f) => f.defs.some((d) => d.name === name)).map((f) => f.path);
  const defSet = new Set(defs);
  const reaches = new Set(graph.edges.filter((e) => defSet.has(e.to)).map((e) => e.from));
  const users = facts.filter((f) => !defSet.has(f.path) && f.refs.includes(name))
    .map((f) => ({ file: f.path, suspect: !reaches.has(f.path) }));
  return { defs, users: [...users.filter((u) => !u.suspect), ...users.filter((u) => u.suspect)] };
}

/**
 * Files that declare the symbol and files that mention it by whole word — the fallback when no
 * grammar is installed.
 * @param {Array<{path: string, text: string}>} sources
 * @param {string} name
 * @returns {{defs: string[], users: Array<{file: string, count: number}>}}
 */
export function textSymbolFocus(sources, name) {
  checkName(name);
  const word = new RegExp(`(?<![\\w$])${escapeRe(name)}(?![\\w$])`, 'g');
  const defs = [];
  const users = [];
  for (const { path, text } of sources) {
    if (!langOf(path)) continue;
    if (declares(path, text, name)) { defs.push(path); continue; }
    const count = text.match(word)?.length ?? 0;
    if (count) users.push({ file: path, count });
  }
  return { defs, users: users.sort((a, b) => b.count - a.count || a.file.localeCompare(b.file)) };
}
