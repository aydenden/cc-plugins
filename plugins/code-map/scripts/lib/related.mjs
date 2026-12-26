/**
 * Files to look at next from one file: those most closely joined to it by imports, either way. Pure.
 *
 * The order is personalized PageRank — where a walk over the imports, returning to the start half
 * the time, spends its time. Replaying past commits, it put more of the files edited together in
 * the first ten than focus order did (docs/research/2026-12-26-code-map-file-rank.md in the
 * marketplace repo). Integration links are left out: with them the order was no better.
 */

import { DEFAULT_TOP } from './focus.mjs';

/** How often the walk goes on to a neighbour instead of back to the start. */
const FOLLOW = 0.5;
/** Steps walked; what is left to settle halves with each. */
const ROUNDS = 40;

/**
 * @typedef {object} RelatedFile
 * @property {string} file
 * @property {'dependency'|'user'|'both'|'nearby'|'between'} role the start imports it, it imports
 *   the start, each imports the other, it is further away; or it only joins a listed file to the start
 * @property {number} hop fewest imports between it and the start, either way
 */

/**
 * The files most related to one file, most related first; files that rank the same come by path.
 * @param {{files: string[], edges: Array<{from: string, to: string}>}} graph
 * @param {string} file one of its files
 * @param {number} [top] how many to list
 * @returns {{files: RelatedFile[], between: RelatedFile[], edges: Array<{from: string, to: string}>, reached: number}}
 *   edges: for each file, the imports joining it to the neighbour that leads back to the start;
 *   between: such neighbours that did not make the list; reached: files a walk can get to at all
 */
export function relatedFiles(graph, file, top = DEFAULT_TOP) {
  const { files, near, arrows } = indexed(graph);
  const start = files.indexOf(file);
  const hops = hopsFrom(near, start);
  const rank = walk(near, start);
  const reached = files.map((_, i) => i).filter((i) => i !== start && hops[i] >= 0);
  const listed = reached.sort((a, b) => rank[b] - rank[a] || a - b).slice(0, top);

  const shown = new Set([start, ...listed]);
  const between = [];
  const edges = [];
  const queue = [...listed];
  for (const i of queue) {
    const via = wayBack({ near, hops, rank }, i);
    for (const [from, to] of [[i, via], [via, i]]) if (arrows.has(`${from}>${to}`)) edges.push({ from: files[from], to: files[to] });
    if (shown.has(via)) continue;
    shown.add(via);
    between.push(via);
    queue.push(via);
  }

  const roleOf = (i) => {
    if (hops[i] > 1) return 'nearby';
    const used = arrows.has(`${start}>${i}`);
    return used && arrows.has(`${i}>${start}`) ? 'both' : used ? 'dependency' : 'user';
  };
  return {
    files: listed.map((i) => ({ file: files[i], role: roleOf(i), hop: hops[i] })),
    between: between.map((i) => ({ file: files[i], role: 'between', hop: hops[i] })),
    edges,
    reached: reached.length,
  };
}

/** The neighbour one step closer to the start that passes the most rank on. */
function wayBack({ near, hops, rank }, i) {
  const passes = (j) => settle(rank[j] / near[j].length);
  return near[i].filter((j) => hops[j] === hops[i] - 1).reduce((best, j) => (passes(j) > passes(best) ? j : best));
}

/** Sums taken in another order differ in their last digits, which must not decide a tie. */
const settle = (n) => Number(n.toPrecision(12));

function walk(near, start) {
  let rank = new Float64Array(near.length);
  rank[start] = 1;
  for (let round = 0; round < ROUNDS; round++) {
    const next = new Float64Array(near.length);
    let home = 0;
    for (let i = 0; i < near.length; i++) {
      if (!rank[i]) continue;
      const passed = near[i].length ? rank[i] * FOLLOW : 0;
      home += rank[i] - passed;
      for (const j of near[i]) next[j] += passed / near[i].length;
    }
    next[start] += home;
    rank = next;
  }
  return rank.map(settle);
}

/** Steps from the start to each node; -1 where no walk gets to. */
function hopsFrom(near, start) {
  const hops = new Int32Array(near.length).fill(-1);
  hops[start] = 0;
  const queue = [start];
  for (const i of queue) for (const j of near[i]) if (hops[j] < 0) { hops[j] = hops[i] + 1; queue.push(j); }
  return hops;
}

/** Files as numbers in path order, whom each touches either way, and which way the imports go. */
function indexed(graph) {
  const files = [...graph.files].sort();
  const at = new Map(files.map((f, i) => [f, i]));
  const near = files.map(() => new Set());
  const arrows = new Set();
  for (const { from, to } of graph.edges) {
    const [a, b] = [at.get(from), at.get(to)];
    // an import can end at a picture or a JSON file, which is not among the files
    if (a === undefined || b === undefined || a === b) continue;
    near[a].add(b);
    near[b].add(a);
    arrows.add(`${a}>${b}`);
  }
  return { files, near: near.map((s) => [...s].sort((a, b) => a - b)), arrows };
}
