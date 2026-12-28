#!/usr/bin/env node
/**
 * What code-map sees of the actions and query keys of a repo, against what TypeScript's symbols say.
 * The repos are those of state-corpus.json; clones go to ~/.cache/code-map-accuracy
 * (IMPORT_ACCURACY_CACHE overrides) and are only read.
 *
 *   npm ci --ignore-scripts   (in this folder and in plugins/code-map, once)
 *   node shared/import-accuracy/state-measure.mjs [--repo NAME] [--details FILE] [--sample N] [--no-fetch]
 *
 * `--details` writes every site, pair and wrong link; `--sample N` prints N wanted pairs spread evenly
 * over each repo, to be read by hand. Exit codes: 0 done · 2 usage or setup error.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { scoreState } from './state-score.mjs';

const LIB = new URL('../../plugins/code-map/scripts/lib/', import.meta.url);
const CACHE = process.env.IMPORT_ACCURACY_CACHE ?? path.join(os.homedir(), '.cache', 'code-map-accuracy');
const setupError = (message) => { console.error(message); process.exit(2); };
const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'inherit'] });
const isTest = (f) => /[._-](spec|test|stories)\.[cm]?tsx?$|(^|\/)(tests?|testing|__tests__|__mocks__|e2e)\/|(^|\/)testing\.ts$/.test(f);

const { stateProgram, stateSites } = await import('./state-oracle.mjs').catch((e) => {
  if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e;
  return setupError('typescript is missing: run (cd shared/import-accuracy && npm ci --ignore-scripts)');
});

function checkout(name, { url, commit }, fetch) {
  const dir = path.join(CACHE, name);
  let head = null;
  if (fs.existsSync(path.join(dir, '.git'))) {
    try { head = execFileSync('git', ['-C', dir, 'rev-parse', '--verify', '-q', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { /* nothing fetched yet */ }
  }
  if (head !== commit) {
    if (!fetch) setupError(`the clone of ${name} at ${commit.slice(0, 12)} is not in ${CACHE}: run node shared/import-accuracy/state-measure.mjs`);
    fs.mkdirSync(dir, { recursive: true });
    git(dir, 'init', '-q');
    git(dir, 'fetch', '-q', '--depth', '1', url, commit);
    git(dir, 'checkout', '-q', '--detach', commit);
  }
  return fs.realpathSync(dir);
}

async function measure(root, { grammars, extractFacts, buildGraph, isManifest, makeContext }) {
  const files = git(root, 'ls-files', '-z').split('\0').filter((f) => f && fs.lstatSync(path.join(root, f)).isFile());
  const text = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  const sources = files.filter((f) => /\.[cm]?tsx?$/.test(f));
  const sites = stateSites(stateProgram(root, files, sources));
  const facts = await extractFacts(sources.map((f) => ({ path: f, text: text(f) })), { grammars, forGraph: true });
  const { links = [], unresolved = [] } = buildGraph(facts, makeContext(files, Object.fromEntries(files.filter(isManifest).map((f) => [f, text(f)]))));
  return { sites, ...scoreState(sites, links, unresolved, isTest) };
}

let args;
try {
  args = parseArgs({ options: { repo: { type: 'string' }, details: { type: 'string' }, sample: { type: 'string' }, 'no-fetch': { type: 'boolean' } } }).values;
} catch (e) { setupError(e.message); }
const { repos } = JSON.parse(fs.readFileSync(new URL('state-corpus.json', import.meta.url), 'utf8'));
if (args.repo && !Object.hasOwn(repos, args.repo)) setupError(`unknown repo ${args.repo}; one of ${Object.keys(repos).join(', ')}`);
if (args.sample && !(Number(args.sample) > 0)) setupError('--sample takes a number above 0');
const [{ extractFacts }, { openGrammars }, graph] = await Promise.all(['facts', 'grammars', 'graph'].map((m) => import(new URL(`${m}.mjs`, LIB).href)));
const grammars = await openGrammars();
if (!grammars) setupError('the parser of code-map is missing: run (cd plugins/code-map && npm ci --ignore-scripts)');

const all = {};
for (const n of args.repo ? [args.repo] : Object.keys(repos)) all[n] = await measure(checkout(n, repos[n], !args['no-fetch']), { grammars, extractFacts, ...graph });
if (args.details) fs.writeFileSync(args.details, JSON.stringify(all, null, 1));
const tally = (xs) => Object.fromEntries([...Map.groupBy(xs, (x) => x.how)].map(([k, l]) => [k, l.length]));
console.log('writes joined to the files reading the same declaration');
console.table(Object.fromEntries(Object.entries(all).map(([n, r]) => [n, r.summary])));
for (const [n, r] of Object.entries(all)) {
  console.log(`${n}: missed, by what code-map said`); console.table(tally(r.missed));
  console.log(`${n}: wrong links`); console.table(tally(r.wrong));
  console.log(`${n}: sites left out of the score, by reason`); console.table(r.left);
  const step = args.sample && Math.max(1, r.wanted.length / Number(args.sample));
  if (step) for (let i = 0; Math.floor(i) < r.wanted.length; i += step) { const p = r.wanted[Math.floor(i)]; console.log(`${p.from}:${p.line} → ${p.to}:${p.lines.join(',')}  ${p.key}`); }
}
