/**
 * The pinned repos' past, read from git objects: which files a commit holds, what it renamed and the
 * graph code-map makes of it. Histories are bare clones under ~/.cache/code-map-accuracy-history
 * (GRAPH_DIFF_CACHE overrides); nothing is checked out or run. `self` is this repository.
 */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LIB = new URL('../../plugins/code-map/scripts/lib/', import.meta.url);
const CACHE = process.env.GRAPH_DIFF_CACHE ?? path.join(os.homedir(), '.cache', 'code-map-accuracy-history');
export const MAX_BYTES = 1024 * 1024;
export const corpus = JSON.parse(fs.readFileSync(path.join(HERE, 'corpus.json'), 'utf8')).repos;
export const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'inherit'] });

// --- reading a commit ---

/** The history of one repo, fetched on first use, and the commit to measure back from. */
export function history(name, commits) {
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
export function treeOf(dir, commit) {
  const out = new Map();
  for (const line of git(dir, 'ls-tree', '-r', '-z', commit).split('\0')) {
    const m = /^100\d+ blob ([0-9a-f]+)\t(.+)$/s.exec(line);
    if (m) out.set(m[2], m[1]);
  }
  return out;
}

export const renamesOf = (dir, a, b) => {
  const f = git(dir, 'diff-tree', '-r', '-M', '-z', '--name-status', a, b).split('\0');
  const renames = new Map();
  let files = 0;
  for (let i = 0; i < f.length - 1; files++) {
    if (f[i][0] === 'R') { renames.set(f[i + 1], f[i + 2]); i += 3; } else i += 2;
  }
  return { renames, files };
};

// --- a commit's graph ---

/**
 * code-map's extraction over git objects.
 * @param {string} dir from history()
 */
export async function openGraphs(dir) {
  const [{ extractFacts }, { openGrammars }, { extractInParallel }, { buildGraph, isManifest, langOf, makeContext }] = await Promise.all(
    ['facts', 'grammars', 'fact-pool', 'graph'].map((m) => import(new URL(`${m}.mjs`, LIB).href)));
  const grammars = await openGrammars();
  if (!grammars) throw new Error('code-map parser packages are missing: run npm ci --ignore-scripts in plugins/code-map');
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
  /** Whether two trees differ in anything the graph is made from. */
  const touched = (a, b) => [...new Set([...a.keys(), ...b.keys()])].some((f) => a.get(f) !== b.get(f) && (langOf(f) || isManifest(f) || !a.has(f) || !b.has(f)));
  return { graphOf, inline, pooled, touched, buildGraph, isManifest, langOf, makeContext, close: objects.close };
}

/**
 * First-parent commits, newest first, each with its tree and graph.
 * @param {string} name a corpus repo or `self`
 * @param {number} commits how many steps back
 * @returns {AsyncGenerator<{sha: string, tree: Map<string, string>, graph: object, dir: string}>}
 */
export async function* walkBack(name, commits) {
  const { dir, tip } = history(name, commits + 1);
  const graphs = await openGraphs(dir);
  const facts = new Map();
  let newer;
  for (const sha of git(dir, 'rev-list', '--first-parent', `--max-count=${commits + 1}`, tip).trim().split('\n')) {
    const tree = treeOf(dir, sha);
    const graph = newer && !graphs.touched(tree, newer.tree) ? newer.graph : (await graphs.graphOf(tree, facts, newer ? graphs.inline : graphs.pooled)).graph;
    newer = { sha, tree, graph, dir };
    yield newer;
  }
  graphs.close();
}
