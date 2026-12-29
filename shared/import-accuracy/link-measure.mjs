#!/usr/bin/env node
/**
 * The totals of code-map's integration links on pinned public repos, held to link-baseline.json: links by
 * kind, points left open by reason, and the size of the cached facts. `extract` runs as a user runs it, on
 * a cache holding the facts an earlier measurement read with the same code (kept-facts.mjs). The repos are
 * those of link-corpus.json, in three groups: `guard` is held by a test, `hand` is measured when a change
 * calls for it, and the code of `held` is not opened while rules are written, so its totals show whether a
 * rule fits only the repos it was written from.
 *
 *   node shared/import-accuracy/link-measure.mjs [--repo NAME | --group guard|hand|held] [--update]
 *        [--details FILE] [--no-fetch]
 *
 * --details writes every link and open point. The time shown is that of one `extract` beside others, when it
 * last ran (kept.mjs), and of the files it still had to parse; it is held to nothing.
 * Exit codes: 0 same as the baseline · 1 different · 2 usage or setup error.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';

import { checkout, SetupError } from './clones.mjs';
import { codeMapCode, codeOf, keep } from './kept.mjs';
import { withKeptFacts } from './kept-facts.mjs';
import { accepted, changesOf, crossingsOf, totalsOf } from './link-score.mjs';

const CLI = fileURLToPath(new URL('../../plugins/code-map/scripts/code-map.mjs', import.meta.url));
const BASELINE = new URL('link-baseline.json', import.meta.url);
const GROUPS = ['guard', 'hand', 'held'];
// an extract starts threads of its own
const AT_ONCE = Math.max(1, Math.floor(os.availableParallelism() / 4));
const isTest = (f) => /[._-](spec|test|stories|cy)\.[cm]?[jt]sx?$|(^|\/)(tests?|testing|__tests__|__mocks__|e2e|cypress)\/|(^|\/)[^/]*\.?Tests?\/|Tests?\.cs$/.test(f);
const json = (url) => JSON.parse(fs.readFileSync(url, 'utf8'));
const run = promisify(execFile);

/** One repo's totals and links, kept while neither code-map nor this tool changes. */
function measure(name, repo, fetch) {
  const root = checkout(name, repo, { fetch, tool: `link-measure.mjs --repo ${name}` });
  return keep(`links-${name}`, { commit: repo.commit, codeMap: codeMapCode(), tool: codeOf(new URL(import.meta.url)) }, () => extract(name, root));
}

/** One repo read by `extract` with a cache of its own, which is removed afterwards. */
async function extract(name, root) {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'link-measure-'));
  try {
    const { stdout, seconds } = await withKeptFacts(name, root, cache, async () => {
      const start = performance.now();
      const done = await run(process.execPath, [CLI, 'extract', '--repo', root], { env: { ...process.env, CODE_MAP_CACHE_DIR: cache, CODE_MAP_PACKS_DIR: path.join(cache, 'packs') }, maxBuffer: 1 << 28 });
      return { stdout: done.stdout, seconds: Math.round((performance.now() - start) / 100) / 10 };
    });
    const { work, factCache, cache: { dir } } = JSON.parse(stdout);
    if (factCache.parsed && !work.parser) throw new SetupError('the parser of code-map is missing: run (cd plugins/code-map && npm ci --ignore-scripts)');
    const graph = json(path.join(dir, 'graph.json'));
    const manifests = graph.allFiles.filter((f) => path.posix.basename(f) === 'package.json');
    return {
      totals: totalsOf(graph, fs.statSync(path.join(dir, 'facts.json')).size), crossings: crossingsOf(graph.links, manifests, isTest),
      seconds, parsed: factCache.parsed, files: graph.files.length, links: graph.links, unresolved: graph.unresolved, unsure: graph.unsure,
    };
  } finally {
    fs.rmSync(cache, { recursive: true, force: true });
  }
}

const OPTIONS = { repo: { type: 'string' }, group: { type: 'string' }, update: { type: 'boolean' }, details: { type: 'string' }, 'no-fetch': { type: 'boolean' } };

async function main() {
  let args;
  try { args = parseArgs({ options: OPTIONS }).values; } catch (e) { throw new SetupError(e.message); }
  const { repos } = json(new URL('link-corpus.json', import.meta.url));
  if (args.repo && !Object.hasOwn(repos, args.repo)) throw new SetupError(`unknown repo ${args.repo}; one of ${Object.keys(repos).join(', ')}`);
  if (args.group && !GROUPS.includes(args.group)) throw new SetupError(`unknown group ${args.group}; one of ${GROUPS.join(', ')}`);
  const names = Object.keys(repos).filter((n) => (args.repo ? n === args.repo : !args.group || repos[n].group === args.group));

  const all = {};
  const left = [...names];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (left.length) { const n = left.shift(); all[n] = await measure(n, repos[n], !args['no-fetch']); }
  }));
  const table = (pick) => console.table(Object.fromEntries(names.map((n) => [n, pick(all[n])])));
  console.log('links'); table((r) => r.totals.links);
  console.log('points left open'); table((r) => r.totals.unresolved);
  console.log('calls of unknown origin'); table((r) => r.totals.unsure);
  console.log('links between two packages of the repo'); table((r) => r.crossings.packages);
  console.log('links between a test and other code'); table((r) => r.crossings.tests);
  console.log('cost'); table((r) => ({ files: r.files, 'facts.json': r.totals.factsBytes, parsed: r.parsed, seconds: r.seconds }));
  if (args.details) fs.writeFileSync(args.details, JSON.stringify(all, null, 1));

  const base = fs.existsSync(BASELINE) ? json(BASELINE) : {};
  if (args.update) {
    const now = { ...base, ...Object.fromEntries(names.map((n) => [n, accepted(base[n], all[n].totals)])) };
    fs.writeFileSync(BASELINE, `${JSON.stringify(Object.fromEntries(Object.keys(repos).filter((n) => now[n]).map((n) => [n, now[n]])), null, 2)}\n`);
    return 0;
  }
  const found = names.flatMap((n) => changesOf(n, base[n], all[n].totals));
  for (const d of found) console.error(d);
  if (!found.length) return 0;
  console.error('fix the extraction, or accept the new totals with --update and write the reason in the commit');
  return 1;
}

try {
  process.exitCode = await main();
} catch (e) {
  console.error(e instanceof SetupError ? e.message : e);
  process.exitCode = 2;
}
