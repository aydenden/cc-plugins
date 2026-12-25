/**
 * Dependency cycles, and the few dependencies to cut to end each. Pure.
 *
 * A cycle here is a set of nodes that all reach each other. What to cut follows grimp: order the
 * nodes by outgoing minus incoming weight and take the edges that run against that order. It is a
 * rule of thumb, not the smallest possible set. Candidates a cycle can do without are dropped, and
 * the rest are ranked by how many nodes each frees.
 */

/** Candidates to cut given for one cycle. */
export const CUTS_SHOWN = 5;

// Candidates times edges above which trying each one takes seconds. A size, not a clock, so the
// answer is the same on every machine.
const RANK_LIMIT = 1_000_000;

/**
 * @typedef {{from: string, to: string, n: number, back: string[]}} Cut an edge to cut, its weight,
 *   and the shortest way back from `to` to `from`, both included; it keeps the edge's other fields
 * @typedef {object} Cycle
 * @property {string[]} nodes by name
 * @property {number} candidates edges that together end the cycle; cuts are the first of them
 * @property {Cut[]} cuts
 * @property {number} left nodes still in a cycle once the cuts are made
 * @property {boolean} rough too large to try each candidate: cuts are the lightest ones, and some
 *   candidates may not be needed
 */

/**
 * Every cycle of a graph, largest first and then by name.
 * @param {Array<{from: string, to: string, n?: number}>} edges n: the weight, 1 by default; the same
 *   edge given again adds its weight, and an edge from a node to itself is no cycle
 * @param {{cuts?: number}} [opts] how many candidates to give for each
 * @returns {Cycle[]}
 */
export function findCycles(edges, { cuts: limit = CUTS_SHOWN } = {}) {
  const graph = indexed(edges);
  const none = new Uint8Array(graph.edges.length);
  return components(graph, none)
    .sort((a, b) => b.length - a.length || a[0] - b[0])
    .map((group) => {
      const inside = new Set(group);
      return describe(indexed(group.flatMap((v) => graph.out[v].filter((e) => inside.has(graph.to[e])).map((e) => graph.edges[e]))), limit);
    });
}

/**
 * File edges folded into edges between boxes, each weighed by the imports behind it.
 * @param {Array<{from: string, to: string}>} edges
 * @param {(edge: {from: string, to: string}) => {from: string, to: string}|null} boxesOf buildView's
 * @returns {Array<{from: string, to: string, n: number, imports: Array<{from: string, to: string}>}>}
 */
export function boxEdges(edges, boxesOf) {
  const folded = new Map();
  for (const { from, to } of edges) {
    const boxes = boxesOf({ from, to });
    if (!boxes) continue;
    const key = `${boxes.from}\0${boxes.to}`;
    if (!folded.has(key)) folded.set(key, { ...boxes, n: 0, imports: [] });
    const box = folded.get(key);
    box.n++;
    box.imports.push({ from, to });
  }
  return [...folded.values()];
}

// --- one cycle ---

function describe(graph, limit) {
  const { names, edges, from, to } = graph;
  const all = against(graph);
  const rough = all.length * edges.length > RANK_LIMIT;
  const candidates = rough ? all : needed(graph, all);
  const chosen = rough || candidates.length <= limit ? candidates.slice(0, limit) : ranked(graph, candidates, limit);
  return {
    nodes: names,
    candidates: candidates.length,
    cuts: chosen.map((e) => ({ ...edges[e], back: wayBack(graph, to[e], from[e]).map((v) => names[v]) })),
    left: stuck(graph, marked(graph, chosen)),
    rough,
  };
}

/** Edges that run against the order of outgoing minus incoming weight, lightest first. */
function against({ names, edges, from, to, out, into }) {
  const score = new Float64Array(names.length);
  edges.forEach((e, i) => { score[from[i]] += e.n; score[to[i]] -= e.n; });
  const at = new Int32Array(names.length).fill(-1);
  for (let place = 0; place < names.length; place++) {
    let pick = -1;
    for (let v = 0; v < names.length; v++) if (at[v] < 0 && (pick < 0 || score[v] > score[pick])) pick = v;
    at[pick] = place;
    // the edges of a placed node no longer count for its neighbours
    for (const e of out[pick]) score[to[e]] += edges[e].n;
    for (const e of into[pick]) score[from[e]] -= edges[e].n;
  }
  return edges.map((_, i) => i).filter((i) => at[to[i]] < at[from[i]]).sort((a, b) => edges[a].n - edges[b].n || a - b);
}

/** The candidates still needed once each has been tried back in, heaviest first. */
function needed(graph, candidates) {
  const gone = marked(graph, candidates);
  for (const e of [...candidates].reverse()) {
    gone[e] = 0;
    if (stuck(graph, gone)) gone[e] = 1;
  }
  return candidates.filter((e) => gone[e]);
}

/** The candidates that free the most nodes, one at a time; a tie goes to the lighter. */
function ranked(graph, candidates, limit) {
  const gone = marked(graph, []);
  const chosen = [];
  while (chosen.length < limit) {
    let best = null;
    for (const e of candidates) {
      if (gone[e]) continue;
      gone[e] = 1;
      const left = stuck(graph, gone);
      gone[e] = 0;
      if (!best || left < best.left) best = { e, left };
    }
    gone[best.e] = 1;
    chosen.push(best.e);
  }
  return chosen;
}

function wayBack({ names, from, to, out }, start, end) {
  const via = new Int32Array(names.length).fill(-1);
  const queue = [start];
  for (let i = 0; i < queue.length && via[end] < 0; i++) {
    for (const e of out[queue[i]]) {
      if (to[e] === start || via[to[e]] >= 0) continue;
      via[to[e]] = e;
      queue.push(to[e]);
    }
  }
  const path = [end];
  while (path[0] !== start) path.unshift(from[via[path[0]]]);
  return path;
}

// --- graph work, on numbers ---

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** The edges merged and ordered by name, with nodes as numbers in name order. */
function indexed(given) {
  const merged = new Map();
  for (const e of given) {
    if (e.from === e.to) continue;
    const key = `${e.from}\0${e.to}`;
    const n = e.n ?? 1;
    if (merged.has(key)) merged.get(key).n += n;
    else merged.set(key, { ...e, n });
  }
  const edges = [...merged.values()].sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to));
  const names = [...new Set(edges.flatMap((e) => [e.from, e.to]))].sort(compare);
  const at = new Map(names.map((name, i) => [name, i]));
  const out = names.map(() => []);
  const into = names.map(() => []);
  edges.forEach((e, i) => { out[at.get(e.from)].push(i); into[at.get(e.to)].push(i); });
  return { names, edges, from: edges.map((e) => at.get(e.from)), to: edges.map((e) => at.get(e.to)), out, into };
}

function marked({ edges }, chosen) {
  const gone = new Uint8Array(edges.length);
  for (const e of chosen) gone[e] = 1;
  return gone;
}

const stuck = (graph, gone) => components(graph, gone).reduce((sum, group) => sum + group.length, 0);

/** Groups of two or more nodes that all reach each other, without the edges that are gone (Tarjan, no recursion). */
function components({ names, to, out }, gone) {
  const index = new Int32Array(names.length).fill(-1);
  const low = new Int32Array(names.length);
  const next = new Int32Array(names.length);
  const open = new Uint8Array(names.length);
  const stack = [];
  const found = [];
  let seen = 0;
  const enter = (v, work) => { index[v] = low[v] = seen++; open[v] = 1; stack.push(v); work.push(v); };
  for (let root = 0; root < names.length; root++) {
    if (index[root] >= 0) continue;
    const work = [];
    enter(root, work);
    while (work.length) {
      const v = work[work.length - 1];
      if (next[v] < out[v].length) {
        const e = out[v][next[v]++];
        if (gone[e]) continue;
        const w = to[e];
        if (index[w] < 0) enter(w, work);
        else if (open[w]) low[v] = Math.min(low[v], index[w]);
        continue;
      }
      work.pop();
      if (work.length) { const parent = work[work.length - 1]; low[parent] = Math.min(low[parent], low[v]); }
      if (low[v] !== index[v]) continue;
      const group = stack.splice(stack.lastIndexOf(v));
      for (const w of group) open[w] = 0;
      if (group.length > 1) found.push(group.sort((a, b) => a - b));
    }
  }
  return found;
}
