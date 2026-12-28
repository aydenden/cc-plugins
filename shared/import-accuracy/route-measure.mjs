#!/usr/bin/env node
/**
 * How many requests of a repo's committed OpenAPI document reach a route code-map found, and how many
 * calls of its web client reach a request. The repos and the totals expected are in route-corpus.json.
 * Clones go to ~/.cache/code-map-accuracy (IMPORT_ACCURACY_CACHE overrides) and are only read.
 *
 *   node shared/import-accuracy/route-measure.mjs [--target NAME] [--details FILE] [--no-fetch]
 *
 * Exit codes: 0 the totals are as expected · 1 they are not · 2 usage or setup error.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { against, FAKE_CALLS, FAKE_ROUTES, fakeCalls, fakeRoutes, requestsOf, scoreCalls, scoreRoutes } from './route-score.mjs';

const LIB = new URL('../../plugins/code-map/scripts/lib/', import.meta.url);
const CACHE = process.env.IMPORT_ACCURACY_CACHE ?? path.join(os.homedir(), '.cache', 'code-map-accuracy');
// generated and vendored files, which take longer to parse than everything around them
const MAX_CHARS = 400_000;
const isTest = (f) => /(^|\/)[^/]*tests?[^/]*\/|\.(spec|test|e2e)\.[cm]?[jt]sx?$/i.test(f);

const setupError = (message) => { console.error(message); process.exit(2); };
const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'inherit'] });

/** The repo at its pinned commit, fetched when it is not there. */
function checkout(name, { url, commit }, fetch) {
  const dir = path.join(CACHE, name);
  const cloned = fs.existsSync(path.join(dir, '.git'));
  let head = null;
  if (cloned) try { head = execFileSync('git', ['-C', dir, 'rev-parse', '--verify', '-q', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { /* nothing fetched yet */ }
  if (head === commit) return dir;
  if (!fetch) setupError(`the clone of ${name} at ${commit.slice(0, 12)} is not in ${CACHE}: run node shared/import-accuracy/route-measure.mjs`);
  if (!cloned) { fs.mkdirSync(dir, { recursive: true }); git(dir, 'init', '-q'); }
  git(dir, 'fetch', '-q', '--depth', '1', url, commit);
  git(dir, 'checkout', '-q', '--detach', commit);
  return dir;
}

async function measure({ side, doc, files: pattern }, root, { grammars, extractFacts, buildGraph, isManifest, makeContext }) {
  const text = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  const wanted = new RegExp(pattern);
  const files = git(root, 'ls-files', '-z').split('\0').filter((f) => f && fs.lstatSync(path.join(root, f)).isFile());
  const sources = files.filter((f) => wanted.test(f) && !isTest(f)).map((f) => ({ path: f, text: text(f) })).filter((s) => s.text.length <= MAX_CHARS);
  const requests = requestsOf(JSON.parse(text(doc).replace(/^\uFEFF/, '')));
  const fake = side === 'routes' ? { path: FAKE_CALLS, text: fakeCalls(requests) } : { path: FAKE_ROUTES, text: fakeRoutes(requests) };

  const read = await extractFacts([...sources, fake], { grammars, forGraph: true });
  const ctx = makeContext([...files, fake.path], Object.fromEntries(files.filter(isManifest).map((f) => [f, text(f)])));
  const { links, unresolved } = buildGraph(read, ctx);
  const spots = (role) => read.facts.filter((f) => f.path !== fake.path)
    .flatMap((f) => (f.points ?? []).filter((p) => p.kind === 'http' && p.role === role).map((p) => ({ file: f.path, line: p.line })));
  return side === 'routes'
    ? scoreRoutes({ requests, routes: spots('serve'), links, unresolved })
    : scoreCalls({ requests, calls: spots('call'), links, unresolved });
}

let args;
try {
  args = parseArgs({ options: { target: { type: 'string' }, details: { type: 'string' }, 'no-fetch': { type: 'boolean' } } }).values;
} catch (e) { setupError(e.message); }
const { repos, targets } = JSON.parse(fs.readFileSync(new URL('route-corpus.json', import.meta.url), 'utf8'));
if (args.target && !Object.hasOwn(targets, args.target)) setupError(`unknown target ${args.target}; one of ${Object.keys(targets).join(', ')}`);
const [{ extractFacts }, { openGrammars }, graph] = await Promise.all(['facts', 'grammars', 'graph'].map((m) => import(new URL(`${m}.mjs`, LIB).href)));
const grammars = await openGrammars();
if (!grammars) setupError('the parser of code-map is missing: run (cd plugins/code-map && npm ci --ignore-scripts)');

const all = {};
for (const name of args.target ? [args.target] : Object.keys(targets)) {
  const target = targets[name];
  all[name] = await measure(target, checkout(target.repo, repos[target.repo], !args['no-fetch']), { grammars, extractFacts, ...graph });
}
if (args.details) fs.writeFileSync(args.details, JSON.stringify(all, null, 1));
for (const [title, side] of [['requests of the document that reach a route', 'routes'], ['calls that reach a request of the document', 'calls']]) {
  const of = Object.entries(all).filter(([n]) => targets[n].side === side);
  if (!of.length) continue;
  console.log(title);
  console.table(Object.fromEntries(of.map(([n, r]) => [n, r.summary])));
  for (const [n, r] of of) if (Object.keys(r.blocked).length) console.log(`${n}: blocked by ${Object.entries(r.blocked).map(([why, c]) => `${why} ${c}`).join(', ')}`);
}
const moved = Object.entries(all).flatMap(([n, r]) => against(n, r.summary, targets[n].expect));
for (const m of moved) console.error(m);
if (moved.length) {
  console.error('fix the extraction, or write the new totals in route-corpus.json with the reason in the commit');
  process.exitCode = 1;
}
