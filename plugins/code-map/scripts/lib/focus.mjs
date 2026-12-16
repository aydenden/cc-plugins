/**
 * Focus lens without a code index: who depends on a file (import graph, reversed), and who mentions
 * a symbol (definition by regex, uses by whole-word text match). Pure.
 *
 * Text match is an approximation — a different symbol with the same name counts, a call through
 * an alias does not. When codegraph is installed its `callers`/`impact` answers replace this.
 */

import { langOf } from './graph.mjs';

/**
 * Files that import `file`, directly or through up to `depth` hops, and the files it imports.
 * @param {{edges: Array<{from: string, to: string}>}} graph
 * @param {string} file
 * @param {number} [depth]
 * @returns {{nodes: Map<string, number>, edges: Array<{from: string, to: string}>}} node → hop (0 = the focus, -1 = imported by the focus)
 */
export function fileFocus(graph, file, depth = 2) {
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

/**
 * Files that declare the symbol and files that mention it by whole word.
 * @param {Array<{path: string, text: string}>} sources
 * @param {string} name
 * @returns {{defs: string[], users: Array<{file: string, count: number}>}}
 */
export function symbolFocus(sources, name) {
  if (!/^[A-Za-z_$][\w$]*$/.test(name)) throw new Error(`not a symbol name: "${name}"`);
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
