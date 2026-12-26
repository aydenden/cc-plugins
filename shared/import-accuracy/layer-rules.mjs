#!/usr/bin/env node
/**
 * What a rule on the direction of dependencies would report: layers written for the pinned repos,
 * the dependencies that go against them, and whether a baseline of those survives the repo's past.
 *
 *   npm ci --ignore-scripts   (in plugins/code-map, once)
 *   node shared/import-accuracy/layer-rules.mjs [--repo NAME] [--commits N] [--details FILE]
 *
 * A baseline key is from + to; a commit reports the keys its parent did not have. `raw` compares
 * them as written, `mapped` after following the files the commit renamed. `folders` is the finest
 * rule there could be: between two folders that already used each other, or used each other one way,
 * the way most imports went at the oldest commit is the allowed one.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';

import { renamesOf, walkBack } from './history.mjs';

const AGES = [20, 100, 300];
const TEST = /(^|\/)(__tests__|__tests_dts__|tests?|test-utils|fixtures?|__mocks__|bench(marks)?)\/|\.(test|spec|test-d|bench)\.[cm]?[jt]sx?$/;

/**
 * Lowest layer first; a layer may use itself and those before it. nest follows the peerDependencies
 * its packages declare and trpc its lint rule's split of core and adapters; the rest are read off
 * the folder names, before looking at any import.
 */
const LAYERS = {
  hono: [
    ['utils', /^src\/utils\//],
    ['core', /^src\/([^/]+\.ts$|router\/|request\/)/],
    ['features', /^src\/(client|helper|jsx|middleware|validator)\//],
    ['presets', /^src\/preset\//],
    ['adapters', /^adapters\//],
  ],
  nest: [
    ['common', /^packages\/common\//],
    ['core', /^packages\/core\//],
    ['transports', /^packages\/(websockets|microservices)\//],
    ['platforms', /^packages\/platform-/],
    ['testing', /^packages\/testing\//],
  ],
  trpc: [
    ['server core', /^packages\/server\/src\/(observable|vendor|unstable-core-do-not-import)/],
    ['server', /^packages\/server\/src\/(@trpc\/|[^/]+\.ts$)/],
    ['adapters', /^packages\/server\/src\/adapters\//],
    ['client', /^packages\/client\//],
    ['react', /^packages\/(react-query|tanstack-react-query)\//],
    ['next', /^packages\/next\//],
  ],
  vite: [
    ['types', /^packages\/vite\/(types|src\/types)\//],
    ['shared', /^packages\/vite\/src\/shared\//],
    ['runtime', /^packages\/vite\/src\/(client|module-runner)\//],
    ['node', /^packages\/vite\/src\/node\//],
    ['packages', /^packages\/(plugin-legacy|create-vite)\//],
  ],
  zod: [
    ['core', /^packages\/zod\/src\/v4\/core\//],
    ['locales', /^packages\/zod\/src\/v4\/locales\//],
    ['apis', /^packages\/zod\/src\/v4\/(classic|mini)\//],
    ['entries', /^packages\/zod\/src\/([^/]+\.ts$|mini\/|locales\/|v4\/index\.ts$|v4-mini\/)/],
  ],
  self: [
    ['lib', /^(plugins\/[^/]+\/scripts\/lib|shared\/[^/]+\/lib)\//],
    ['scripts', /^plugins\/[^/]+\/(scripts|hooks)\//],
    ['repo tools', /^shared\//],
  ],
};

const layerOf = (name, f) => LAYERS[name].findIndex(([, re]) => re.test(f));
const now = (renames) => (key) => key.split('\0').map((f) => renames.get(f) ?? f).join('\0');
const minus = (a, b) => [...a].filter((k) => !b.has(k));
const shown = (k) => k.replace('\0', ' -> ');

/** Dependencies between placed files, those going up, and the layer pairs they go up between. */
function judge(name, graph) {
  let placed = 0;
  let inTests = 0;
  const up = new Set();
  for (const { from, to } of graph.edges) {
    const [a, b] = [layerOf(name, from), layerOf(name, to)];
    if (a < 0 || b < 0) continue;
    if (TEST.test(from) || TEST.test(to)) { if (a < b) inTests += 1; continue; }
    placed += 1;
    if (a < b) up.add(`${from}\0${to}`);
  }
  return { placed, inTests, up };
}

const folderOf = (f) => f.split('/').slice(0, -1).join('/');
const folderPair = (key) => key.split('\0').map(folderOf);
const keysOf = (graph) => new Set(graph.edges.filter((e) => !TEST.test(e.from) && !TEST.test(e.to)).map((e) => `${e.from}\0${e.to}`));

/** Of the dependencies each commit added, those against the way the two folders went at the start. */
function againstFolders(oldest, added) {
  const uses = new Map();
  for (const k of keysOf(oldest)) uses.set(folderPair(k).join('\0'), (uses.get(folderPair(k).join('\0')) ?? 0) + 1);
  return added.map(({ sha, keys, had }) => {
    const against = keys.filter((k) => {
      const [a, b] = folderPair(k);
      return a !== b && (uses.get(`${a}\0${b}`) ?? 0) < (uses.get(`${b}\0${a}`) ?? 0);
    });
    return { sha, against: against.map(shown), hidden: against.filter((k) => had.has(folderPair(k).join('\0'))).length };
  }).filter((s) => s.against.length);
}

const pairOf = (name, key) => key.split('\0').map((f) => LAYERS[name][layerOf(name, f)]?.[0]).join(' -> ');

async function measure(name, commits) {
  const ages = {};
  const steps = [];
  let head;
  let newer;
  let i = 0;
  const added = [];
  for await (const { sha, graph, dir } of walkBack(name, commits)) {
    const cur = { sha, graph, ...(newer?.graph === graph ? { placed: newer.placed, inTests: newer.inTests, up: newer.up } : judge(name, graph)) };
    head ??= cur;
    if (newer && newer.graph !== graph) {
      const map = now(renamesOf(dir, sha, newer.sha).renames);
      const before = new Set([...cur.up].map(map));
      const raw = minus(newer.up, cur.up);
      const born = minus(newer.up, before);
      const pairs = new Set([...cur.up].map((k) => pairOf(name, k)));
      const past = [...keysOf(graph)].map(map);
      const keys = minus(keysOf(newer.graph), new Set(past));
      if (keys.length) added.push({ sha: newer.sha, keys, had: new Set(past.map((k) => folderPair(k).join('\0'))) });
      if (raw.length || born.length || minus(before, newer.up).length) {
        steps.push({
          sha: newer.sha, raw: raw.length, born: born.map(shown), fixed: minus(before, newer.up).map(shown),
          // an arrow between the same two layers was there already, so map --changes would not mark it
          hidden: born.filter((k) => pairs.has(pairOf(name, k))).length,
        });
      }
    }
    if (AGES.includes(i)) {
      const { renames } = renamesOf(dir, sha, head.sha);
      const kept = [...cur.up].filter((k) => head.up.has(k)).length;
      const mapped = new Set([...cur.up].map(now(renames)));
      const keptMapped = [...mapped].filter((k) => head.up.has(k)).length;
      ages[i] = { baseline: cur.up.size, kept, keptMapped, unlisted: minus(head.up, mapped).length };
    }
    newer = cur;
    i += 1;
  }
  const pairs = {};
  for (const k of head.up) pairs[pairOf(name, k)] = (pairs[pairOf(name, k)] ?? 0) + 1;
  return { name, commits: i - 1, adding: added.length, folders: againstFolders(newer.graph, added), placed: head.placed, up: [...head.up].map(shown), inTests: head.inTests, pairs, ages, steps };
}

// --- command line ---

const { values: args } = parseArgs({ options: { repo: { type: 'string' }, commits: { type: 'string', default: '300' }, details: { type: 'string' }, worker: { type: 'boolean' } } });
const names = args.repo ? [args.repo] : Object.keys(LAYERS);
if (names.some((n) => !Object.hasOwn(LAYERS, n)) || !(Number(args.commits) > 1)) {
  console.error(`usage: layer-rules.mjs [--repo ${Object.keys(LAYERS).join('|')}] [--commits N] [--details FILE]`);
  process.exit(2);
}

if (args.worker) {
  process.stdout.write(JSON.stringify(await measure(names[0], Number(args.commits))));
} else {
  const results = await Promise.all(names.map(async (n) => {
    const { stdout } = await promisify(execFile)(process.execPath, [fileURLToPath(import.meta.url), '--worker', '--repo', n, '--commits', args.commits], { maxBuffer: 1 << 28 });
    return JSON.parse(stdout);
  }));
  const by = (f) => Object.fromEntries(results.map((r) => [r.name, f(r)]));
  console.table(by((r) => ({ placed: r.placed, violations: r.up.length, 'in tests': r.inTests, pairs: Object.entries(r.pairs).map(([p, n]) => `${p}: ${n}`).join(', ') })));
  console.table(by((r) => ({
    commits: r.commits, 'adding an import': r.adding, reporting: r.steps.filter((s) => s.born.length).length,
    raw: r.steps.reduce((a, s) => a + s.raw, 0), mapped: r.steps.reduce((a, s) => a + s.born.length, 0),
    'behind an old arrow': r.steps.reduce((a, s) => a + s.hidden, 0), fixed: r.steps.reduce((a, s) => a + s.fixed.length, 0),
    'folders: reporting': r.folders.length, 'folders: found': r.folders.reduce((a, s) => a + s.against.length, 0), 'folders: behind an old arrow': r.folders.reduce((a, s) => a + s.hidden, 0),
  })));
  console.table(Object.fromEntries(results.flatMap((r) => Object.entries(r.ages).map(([n, v]) => [`${r.name} ~${n}`, v]))));
  if (args.details) fs.writeFileSync(args.details, JSON.stringify(results, null, 1));
}
