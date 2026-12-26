#!/usr/bin/env node
/**
 * What code-map sees of a Spring repo: the type references of every Java file, split by how the name
 * gets there, and the classes behind every injection point.
 *
 *   node shared/import-accuracy/spring-di.mjs [--repo NAME] [--details FILE]
 *
 * The truth comes from java-oracle.mjs. Clones are pinned below, fetched into ~/.cache/code-map-accuracy
 * (IMPORT_ACCURACY_CACHE overrides) and only read.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { javaEdges, javaIndex, readJava, springInjections } from './java-oracle.mjs';

const LIB = new URL('../../plugins/code-map/scripts/lib/', import.meta.url);
const CACHE = process.env.IMPORT_ACCURACY_CACHE ?? path.join(os.homedir(), '.cache', 'code-map-accuracy');
const REPOS = {
  'spring-petclinic': { url: 'https://github.com/spring-projects/spring-petclinic.git', commit: '3be767b4d6ebde5e331302c546d31a3e6884737c' },
  mall: { url: 'https://github.com/macrozheng/mall.git', commit: 'dcaa93b3150352e5044708d7211b5bed0af4509f' },
  halo: { url: 'https://github.com/halo-dev/halo.git', commit: 'fa2493a8eb2808a69d678b67101bd1fc1d8fd7b5' },
};
const isTest = (f) => /(^|\/)src\/(test|testFixtures|integrationTest)\//.test(f);
const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'inherit'] });

function checkout(name, { url, commit }) {
  const dir = path.join(CACHE, name);
  if (!fs.existsSync(path.join(dir, '.git'))) { fs.mkdirSync(dir, { recursive: true }); git(dir, 'init', '-q'); }
  let head = null;
  try { head = execFileSync('git', ['-C', dir, 'rev-parse', '--verify', '-q', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { /* nothing fetched yet */ }
  if (head !== commit) { git(dir, 'fetch', '-q', '--depth', '1', url, commit); git(dir, 'checkout', '-q', '--detach', commit); }
  return fs.realpathSync(dir);
}

const [{ extractFacts }, { openGrammars }, { buildGraph, isManifest, makeContext }] = await Promise.all(
  ['facts', 'grammars', 'graph'].map((m) => import(new URL(`${m}.mjs`, LIB).href)));
const grammars = await openGrammars();
if (!grammars) { console.error('the parser of code-map is missing: run (cd plugins/code-map && npm ci --ignore-scripts)'); process.exit(2); }

const pct = (n, d) => (d ? Math.round((n / d) * 10000) / 100 : null);
const count = (xs, key) => xs.reduce((m, x) => { m[key(x)] = (m[key(x)] ?? 0) + 1; return m; }, Object.create(null));

async function measure(name) {
  const root = checkout(name, REPOS[name]);
  const files = git(root, 'ls-files', '-z').split('\0').filter((f) => f && fs.lstatSync(path.join(root, f)).isFile());
  const text = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  const sources = files.filter((f) => f.endsWith('.java'));
  const read = [];
  const broken = [];
  for (const f of sources) {
    const tree = await grammars.parse('java', text(f));
    if (tree.rootNode.hasError) broken.push(f);
    read.push(readJava(f, tree.rootNode));
    tree.delete();
  }
  const index = javaIndex(read);
  const truth = javaEdges(index);

  const facts = await extractFacts(sources.map((f) => ({ path: f, text: text(f) })), { grammars, forGraph: true });
  const ctx = makeContext(files, Object.fromEntries(files.filter(isManifest).map((f) => [f, text(f)])));
  const drawn = new Map(sources.map((f) => [f, new Set()]));
  const users = new Map(sources.map((f) => [f, new Set()]));
  for (const { from, to, kind } of buildGraph(facts, ctx).edges) if (kind === 'import' && drawn.has(to)) { drawn.get(from).add(to); users.get(to).add(from); }

  const refs = {};
  const missed = [];
  for (const [from, tos] of truth) for (const [to, how] of tos) {
    const r = refs[how] ??= { edges: 0, seen: 0 };
    r.edges++;
    if (drawn.get(from).has(to)) r.seen++; else missed.push({ from, to, how });
  }
  const wrong = [...drawn].flatMap(([from, tos]) => [...tos].filter((to) => !truth.get(from).has(to)).map((to) => ({ from, to })));
  const wanted = Object.values(refs).reduce((n, r) => n + r.edges, 0);
  const tp = wanted - missed.length;

  // the files that change with an implementation, as focus --file answers it: today, and with every type reference drawn
  const reachIn = (usersOf) => {
    const affected = new Map();
    return (f) => {
      if (!affected.has(f)) { const seen = new Set(); const left = [f]; while (left.length) for (const u of usersOf.get(left.pop())) if (!seen.has(u)) { seen.add(u); left.push(u); } affected.set(f, seen); }
      return affected.get(f);
    };
  };
  const trueUsers = new Map(sources.map((f) => [f, new Set()]));
  for (const [from, tos] of truth) for (const to of tos.keys()) trueUsers.get(to).add(from);
  const [reach, reachTrue] = [reachIn(users), reachIn(trueUsers)];
  const points = springInjections(index, { skip: isTest });
  const pairs = points.flatMap((p) => p.impls.filter((i) => i !== p.file).map((impl) => ({ ...p, impl, direct: drawn.get(p.file).has(impl), reached: reach(impl).has(p.file), withRefs: reachTrue(impl).has(p.file) })));
  const of = (cls) => { const l = pairs.filter((p) => p.class === cls); return { pairs: l.length, direct: l.filter((p) => p.direct).length, reached: l.filter((p) => p.reached).length, withRefs: l.filter((p) => p.withRefs).length }; };
  const impls = [...new Set(pairs.map((p) => p.impl))];
  // what `implements` alone would answer where Spring has one or more classes behind a type
  const behind = points.filter((p) => ['one', 'many'].includes(p.class));
  const same = (p) => p.subtypes.length === p.impls.length && p.impls.every((i) => p.subtypes.includes(i));
  const guess = {
    points: behind.length, same: behind.filter(same).length,
    more: behind.filter((p) => !same(p) && p.impls.every((i) => p.subtypes.includes(i))).length,
    misses: behind.filter((p) => !p.impls.every((i) => p.subtypes.includes(i))).length,
    viaConfig: behind.filter((p) => p.via.length).length,
  };
  return {
    files: sources.length, broken, refs, missed, wrong, points, pairs,
    summary: { files: sources.length, edges: wanted, precision: pct(tp, tp + wrong.length), recall: pct(tp, wanted) },
    injections: count(points, (p) => p.class), guess, how: count(points, (p) => p.how),
    behind: Object.fromEntries(['itself', 'one', 'many'].map((c) => [c, of(c)])),
    lonely: { providers: impls.length, withoutUsers: impls.filter((i) => ![...users.get(i)].some((u) => !isTest(u))).length },
  };
}

const { values: args } = parseArgs({ options: { repo: { type: 'string' }, details: { type: 'string' } } });
if (args.repo && !Object.hasOwn(REPOS, args.repo)) { console.error(`unknown repo ${args.repo}; one of ${Object.keys(REPOS).join(', ')}`); process.exit(2); }
const all = {};
for (const n of args.repo ? [args.repo] : Object.keys(REPOS)) all[n] = await measure(n);
for (const [title, pick] of [
  ['type references, file to file', (r) => r.summary],
  ['injection points by what fills them', (r) => r.injections],
  ['injection points by form', (r) => r.how],
  ['classes under the type by implements alone, against the beans behind it', (r) => r.guess],
  ['provider classes no main file depends on', (r) => r.lonely],
]) { console.log(title); console.table(Object.fromEntries(Object.entries(all).map(([n, r]) => [n, pick(r)]))); }
for (const [n, r] of Object.entries(all)) { console.log(`${n}: references by how the name gets there`); console.table(r.refs); console.log(`${n}: consumer → provider pairs`); console.table(r.behind); if (r.broken.length) console.log(`parse errors in ${r.broken.length}: ${r.broken.slice(0, 5).join(', ')}`); }
if (args.details) fs.writeFileSync(args.details, JSON.stringify(all, null, 1));
