/**
 * Graph query — the one place a file graph is cut down before any lens draws it. Pure.
 *
 * map, focus, path and hubs all take the graph this returns, so a filter means the same thing in
 * every command. The option names follow dependency-cruiser's CLI (`--focus`, `--reaches`,
 * `--exclude`, `--collapse`).
 */

import { langOf } from './packs.mjs';

/**
 * @typedef {object} QueryOptions
 * @property {boolean} [foldBarrels] drop barrel files (graph.barrels: barrel → every file it passes
 *   on), sending each edge into one on to the files its `via` lists, or to all of them without one
 * @property {string[]} [prefix] keep only files under one of these path prefixes
 * @property {string[]} [lang] keep only files of these languages (the ids extract lists in `langs`)
 * @property {string} [exclude] drop files matching this regular expression
 * @property {string} [focus] keep files matching this regular expression and their neighbours, but
 *   not the edges between two neighbours at the outermost hop
 * @property {number} [depth] hops of neighbours --focus keeps, either direction (default 1)
 * @property {string} [reaches] keep files matching this regular expression and all that depend on them
 * @property {string} [collapse] fold files into folders, last: a folder depth (`2`) or a regular
 *   expression whose match names the folder (`^packages/[^/]+/`)
 * @property {string[]} [unfolded] files --collapse leaves as themselves, such as a lens's focus
 * @property {boolean} [joinLinks] add graph.links — a call and what serves it, a write and its
 *   readers — as edges of their own kind, so a walk crosses them; off where edges must mean imports
 * @property {string[]} [kinds] keep only edges of these kinds; `import` stands for every dependency
 *   edge (import, template, partial), the rest name link kinds
 */

const DEPENDENCY_KINDS = new Set(['import', 'template', 'partial']);

/** Rings of neighbours `focus` keeps when no depth is given. */
export const DEFAULT_NEIGHBOUR_DEPTH = 1;

/**
 * The part of a graph the options ask for: its files, the edges between them and the outside
 * packages they use. Files are cut
 * by prefix, language and exclude first; focus and reaches then walk what is left.
 * @param {{files: string[], edges: Array<{from: string, to: string, kind: string}>, externals?: Record<string, string[]>}} graph
 * @param {QueryOptions} [opts]
 * @returns {{files: string[], edges: Array<{from: string, to: string, kind: string, count?: number}>, members?: Record<string, string[]>}}
 *   after --collapse, files are folders, an edge counts the file edges it stands for, and members
 *   lists the files folded into each
 */
export function query(graph, { foldBarrels, prefix, lang, exclude, focus, depth = DEFAULT_NEIGHBOUR_DEPTH, reaches, collapse, unfolded = [], joinLinks, kinds } = {}) {
  // folded before any filter, so a consumer keeps its edge to a definition whatever cuts the barrel
  const source = withKinds(foldBarrels && Object.keys(graph.barrels ?? {}).length ? folded(graph) : graph, joinLinks, kinds);
  const excluded = exclude ? new RegExp(exclude) : null;
  const langs = lang?.length ? new Set(lang) : null;
  let files = source.files.filter((f) => (!prefix?.length || prefix.some((p) => f.startsWith(p)))
    && (!langs || langs.has(langOf(f)))
    && !excluded?.test(f));
  let edges = between(source.edges, new Set(files));
  if (focus) {
    const hop = walk(files.filter((f) => new RegExp(focus).test(f)), edges, depth, 'both');
    files = files.filter((f) => hop.has(f));
    // edges inside the outermost ring say how the neighbours connect, not how the focus does
    edges = between(edges, hop).filter((e) => Math.min(hop.get(e.from), hop.get(e.to)) < depth);
  }
  if (reaches) {
    const users = walk(files.filter((f) => new RegExp(reaches).test(f)), edges, Infinity, 'in');
    files = files.filter((f) => users.has(f));
    edges = between(edges, users);
  }
  const kept = { ...source, files, edges, ...(source.externals && { externals: usedBy(source.externals, new Set(files)) }) };
  return collapse ? collapsed(kept, collapse, new Set(unfolded)) : kept;
}

/** Outside packages with only the users that are kept; a package none of them uses goes. */
const usedBy = (externals, kept) => Object.fromEntries(Object.entries(externals)
  .map(([pkg, users]) => [pkg, users.filter((f) => kept.has(f))])
  .filter(([, users]) => users.length));

/** The graph with its links among the edges when asked, cut to the kinds asked for. */
function withKinds(graph, joinLinks, kinds) {
  if (!joinLinks && !kinds?.length) return graph;
  const keep = kinds?.length ? new Set(kinds) : null;
  const edges = [...graph.edges, ...(joinLinks ? graph.links ?? [] : [])]
    .filter((e) => !keep || keep.has(DEPENDENCY_KINDS.has(e.kind) ? 'import' : e.kind));
  return { ...graph, edges };
}

/**
 * The graph without its barrels: an edge into one goes on to the files its `via` names — where
 * the imported names are defined — or, without one, to every file the barrel passes on; the
 * barrel's own edges go with it.
 */
function folded(graph) {
  const barrels = new Map(Object.entries(graph.barrels));
  const edges = new Map();
  const add = (e) => {
    const key = `${e.from}\0${e.to}`;
    if (e.from !== e.to && !edges.has(key)) edges.set(key, e);
  };
  for (const e of graph.edges) {
    if (barrels.has(e.from)) continue;
    if (!barrels.has(e.to)) { add(e); continue; }
    const { via, ...rest } = e;
    for (const to of via ?? barrels.get(e.to)) if (!barrels.has(to)) add({ ...rest, to });
  }
  return { ...graph, files: graph.files.filter((f) => !barrels.has(f)), edges: [...edges.values()] };
}

/**
 * Fold files into folders: `N` keeps a file's first N folders, a pattern keeps what it matches.
 * A file the rule does not reach stays itself. Edges inside one folder go; the rest are merged,
 * each counting the file edges it stands for.
 */
function collapsed(graph, rule, unfolded) {
  const re = /^\d+$/.test(rule) ? null : new RegExp(rule);
  const n = Number(rule);
  const nodeOf = (f) => {
    if (unfolded.has(f)) return f;
    if (re) return re.exec(f)?.[0] || f;
    const parts = f.split('/');
    return parts.length > n ? `${parts.slice(0, n).join('/')}/` : f;
  };
  const merged = new Map();
  for (const e of graph.edges) {
    const from = nodeOf(e.from);
    const to = nodeOf(e.to);
    if (from === to) continue;
    const key = `${from}\0${to}`;
    if (merged.has(key)) merged.get(key).count++;
    else merged.set(key, { from, to, kind: e.kind, count: 1 });
  }
  const members = {};
  for (const f of graph.files) (members[nodeOf(f)] ??= []).push(f);
  return { ...graph, files: Object.keys(members), edges: [...merged.values()], members };
}

const between = (edges, kept) => edges.filter((e) => kept.has(e.from) && kept.has(e.to));

/**
 * Files reached from `start` in up to `hops` steps — against edge direction (`in`), or either way —
 * each with the fewest steps that reach it.
 * @returns {Map<string, number>}
 */
function walk(start, edges, hops, direction) {
  const next = new Map();
  const link = (a, b) => { if (!next.has(a)) next.set(a, []); next.get(a).push(b); };
  for (const e of edges) {
    link(e.to, e.from);
    if (direction === 'both') link(e.from, e.to);
  }
  const seen = new Map(start.map((f) => [f, 0]));
  let frontier = start;
  for (let hop = 1; hop <= hops && frontier.length; hop++) {
    frontier = frontier.flatMap((f) => next.get(f) ?? []).filter((f) => !seen.has(f) && seen.set(f, hop));
  }
  return seen;
}
