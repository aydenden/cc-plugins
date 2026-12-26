#!/usr/bin/env node
/**
 * Which order puts the files a change really needed near the top: `focus` as it is, or files ranked
 * by personalized PageRank. Each past commit that edited 2 to 20 source files is replayed: one of
 * them is the start, the graph is the one from before the commit, and the others are looked for in
 * the first 5, 10 and 20 files of each order.
 *
 *   npm ci --ignore-scripts   (in plugins/code-map, once)
 *   node shared/import-accuracy/file-rank.mjs [--repo NAME] [--commits N] [--details FILE]
 *
 * Every edited file takes its turn as the start. A commit's score is the mean over its starts, and
 * the shares printed are means over commits, so one large commit does not outweigh the others.
 * `as long as focus` cuts every order to the length focus has for the same start.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';

import { corpus, walkBack } from './history.mjs';

const { fileFocus } = await import(new URL('../../plugins/code-map/scripts/lib/focus.mjs', import.meta.url).href);
const TOPS = [5, 10, 20];
const MOST_FILES = 20;
const ROUNDS = 40;
const TEST = /(^|\/)(__tests__|__tests_dts__|tests?|test-utils|fixtures?|__fixtures__|__mocks__|bench(marks)?|testing-utils)\/|\.(test|spec|test-d|bench)\.[cm]?[jt]sx?$/;

// --- orders ---

/** Files and who they touch, either way, by index. */
function indexed(graph) {
  const files = [...graph.files].sort();
  const at = new Map(files.map((f, i) => [f, i]));
  const near = files.map(() => new Set());
  for (const { from, to } of graph.edges) {
    const [a, b] = [at.get(from), at.get(to)];
    if (a === undefined || b === undefined || a === b) continue;
    near[a].add(b);
    near[b].add(a);
  }
  return { files, at, near: near.map((s) => [...s]) };
}

/** Personalized PageRank by power iteration: a walk over the edges, returning to `start`. */
function pageRank({ files, near }, start, follow) {
  let rank = new Float64Array(files.length);
  rank[start] = 1;
  for (let r = 0; r < ROUNDS; r++) {
    const next = new Float64Array(files.length);
    let home = 0;
    for (let i = 0; i < files.length; i++) {
      if (!rank[i]) continue;
      if (!near[i].length) { home += rank[i]; continue; }
      home += rank[i] * (1 - follow);
      const each = (rank[i] * follow) / near[i].length;
      for (const j of near[i]) next[j] += each;
    }
    next[start] += home;
    rank = next;
  }
  return rank;
}

function hopsFrom({ files, near }, start) {
  const hops = new Array(files.length).fill(Infinity);
  hops[start] = 0;
  for (let queue = [start]; queue.length;) {
    const next = [];
    for (const i of queue) for (const j of near[i]) if (hops[j] === Infinity) { hops[j] = hops[i] + 1; next.push(j); }
    queue = next;
  }
  return hops;
}

const folderOf = (f) => f.split('/').slice(0, -1).join('/');

/** Every order for one start: file lists without the start itself. */
function ordersFrom(index, linked, graph, file) {
  const { files, at } = index;
  const start = at.get(file);
  const rank = pageRank(index, start, 0.85);
  const close = pageRank(index, start, 0.5);
  const joined = pageRank(linked, start, 0.5);
  const hops = hopsFrom(index, start);
  const all = files.map((_, i) => i).filter((i) => i !== start);
  const reached = all.filter((i) => rank[i] > 0);
  const by = (list, ...keys) => list.slice().sort((a, b) => { for (const k of keys) if (k[a] !== k[b]) return k[b] - k[a]; return a - b; }).map((i) => files[i]);
  const focused = [...fileFocus(graph, file).nodes].filter(([f]) => f !== file).sort((a, b) => a[1] - b[1]).map(([f]) => f);
  const minusHops = hops.map((h) => -h);
  const sameFolder = files.map((f) => Number(folderOf(f) === folderOf(file)));
  return {
    focus: focused,
    'focus, by rank': by(focused.map((f) => at.get(f)), rank),
    'rank 0.85': by(reached, rank),
    'rank 0.5': by(reached, close),
    'rank 0.5, with links': by(all.filter((i) => joined[i] > 0), joined),
    'hops, either way': by(reached, minusHops),
    'hops, then rank': by(reached, minusHops, rank),
    'same folder, by path': by(all.filter((i) => sameFolder[i])),
    'same folder, then rank': by(all.filter((i) => sameFolder[i] || rank[i] > 0), sameFolder, rank),
  };
}

// --- measuring ---

const mean = (list) => list.reduce((a, n) => a + n, 0) / (list.length || 1);

/** One commit's score for every order, over the files it edited that were there before. */
function replay(graph, edited) {
  const index = indexed(graph);
  const linked = indexed({ ...graph, edges: [...graph.edges, ...graph.links] });
  const scores = {};
  for (const file of edited) {
    const wanted = new Set(edited.filter((f) => f !== file));
    const orders = ordersFrom(index, linked, graph, file);
    for (const [order, list] of Object.entries(orders)) {
      const s = (scores[order] ??= { ...Object.fromEntries(TOPS.map((n) => [n, []])), even: [], listed: [], length: [] });
      for (const n of TOPS) s[n].push(list.slice(0, n).filter((f) => wanted.has(f)).length / Math.min(wanted.size, n));
      s.even.push(list.slice(0, orders.focus.length).filter((f) => wanted.has(f)).length / wanted.size);
      s.listed.push(list.filter((f) => wanted.has(f)).length / wanted.size);
      s.length.push(list.length);
    }
  }
  return Object.fromEntries(Object.entries(scores).map(([o, s]) => [o, Object.fromEntries(Object.entries(s).map(([k, v]) => [k, mean(v)]))]));
}

async function measure(name, commits) {
  const out = { code: [], 'with tests': [] };
  let skipped = 0;
  let newer;
  for await (const cur of walkBack(name, commits)) {
    if (newer && newer.graph !== cur.graph) {
      const edited = cur.graph.files.filter((f) => newer.tree.has(f) && newer.tree.get(f) !== cur.tree.get(f));
      for (const [kind, keep] of [['code', (f) => !TEST.test(f)], ['with tests', () => true]]) {
        const files = edited.filter(keep);
        if (files.length > MOST_FILES && kind === 'code') skipped += 1;
        if (files.length < 2 || files.length > MOST_FILES) continue;
        const graph = { files: cur.graph.files.filter(keep), edges: cur.graph.edges.filter((e) => keep(e.from) && keep(e.to)), links: (cur.graph.links ?? []).filter((e) => keep(e.from) && keep(e.to)) };
        out[kind].push({ sha: newer.sha, files, scores: replay(graph, files) });
      }
    }
    newer = cur;
  }
  return { name, skipped, ...out };
}

// --- command line ---

const known = [...Object.keys(corpus), 'self'];
const { values: args } = parseArgs({ options: { repo: { type: 'string' }, commits: { type: 'string', default: '300' }, details: { type: 'string' }, worker: { type: 'boolean' } } });
const names = args.repo ? [args.repo] : known;
if (names.some((n) => !known.includes(n)) || !(Number(args.commits) > 1)) {
  console.error(`usage: file-rank.mjs [--repo ${known.join('|')}] [--commits N] [--details FILE]`);
  process.exit(2);
}

const pct = (n) => `${(100 * n).toFixed(1)}%`;

if (args.worker) {
  process.stdout.write(JSON.stringify(await measure(names[0], Number(args.commits))));
} else {
  const results = await Promise.all(names.map(async (n) => {
    const { stdout } = await promisify(execFile)(process.execPath, [fileURLToPath(import.meta.url), '--worker', '--repo', n, '--commits', args.commits], { maxBuffer: 1 << 28 });
    return JSON.parse(stdout);
  }));
  for (const kind of ['code', 'with tests']) {
    const commits = results.flatMap((r) => r[kind]);
    if (!commits.length) continue;
    const orders = Object.keys(commits[0].scores);
    console.log(`\n${kind}: ${commits.length} commits`);
    console.table(Object.fromEntries(orders.map((o) => {
      const of = (k) => mean(commits.map((c) => c.scores[o][k]));
      const against = (sign) => commits.filter((c) => Math.sign(c.scores[o][10] - c.scores.focus[10]) === sign).length;
      return [o, { ...Object.fromEntries(TOPS.map((n) => [`top ${n}`, pct(of(n))])), 'as long as focus': pct(of('even')), 'in list': pct(of('listed')), 'list length': of('length').toFixed(0), 'better than focus': against(1), worse: against(-1) }];
    })));
    console.table(Object.fromEntries(results.map((r) => [r.name, { commits: r[kind].length, ...Object.fromEntries(orders.map((o) => [o, pct(mean(r[kind].map((c) => c.scores[o][10])))])) }])));
  }
  console.log(`\nleft out for editing more than ${MOST_FILES} files: ${results.map((r) => `${r.name} ${r.skipped}`).join(', ')}`);
  if (args.details) fs.writeFileSync(args.details, JSON.stringify(results, null, 1));
}
