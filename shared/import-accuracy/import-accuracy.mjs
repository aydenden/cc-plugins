#!/usr/bin/env node
/**
 * Import-graph accuracy of code-map against TypeScript's own resolver, on pinned public repos.
 *
 *   npm ci --ignore-scripts   (in this folder and in plugins/code-map, once)
 *   node shared/import-accuracy/import-accuracy.mjs [--repo NAME] [--update] [--details FILE] [--no-fetch]
 *
 * --update writes baseline.json, where each new disagreement then needs a reason; --details writes every
 * disagreement as JSON; --no-fetch fails on a missing clone instead of fetching it. Clones go to
 * ~/.cache/code-map-accuracy (IMPORT_ACCURACY_CACHE overrides) and are only read, never installed or run.
 * Exit codes: 0 same as the baseline · 1 different from the baseline · 2 usage or setup error.
 */
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';

import { baselineFor, differences, recordOf, scoreRepo, summaryOf, withReasons } from './score.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LIB = new URL('../../plugins/code-map/scripts/lib/', import.meta.url);
const CACHE = process.env.IMPORT_ACCURACY_CACHE ?? path.join(os.homedir(), '.cache', 'code-map-accuracy');
const JS = /\.([cm]?[jt]sx?|vue|svelte)$/;
const MAX_BYTES = 1024 * 1024;
const json = (name) => JSON.parse(fs.readFileSync(path.join(HERE, name), 'utf8'));
const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'inherit'] });

/** Something the person running this has to install or fetch first. */
class SetupError extends Error {}

/** The pinned checkout of one corpus repo, fetched on first use unless the network is off limits. */
function checkout(name, { url, commit }, fetch) {
  const dir = path.join(CACHE, name);
  const missing = () => new SetupError(`the clone of ${name} at ${commit.slice(0, 12)} is not in ${CACHE}: run node shared/import-accuracy/import-accuracy.mjs`);
  if (!fetch && !fs.existsSync(path.join(dir, '.git'))) throw missing();
  if (!fs.existsSync(path.join(dir, '.git'))) {
    fs.mkdirSync(dir, { recursive: true });
    git(dir, 'init', '-q');
  }
  let head = null;
  try { head = execFileSync('git', ['-C', dir, 'rev-parse', '--verify', '-q', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { /* nothing fetched yet */ }
  if (head !== commit) {
    if (!fetch) throw missing();
    git(dir, 'fetch', '-q', '--depth', '1', url, commit);
    git(dir, 'checkout', '-q', '--detach', commit);
  }
  return fs.realpathSync(dir);
}

async function measure(name, entry, fetch) {
  try { createRequire(import.meta.url).resolve('typescript'); } catch {
    throw new SetupError('typescript is missing: run (cd shared/import-accuracy && npm ci --ignore-scripts)');
  }
  const [{ truthOf }, { extractFacts }, { openGrammars }, { buildGraph, isManifest, makeContext, resolve }] = await Promise.all([
    import('./oracle.mjs'), ...['facts', 'grammars', 'graph'].map((m) => import(new URL(`${m}.mjs`, LIB).href)),
  ]);
  const grammars = await openGrammars();
  // without the parser code-map falls back to regexes, and the numbers would describe those
  if (!grammars) throw new SetupError('the parser of code-map is missing: run (cd plugins/code-map && npm ci --ignore-scripts)');
  const root = checkout(name, entry, fetch);
  const files = git(root, 'ls-files', '-z').split('\0').filter((f) => f && fs.lstatSync(path.join(root, f)).isFile());
  const text = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  const sources = files.filter((f) => JS.test(f) && fs.statSync(path.join(root, f)).size <= MAX_BYTES);

  const read = await extractFacts(sources.map((f) => ({ path: f, text: text(f) })), { grammars, forGraph: true });
  const ctx = makeContext(files, Object.fromEntries(files.filter(isManifest).map((f) => [f, text(f)])));
  const edges = buildGraph(read, ctx).edges.filter((e) => e.kind === 'import' && JS.test(e.to));
  const mine = Object.fromEntries(read.facts.map((f) => [f.path, {
    imports: f.imports,
    resolved: Object.fromEntries(f.imports.map((s) => [s, resolve(f.lang, f.path, s, ctx)?.files ?? []])),
  }]));
  const truth = truthOf(root, files, sources);
  // both sides are held to JS/TS and component files: a stylesheet or JSON import is no edge here
  for (const { specs } of Object.values(truth)) {
    for (const [s, a] of Object.entries(specs)) if (a.target && !JS.test(a.target)) specs[s] = { external: true };
  }
  return scoreRepo(truth, mine, edges);
}

const OPTIONS = {
  repo: { type: 'string' }, update: { type: 'boolean' }, details: { type: 'string' }, worker: { type: 'boolean' },
  'no-fetch': { type: 'boolean' },
};

/** The command line, or exit 2: an uncaught parse error would exit 1, which means "different". */
function readArgs() {
  try {
    return parseArgs({ options: OPTIONS }).values;
  } catch (e) {
    console.error(e.message);
    return process.exit(2);
  }
}

const args = readArgs();
const corpus = json('corpus.json');
const names = args.repo ? [args.repo] : Object.keys(corpus.repos);
if (names.some((n) => !Object.hasOwn(corpus.repos, n))) {
  console.error(`unknown repo ${args.repo}; one of ${Object.keys(corpus.repos).join(', ')}`);
  process.exit(2);
}

if (args.worker) {
  try {
    process.stdout.write(JSON.stringify(await measure(names[0], corpus.repos[names[0]], !args['no-fetch'])));
  } catch (e) {
    console.error(e instanceof SetupError ? e.message : e);
    process.exitCode = 2;
  }
} else {
  // one process per repo: parsing is single-threaded, and the repos share nothing
  const run = promisify(execFile);
  const scores = Object.fromEntries(await Promise.all(names.map(async (n) => {
    const { stdout } = await run(process.execPath, [fileURLToPath(import.meta.url), '--worker', '--repo', n, ...(args['no-fetch'] ? ['--no-fetch'] : [])], { maxBuffer: 1 << 28 });
    return [n, JSON.parse(stdout)];
  }))
    .catch((e) => { console.error(e.stderr || e.message); process.exit(2); }));
  const now = Object.fromEntries(names.map((n) => [n, recordOf(scores[n])]));
  console.table(Object.fromEntries(names.map((n) => [n, summaryOf(scores[n])])));
  const reasons = {};
  for (const n of names) {
    for (const [side, list] of [['missed', scores[n].missed], ['wrong', scores[n].wrong]]) {
      for (const { why } of list) ((reasons[`${side}: ${why}`] ??= {})[n] ??= 0, reasons[`${side}: ${why}`][n]++);
    }
  }
  if (Object.keys(reasons).length) console.table(reasons);
  if (args.details) fs.writeFileSync(args.details, JSON.stringify(scores, null, 1));
  const file = path.join(HERE, 'baseline.json');
  const base = fs.existsSync(file) ? json('baseline.json') : {};
  if (args.update) {
    const fresh = Object.fromEntries(names.map((n) => [n, withReasons(now[n], base[n])]));
    fs.writeFileSync(file, `${JSON.stringify(args.repo ? { ...base, ...fresh } : fresh, null, 2)}\n`);
  } else {
    const found = differences(now, baselineFor(base, args.repo));
    for (const d of found) console.error(d);
    if (found.length) {
      console.error('fix the extraction, or accept the change with --update and write its reason in baseline.json');
      process.exit(1);
    }
  }
}
