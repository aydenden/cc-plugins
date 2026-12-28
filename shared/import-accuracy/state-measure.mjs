#!/usr/bin/env node
/**
 * What code-map sees of the actions and query keys of a repo, against what TypeScript's symbols say.
 * The repos and the totals expected are those of state-corpus.json; clones go to ~/.cache/code-map-accuracy
 * (IMPORT_ACCURACY_CACHE overrides) and are only read.
 *
 *   npm ci --ignore-scripts   (in this folder and in plugins/code-map, once)
 *   node shared/import-accuracy/state-measure.mjs [--repo NAME] [--details FILE] [--sample N] [--no-fetch]
 *
 * `--details` writes every site, pair and wrong link; `--sample N` prints N wanted pairs spread evenly
 * over each repo, to be read by hand. Exit codes: 0 the totals are as expected ·
 * 1 they are not · 2 usage or setup error.
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { checkoutOrExit, filesOf } from './clones.mjs';
import { codeMapCode, codeOf, keep, oracleCode } from './kept.mjs';
import { keptFacts } from './kept-facts.mjs';
import { against } from './route-score.mjs';
import { scoreState } from './state-score.mjs';

const LIB = new URL('../../plugins/code-map/scripts/lib/', import.meta.url);
const setupError = (message) => { console.error(message); process.exit(2); };
const isTest = (f) => /[._-](spec|test|stories)\.[cm]?tsx?$|(^|\/)(tests?|testing|__tests__|__mocks__|e2e)\/|(^|\/)testing\.ts$/.test(f);

const { stateProgram, stateSites } = await import('./state-oracle.mjs').catch((e) => {
  if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e;
  return setupError('typescript is missing: run (cd shared/import-accuracy && npm ci --ignore-scripts)');
});

const measure = (name, { commit }, root, codeMap) => keep(`state-${name}`, { commit, codeMap: codeMapCode(), tool: codeOf(new URL(import.meta.url)), oracle: oracleCode('state-oracle.mjs') }, () => score(name, commit, root, codeMap));

async function score(name, commit, root, { grammars, extractFacts, buildGraph, isManifest, makeContext }) {
  const files = filesOf(root);
  const text = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  const sources = files.filter((f) => /\.[cm]?tsx?$/.test(f));
  const sites = await keep(`state-truth-${name}`, { commit, sources, oracle: oracleCode('state-oracle.mjs') }, () => stateSites(stateProgram(root, files, sources)));
  const facts = await keptFacts(name, sources.map((f) => ({ path: f, text: text(f) })), { grammars, extractFacts });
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
for (const n of args.repo ? [args.repo] : Object.keys(repos)) all[n] = await measure(n, repos[n], checkoutOrExit(n, repos[n], { fetch: !args['no-fetch'], tool: 'state-measure.mjs' }), { grammars, extractFacts, ...graph });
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
const moved = Object.entries(all).flatMap(([n, r]) => against(n, r.summary, repos[n].expect));
for (const m of moved) console.error(m);
if (moved.length) {
  console.error('fix the extraction, or write the new totals in state-corpus.json with the reason in the commit');
  process.exitCode = 1;
}
