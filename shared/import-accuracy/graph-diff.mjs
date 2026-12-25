#!/usr/bin/env node
/**
 * What comparing two commits' graphs costs and shows, measured on the pinned repos' history.
 *
 *   npm ci --ignore-scripts   (in plugins/code-map, once)
 *   node shared/import-accuracy/graph-diff.mjs [--repo NAME] [--commits N] [--details FILE]
 *
 * Per repo: the time to build a base graph from git objects with and without the head's facts, how
 * often a first-parent commit changes an edge, and how many differences exist only because a file
 * was renamed. `self` is this repository. Histories are bare clones under
 * ~/.cache/code-map-accuracy-history (GRAPH_DIFF_CACHE overrides); nothing is checked out or run.
 */
import { execFile, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LIB = new URL('../../plugins/code-map/scripts/lib/', import.meta.url);
const CACHE = process.env.GRAPH_DIFF_CACHE ?? path.join(os.homedir(), '.cache', 'code-map-accuracy-history');
const MAX_BYTES = 1024 * 1024;
const RUNS = 3;
const RANGES = [20, 100];
const corpus = JSON.parse(fs.readFileSync(path.join(HERE, 'corpus.json'), 'utf8')).repos;
const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'inherit'] });

// --- reading a commit ---

/** The history of one repo, fetched on first use, and the commit to measure back from. */
function history(name, commits) {
  if (name === 'self') return { dir: path.resolve(HERE, '../..'), tip: 'HEAD' };
  const dir = path.join(CACHE, `${name}.git`);
  const { url, commit } = corpus[name];
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
    git(dir, 'init', '-q', '--bare');
  }
  let have = 0;
  try { have = Number(execFileSync('git', ['-C', dir, 'rev-list', '--first-parent', '--count', commit], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })); } catch { /* nothing fetched yet */ }
  if (have < commits) git(dir, 'fetch', '-q', '--depth', String(commits), url, commit);
  return { dir, tip: commit };
}

/** One long-lived `git cat-file --batch`; answers come back in the order they were asked. */
function openObjects(dir) {
  const p = spawn('git', ['-C', dir, 'cat-file', '--batch'], { stdio: ['pipe', 'pipe', 'inherit'] });
  const waiting = [];
  let chunks = [];
  let size = 0;
  let need = 0;
  p.stdout.on('data', (c) => {
    chunks.push(c);
    size += c.length;
    if (size < need) return;
    let buf = Buffer.concat(chunks);
    need = 0;
    while (waiting.length) {
      const nl = buf.indexOf(10);
      if (nl < 0) break;
      const [, type, len] = buf.toString('utf8', 0, nl).split(' ');
      if (type !== 'blob') throw new Error(`cat-file: ${buf.toString('utf8', 0, nl)}`);
      const end = nl + 1 + Number(len);
      if (buf.length < end + 1) { need = end + 1; break; }
      waiting.shift()(buf.subarray(nl + 1, end));
      buf = buf.subarray(end + 1);
    }
    chunks = [buf];
    size = buf.length;
  });
  return {
    read: (oids) => Promise.all(oids.map((oid) => new Promise((done) => { waiting.push(done); p.stdin.write(`${oid}\n`); }))),
    close: () => p.stdin.end(),
  };
}

/** Regular files of a commit: path → blob id. Symlinks and submodules hold no source of their own. */
function treeOf(dir, commit) {
  const out = new Map();
  for (const line of git(dir, 'ls-tree', '-r', '-z', commit).split('\0')) {
    const m = /^100\d+ blob ([0-9a-f]+)\t(.+)$/s.exec(line);
    if (m) out.set(m[2], m[1]);
  }
  return out;
}

const renamesOf = (dir, a, b) => {
  const f = git(dir, 'diff-tree', '-r', '-M', '-z', '--name-status', a, b).split('\0');
  const renames = new Map();
  let files = 0;
  for (let i = 0; i < f.length - 1; files++) {
    if (f[i][0] === 'R') { renames.set(f[i + 1], f[i + 2]); i += 3; } else i += 2;
  }
  return { renames, files };
};

// --- comparing ---

const boxOf = (f) => f.split('/').slice(0, -1).slice(0, 2).join('/') || '.';
const keysOf = (graph, name = (f) => f) => new Set(graph.edges.map((e) => `${name(e.from)}\0${name(e.to)}`));
const boxKeysOf = (graph, name = (f) => f) => new Set(graph.edges.map((e) => [boxOf(name(e.from)), boxOf(name(e.to))]).filter(([a, b]) => a !== b).map((p) => p.join('\0')));
const diff = (a, b) => ({ gone: [...a].filter((k) => !b.has(k)), born: [...b].filter((k) => !a.has(k)) });
/**
 * Box differences: arrows only one of the two drawn maps has, and only where an import really came
 * or went behind them. Renaming the base's files first instead would invent arrows neither map has,
 * since a file moved to another box takes its old imports along.
 */
const boxDiff = (a, b, renames) => {
  const now = (f) => renames.get(f) ?? f;
  const behind = (graph, other, name, otherName) => {
    const known = keysOf(other, otherName);
    return boxKeysOf({ edges: graph.edges.filter((e) => !known.has(`${name(e.from)}\0${name(e.to)}`)) });
  };
  const gone = behind(a, b, now, undefined);
  const born = behind(b, a, (f) => f, now);
  const raw = diff(boxKeysOf(a), boxKeysOf(b));
  return { gone: raw.gone.filter((k) => gone.has(k)), born: raw.born.filter((k) => born.has(k)) };
};
const count = (d) => d.gone.length + d.born.length;
const shown = (d) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v.map((e) => e.replace('\0', ' -> '))]));
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const pct = (n, of) => (of ? Math.round((n / of) * 1000) / 10 : 0);

// --- measuring ---

async function measure(name, commits, part) {
  const [{ extractFacts }, { openGrammars }, { extractInParallel }, { buildGraph, isManifest, langOf, makeContext }] = await Promise.all(
    ['facts', 'grammars', 'fact-pool', 'graph'].map((m) => import(new URL(`${m}.mjs`, LIB).href)));
  const grammars = await openGrammars();
  if (!grammars) throw new Error('code-map parser packages are missing: run npm ci --ignore-scripts in plugins/code-map');
  const { dir, tip } = history(name, commits);
  const objects = openObjects(dir);

  /** The graph of a tree. `facts` (path + blob id → fact) is what a cache would hold; it is added to. */
  async function graphOf(tree, facts, parse) {
    const start = performance.now();
    const keyed = [...tree].filter(([f]) => langOf(f)).map(([f, oid]) => ({ path: f, key: `${f}\0${oid}`, oid }));
    const missing = keyed.filter((k) => !facts.has(k.key));
    const texts = await objects.read(missing.map((k) => k.oid));
    const sources = missing.map((k, i) => ({ ...k, bytes: texts[i] })).filter((s) => s.bytes.length <= MAX_BYTES);
    const readAt = performance.now();
    const read = await parse(sources.map((s) => ({ path: s.path, text: s.bytes.toString('utf8') })));
    const parsedAt = performance.now();
    const byPath = new Map(read.facts.map((f) => [f.path, f]));
    for (const k of missing) facts.set(k.key, byPath.get(k.path) ?? null);
    const files = [...tree.keys()];
    const manifests = files.filter(isManifest);
    const manifestTexts = await objects.read(manifests.map((f) => tree.get(f)));
    const ctx = makeContext(files, Object.fromEntries(manifests.map((f, i) => [f, manifestTexts[i].toString('utf8')])));
    const graph = buildGraph({ facts: keyed.map((k) => facts.get(k.key)).filter(Boolean), extractors: {} }, ctx);
    const end = performance.now();
    return { graph, parsed: sources.length, ms: { parse: parsedAt - readAt, rest: end - parsedAt + readAt - start } };
  }
  const inline = (s) => extractFacts(s, { grammars, forGraph: true });
  const pooled = (s) => extractInParallel(s, { forGraph: true });

  const shas = git(dir, 'rev-list', '--first-parent', `--max-count=${commits}`, tip).trim().split('\n');
  const facts = new Map();
  const headTree = treeOf(dir, shas[0]);
  const { graph: head } = await graphOf(headTree, facts, pooled);
  const headFacts = new Map(facts);

  if (part === 'times') {
    // the graph read from git objects must be the one a checkout gives
    let sameAsCheckout = null;
    const checkout = path.join(os.homedir(), '.cache', 'code-map-accuracy', name);
    if (fs.existsSync(checkout)) {
      const files = git(checkout, 'ls-files', '-z').split('\0').filter((f) => f && fs.lstatSync(path.join(checkout, f)).isFile());
      const text = (f) => fs.readFileSync(path.join(checkout, f), 'utf8');
      const read = await pooled(files.filter((f) => langOf(f) && fs.statSync(path.join(checkout, f)).size <= MAX_BYTES).map((f) => ({ path: f, text: text(f) })));
      const g = buildGraph(read, makeContext(files, Object.fromEntries(files.filter(isManifest).map((f) => [f, text(f)]))));
      sameAsCheckout = count(diff(keysOf(g), keysOf(head))) === 0;
    }

    const ranges = {};
    for (const n of RANGES.filter((r) => r < shas.length)) {
      const time = async (cached, parse) => {
        const runs = [];
        for (let i = 0; i < RUNS; i++) {
          const t = performance.now();
          const r = await graphOf(treeOf(dir, shas[n]), new Map(cached), parse);
          runs.push({ ...r, total: performance.now() - t });
        }
        const mid = (f) => Math.round(median(runs.map(f)));
        return { graph: runs[0].graph, parsed: runs[0].parsed, ms: mid((r) => r.total), parseMs: mid((r) => r.ms.parse) };
      };
      const cold = await time([], pooled);
      const warm = await time(headFacts, pooled);
      const { renames, files } = renamesOf(dir, shas[n], shas[0]);
      const raw = diff(keysOf(cold.graph), keysOf(head));
      const real = diff(keysOf(cold.graph, (f) => renames.get(f) ?? f), keysOf(head));
      ranges[n] = {
        coldMs: cold.ms, coldParsed: cold.parsed, warmMs: warm.ms, warmParseMs: warm.parseMs, warmParsed: warm.parsed,
        files, renames: renames.size, edges: head.edges.length, raw: count(raw), real: count(real),
        boxEdges: boxKeysOf(head).size, boxDiff: count(boxDiff(cold.graph, head, renames)),
      };
    }

    objects.close();
    return { name, sameAsCheckout, ranges };
  }

  // every first-parent step, newest first; the older side of one step is the newer side of the next
  const steps = [];
  let newer = { graph: head, tree: headTree };
  for (let i = 0; i + 1 < shas.length; i++) {
    const tree = treeOf(dir, shas[i + 1]);
    const { renames, files } = renamesOf(dir, shas[i + 1], shas[i]);
    const touched = [...new Set([...tree.keys(), ...newer.tree.keys()])].some((f) => tree.get(f) !== newer.tree.get(f) && (langOf(f) || isManifest(f) || !tree.has(f) || !newer.tree.has(f)));
    const graph = touched ? (await graphOf(tree, facts, inline)).graph : newer.graph;
    if (touched) {
      const raw = diff(keysOf(graph), keysOf(newer.graph));
      const real = diff(keysOf(graph, (f) => renames.get(f) ?? f), keysOf(newer.graph));
      const boxRaw = diff(boxKeysOf(graph), boxKeysOf(newer.graph));
      const boxMapped = diff(boxKeysOf(graph, (f) => renames.get(f) ?? f), boxKeysOf(newer.graph));
      const box = boxDiff(graph, newer.graph, renames);
      steps.push({ sha: shas[i], files, renames: renames.size, edges: graph.edges.length, raw: count(raw), real: count(real), boxRaw: count(boxRaw), boxMapped: count(boxMapped), box: count(box), diff: shown(real), boxes: shown(box) });
    }
    newer = { graph, tree };
  }
  objects.close();
  return { name, commits: shas.length - 1, steps };
}

// --- command line ---

const { values: args } = parseArgs({ options: { repo: { type: 'string' }, commits: { type: 'string', default: '300' }, details: { type: 'string' }, worker: { type: 'string' } } });
const names = args.repo ? [args.repo] : [...Object.keys(corpus), 'self'];
if (names.some((n) => n !== 'self' && !Object.hasOwn(corpus, n)) || !(Number(args.commits) > 1)) {
  console.error(`usage: graph-diff.mjs [--repo ${[...Object.keys(corpus), 'self'].join('|')}] [--commits N] [--details FILE]`);
  process.exit(2);
}

if (args.worker) {
  process.stdout.write(JSON.stringify(await measure(names[0], Number(args.commits) + 1, args.worker)));
} else {
  const part = async (n, which) => {
    const { stdout } = await promisify(execFile)(process.execPath, [fileURLToPath(import.meta.url), '--worker', which, '--repo', n, '--commits', args.commits], { maxBuffer: 1 << 28 });
    return JSON.parse(stdout);
  };
  const results = [];
  // the timed part runs one repo at a time: parallel runs would slow the very times being measured
  for (const n of names) results.push(await part(n, 'times'));
  const steps = await Promise.all(names.map((n) => part(n, 'steps')));
  results.forEach((r, i) => Object.assign(r, steps[i]));
  console.table(Object.fromEntries(results.flatMap((r) => Object.entries(r.ranges).map(([n, v]) => [`${r.name} ~${n}`, v]))));
  console.table(Object.fromEntries(results.map(({ name, commits, sameAsCheckout, steps }) => {
    const sum = (k, list = steps) => list.reduce((a, s) => a + s[k], 0);
    const renaming = steps.filter((s) => s.renames);
    const changing = steps.filter((s) => s.real);
    return [name, {
      sameAsCheckout, commits,
      'edge%': pct(changing.length, commits), 'box%': pct(steps.filter((s) => s.box).length, commits),
      medianDiff: changing.length ? median(changing.map((s) => s.real)) : 0, maxDiff: Math.max(0, ...steps.map((s) => s.real)),
      renameCommits: renaming.length, renames: sum('renames', renaming),
      raw: sum('raw'), real: sum('real'), false: sum('raw') - sum('real'), boxRaw: sum('boxRaw'), boxMapped: sum('boxMapped'), box: sum('box'),
    }];
  })));
  if (args.details) fs.writeFileSync(args.details, JSON.stringify(results, null, 1));
}
