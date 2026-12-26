/**
 * The comparison spring-di.mjs, aspnet-di.mjs and nest-di.mjs share: code-map's graph of a pinned repo
 * against an oracle's type references and injection points. The repos are those of di-corpus.json; the
 * ones with a `guard` are held to di-baseline.json — `import` for their edges alone, `all` for the
 * injected classes too. Clones go to ~/.cache/code-map-accuracy (IMPORT_ACCURACY_CACHE overrides) and
 * are only read.
 * Exit codes: 0 done, or same as the baseline · 1 different from the baseline · 2 usage or setup error.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { diRecordOf, scoreDi, statesOf } from './di-score.mjs';
import { baselineFor, differences, withReasons } from './score.mjs';

const LIB = new URL('../../plugins/code-map/scripts/lib/', import.meta.url);
const CACHE = process.env.IMPORT_ACCURACY_CACHE ?? path.join(os.homedir(), '.cache', 'code-map-accuracy');
const at = (name) => new URL(name, import.meta.url);
const json = (name) => JSON.parse(fs.readFileSync(at(name), 'utf8'));
const setupError = (message) => { console.error(message); process.exit(2); };
const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'inherit'] });
const pct = (n, d) => (d ? Math.round((n / d) * 10000) / 100 : null);
const count = (xs, key) => xs.reduce((m, x) => { m[key(x)] = (m[key(x)] ?? 0) + 1; return m; }, Object.create(null));

function checkout(name, { framework, url, commit }, fetch) {
  const dir = path.join(CACHE, name);
  const missing = () => setupError(`the clone of ${name} at ${commit.slice(0, 12)} is not in ${CACHE}: run node shared/import-accuracy/${framework}-di.mjs`);
  if (!fetch && !fs.existsSync(path.join(dir, '.git'))) missing();
  if (!fs.existsSync(path.join(dir, '.git'))) { fs.mkdirSync(dir, { recursive: true }); git(dir, 'init', '-q'); }
  let head = null;
  try { head = execFileSync('git', ['-C', dir, 'rev-parse', '--verify', '-q', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { /* nothing fetched yet */ }
  if (head !== commit && !fetch) missing();
  if (head !== commit) { git(dir, 'fetch', '-q', '--depth', '1', url, commit); git(dir, 'checkout', '-q', '--detach', commit); }
  return fs.realpathSync(dir);
}

/** File → everything that depends on it, however far, over one map of direct users. */
function reachIn(users) {
  const known = new Map();
  return (f) => {
    if (!known.has(f)) {
      const seen = new Set();
      const left = [f];
      while (left.length) for (const u of users.get(left.pop()) ?? []) if (!seen.has(u)) { seen.add(u); left.push(u); }
      known.set(f, seen);
    }
    return known.get(f);
  };
}

/**
 * @typedef {object} Oracle
 * @property {string} [grammar] absent when the oracle parses for itself
 * @property {(f: string) => boolean} reads @property {(f: string) => boolean} isTest
 * @property {(file: string, root: object) => object} [read] one parsed file, as data; goes with grammar
 * @property {(read: object[]|null, files: string[], text: (f: string) => string, at: {root: string, sources: string[]}) => {broken?: string[], edges: Map<string, Map<string, string>>, unsure?: Map<string, Set<string>>, points: object[], extra?: object}} answer
 *   edges: file → file → how the name gets there; unsure: edges left out of the score; points: as java-oracle.mjs springInjections
 */

async function measure(name, repo, oracle, fetch, { grammars, extractFacts, buildGraph, isManifest, makeContext }) {
  const root = checkout(name, repo, fetch);
  const files = git(root, 'ls-files', '-z').split('\0').filter((f) => f && fs.lstatSync(path.join(root, f)).isFile());
  const text = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  const sources = files.filter(oracle.reads);
  const read = oracle.grammar ? [] : null;
  const broken = [];
  if (read) for (const f of sources) {
    const tree = await grammars.parse(oracle.grammar, text(f));
    if (tree.rootNode.hasError) broken.push(f);
    read.push(oracle.read(f, tree.rootNode));
    tree.delete();
  }
  const { edges: truth, unsure = new Map(), points, extra, broken: unread = [] } = oracle.answer(read, files, text, { root, sources });
  broken.push(...unread);

  const facts = await extractFacts(sources.map((f) => ({ path: f, text: text(f) })), { grammars, forGraph: true });
  const ctx = makeContext(files, Object.fromEntries(files.filter(isManifest).map((f) => [f, text(f)])));
  const empty = () => new Map(sources.map((f) => [f, new Set()]));
  const [drawn, users, trueUsers] = [empty(), empty(), empty()];
  const graph = buildGraph(facts, ctx);
  for (const { from, to, kind } of graph.edges) if (kind === 'import' && drawn.has(to)) { drawn.get(from).add(to); users.get(to).add(from); }
  for (const [from, tos] of truth) for (const to of tos.keys()) trueUsers.get(to).add(from);

  const refs = {};
  const missed = [];
  for (const [from, tos] of truth) for (const [to, how] of tos) {
    const r = refs[how] ??= { edges: 0, seen: 0 };
    r.edges++;
    if (drawn.get(from).has(to)) r.seen++; else missed.push({ from, to, how });
  }
  const outside = [...drawn].flatMap(([from, tos]) => [...tos].filter((to) => !truth.get(from).has(to)).map((to) => ({ from, to })));
  const wrong = outside.filter((e) => !unsure.get(e.from)?.has(e.to));
  const wanted = Object.values(refs).reduce((n, r) => n + r.edges, 0);
  const tp = wanted - missed.length;

  // the files that change with an implementation, as focus --file answers it: today, and with every type reference drawn
  const [reach, reachTrue] = [reachIn(users), reachIn(trueUsers)];
  const pairs = points.flatMap((p) => p.impls.filter((i) => i !== p.file)
    .map((impl) => ({ ...p, impl, direct: drawn.get(p.file).has(impl), reached: reach(impl).has(p.file), withRefs: reachTrue(impl).has(p.file), reach: reach(impl).size })));
  const median = (ns) => ns.toSorted((a, b) => a - b)[ns.length >> 1] ?? 0;
  const of = (cls) => {
    const l = pairs.filter((p) => p.class === cls);
    return { pairs: l.length, direct: l.filter((p) => p.direct).length, reached: l.filter((p) => p.reached).length, withRefs: l.filter((p) => p.withRefs).length, medianReach: median(l.map((p) => p.reach)) };
  };
  const impls = [...new Set(pairs.map((p) => p.impl))];
  // what `implements` alone would answer where one or more classes stand behind a type
  const behind = points.filter((p) => ['one', 'many'].includes(p.class));
  const covers = (p) => p.impls.every((i) => p.subtypes.includes(i));
  const same = (p) => p.subtypes.length === p.impls.length && covers(p);
  return {
    broken, refs, missed, wrong, points, pairs, extra, di: scoreDi(points, graph.links ?? [], drawn, oracle.isTest), states: statesOf(graph.links ?? [], graph.unresolved ?? [], oracle.isTest),
    summary: { files: sources.length, edges: wanted, precision: pct(tp, tp + wrong.length), recall: pct(tp, wanted), unscored: outside.length - wrong.length },
    injections: count(points, (p) => p.class), how: count(points, (p) => p.how),
    guess: {
      points: behind.length, same: behind.filter(same).length, more: behind.filter((p) => !same(p) && covers(p)).length,
      misses: behind.filter((p) => !covers(p)).length, viaConfig: behind.filter((p) => p.via.length).length,
      noneButSubtypes: points.filter((p) => p.class === 'none' && p.subtypes.length).length,
    },
    behind: Object.fromEntries(['itself', 'one', 'many'].map((c) => [c, of(c)])),
    lonely: { providers: impls.length, withoutUsers: impls.filter((i) => ![...users.get(i)].some((u) => !oracle.isTest(u))).length },
  };
}

/** Compare the guarded repos with di-baseline.json, or write it. */
function holdToBaseline(all, repos, { update, one }) {
  const now = Object.fromEntries(Object.entries(all).filter(([n]) => repos[n].guard).map(([n, r]) => [n, diRecordOf(r, repos[n].guard)]));
  const base = fs.existsSync(at('di-baseline.json')) ? json('di-baseline.json') : {};
  if (update) {
    const fresh = { ...base, ...Object.fromEntries(Object.entries(now).map(([n, r]) => [n, withReasons(r, base[n])])) };
    fs.writeFileSync(at('di-baseline.json'), `${JSON.stringify(fresh, null, 2)}\n`);
    return;
  }
  const mine = one ? baselineFor(base, one) : Object.fromEntries(Object.entries(base).filter(([n]) => Object.hasOwn(repos, n)));
  const found = differences(now, mine);
  for (const d of found) console.error(d);
  if (!found.length) return;
  console.error('fix the extraction, or accept the change with --update and write its reason in di-baseline.json');
  process.exitCode = 1;
}

/**
 * Measure the pinned repos of one framework and print the tables; `--repo NAME` picks one, `--details FILE`
 * writes all of it, `--check` and `--update` compare the guarded repos with di-baseline.json or rewrite it.
 * @param {'spring'|'aspnet'|'nest'} framework
 * @param {Oracle} oracle
 */
export async function runDiMeasure(framework, oracle) {
  let args;
  try {
    args = parseArgs({ options: { repo: { type: 'string' }, details: { type: 'string' }, check: { type: 'boolean' }, update: { type: 'boolean' }, 'no-fetch': { type: 'boolean' } } }).values;
  } catch (e) { setupError(e.message); }
  const repos = Object.fromEntries(Object.entries(json('di-corpus.json').repos).filter(([, r]) => r.framework === framework));
  if (args.repo && !Object.hasOwn(repos, args.repo)) setupError(`unknown repo ${args.repo}; one of ${Object.keys(repos).join(', ')}`);
  const [{ extractFacts }, { openGrammars }, graph] = await Promise.all(['facts', 'grammars', 'graph'].map((m) => import(new URL(`${m}.mjs`, LIB).href)));
  const grammars = await openGrammars();
  if (!grammars) setupError('the parser of code-map is missing: run (cd plugins/code-map && npm ci --ignore-scripts)');
  const all = {};
  for (const n of args.repo ? [args.repo] : Object.keys(repos)) all[n] = await measure(n, repos[n], oracle, !args['no-fetch'], { grammars, extractFacts, ...graph });
  if (args.details) fs.writeFileSync(args.details, JSON.stringify(all, null, 1));
  if (args.check || args.update) { holdToBaseline(all, repos, { update: args.update, one: args.repo }); return; }
  for (const [title, pick] of [
    ['type references, file to file', (r) => r.summary],
    ['injected classes joined to their consumers, by an edge or a di link', (r) => r.di.summary],
    ['injection points by what fills them', (r) => r.injections],
    ['injection points by form', (r) => r.how],
    ['classes under the type by implements alone, against the beans behind it', (r) => r.guess],
    ['provider classes no main file depends on', (r) => r.lonely],
  ]) { console.log(title); console.table(Object.fromEntries(Object.entries(all).map(([n, r]) => [n, pick(r)]))); }
  for (const [n, r] of Object.entries(all)) {
    console.log(`${n}: references by how the name gets there`); console.table(r.refs);
    console.log(`${n}: consumer → provider pairs`); console.table(r.behind);
    if (r.extra) { console.log(`${n}: more`); console.table(r.extra); }
    if (r.broken.length) console.log(`parse errors in ${r.broken.length}: ${r.broken.slice(0, 5).join(', ')}`);
  }
}
