#!/usr/bin/env node
/**
 * Whether dependencies can tell which group a new file belongs to: every source file a past commit
 * added is hidden from its folder, a group is suggested from the files it imports and is imported
 * by, and the suggestion is compared with where the file was really put.
 *
 *   npm ci --ignore-scripts   (in plugins/code-map, once)
 *   node shared/import-accuracy/group-hints.mjs [--repo NAME] [--commits N] [--details FILE]
 *
 * Groups come in two sizes: `boxes`, the folders a map would draw, and `folders`, every folder by
 * itself. A file whose group had no file before the commit started a new one; any suggestion for it
 * is wrong. The last table asks how often a hint would be needed at all: boxes are listed at an old
 * commit and today's files are placed with them.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';

import { renamesOf, walkBack } from './history.mjs';

const AGES = [100, 300];
const TEST = /(^|\/)(__tests__|__tests_dts__|tests?|test-utils|fixtures?|__fixtures__|__mocks__|bench(marks)?|testing-utils)\/|\.(test|spec|test-d|bench)\.[cm]?[jt]sx?$/;

/** Folders whose children are the boxes, deepest first; files right under one are a box too. */
const SPLIT = {
  hono: ['src', 'adapters'],
  nest: ['packages'],
  trpc: ['packages/server/src', 'packages'],
  vite: ['packages/vite/src/node', 'packages/vite/src', 'packages'],
  zod: ['packages/zod/src/v4', 'packages/zod/src', 'packages'],
  self: ['plugins', 'shared'],
};

const folderOf = (f) => f.split('/').slice(0, -1).join('/');
/** The box of a file, or null when it is off the map. */
function boxOf(name, f) {
  const root = SPLIT[name].find((r) => f.startsWith(`${r}/`));
  if (!root) return null;
  const rest = f.slice(root.length + 1).split('/');
  return rest.length > 1 ? `${root}/${rest[0]}` : `${root}/*`;
}
const GRAINS = { boxes: boxOf, folders: (name, f) => (boxOf(name, f) ? folderOf(f) : null) };
const onMap = (name, f) => !TEST.test(f) && boxOf(name, f) !== null;

// --- suggesting ---

const ranked = (votes) => [...votes].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
const share = (min, least) => (votes) => {
  const [top, second] = ranked(votes);
  const total = [...votes.values()].reduce((a, n) => a + n, 0);
  return top && top[1] >= least && top[1] / total >= min && top[1] !== second?.[1] ? top[0] : null;
};

/**
 * Each rule turns the votes (group → dependencies shared with it) into one group or null.
 * `hugme` is that tool's test: one group alone above mean + 1 sd, or alone at the mean or above.
 */
const RULES = {
  most: share(0, 1),
  half: share(0.5, 2),
  clear: share(0.8, 3),
  hugme(votes, groups) {
    const all = groups.map((g) => votes.get(g) ?? 0);
    const mean = all.reduce((a, n) => a + n, 0) / (all.length || 1);
    const sd = Math.sqrt(all.reduce((a, n) => a + (n - mean) ** 2, 0) / (all.length || 1));
    const over = (min) => groups.filter((g) => (votes.get(g) ?? 0) > 0 && (votes.get(g) ?? 0) >= min);
    const [high, some] = [over(mean + sd + 1e-9), over(mean)];
    return high.length === 1 ? high[0] : some.length === 1 ? some[0] : null;
  },
};

/** Votes of a file's neighbours; `light` counts a neighbour less the more files use it. */
function votesFor(neighbours, groupOf, degree) {
  const votes = new Map();
  const light = new Map();
  for (const n of neighbours) {
    const g = groupOf(n);
    if (!g) continue;
    votes.set(g, (votes.get(g) ?? 0) + 1);
    light.set(g, (light.get(g) ?? 0) + 1 / degree.get(n));
  }
  return { votes, light };
}

/** What every rule says about one file, given the files already placed. */
function suggest(file, graph, placed, groupOf) {
  const near = new Set();
  const degree = new Map();
  for (const { from, to } of graph.edges) {
    degree.set(from, (degree.get(from) ?? 0) + 1);
    degree.set(to, (degree.get(to) ?? 0) + 1);
    if (from === file && placed.has(to)) near.add(to);
    if (to === file && placed.has(from)) near.add(from);
  }
  const groups = [...new Set([...placed].map(groupOf))];
  const { votes, light } = votesFor(near, groupOf, degree);
  const out = Object.fromEntries(Object.entries(RULES).map(([r, f]) => [r, f(votes, groups)]));
  out['most, hubs light'] = ranked(light)[0]?.[0] ?? null;
  const size = new Map();
  for (const f of placed) size.set(groupOf(f), (size.get(groupOf(f)) ?? 0) + 1);
  out['biggest group'] = ranked(size)[0]?.[0] ?? null;
  return { near: near.size, groups, out };
}

// --- measuring ---

/** Source files on the map that `after` has and `before` had under no name. */
function addedFiles(name, dir, before, after) {
  const { renames } = renamesOf(dir, before.sha, after.sha);
  const old = new Set([...before.graph.files, ...renames.values()]);
  return after.graph.files.filter((f) => onMap(name, f) && !old.has(f) && !before.tree.has(f));
}

async function measure(name, commits) {
  const cases = [];
  const ages = {};
  let head;
  let newer;
  let i = 0;
  for await (const cur of walkBack(name, commits)) {
    head ??= cur;
    if (newer && newer.graph !== cur.graph) {
      const added = new Set(addedFiles(name, cur.dir, cur, newer));
      const placed = new Set(newer.graph.files.filter((f) => onMap(name, f) && !added.has(f)));
      for (const file of added) {
        for (const [grain, of] of Object.entries(GRAINS)) {
          const { near, groups, out } = suggest(file, newer.graph, placed, (f) => of(name, f));
          const real = of(name, file);
          cases.push({ sha: newer.sha, file, grain, near, real, isNew: !groups.includes(real), out });
        }
      }
    }
    if (AGES.includes(i)) {
      const boxes = new Set(cur.graph.files.filter((f) => onMap(name, f)).map((f) => boxOf(name, f)));
      const since = addedFiles(name, cur.dir, cur, head);
      const homeless = head.graph.files.filter((f) => onMap(name, f) && !boxes.has(boxOf(name, f)));
      const placed = new Set(head.graph.files.filter((f) => onMap(name, f) && boxes.has(boxOf(name, f))));
      const hints = homeless.map((f) => ({ file: f, box: boxOf(name, f), hint: suggest(f, head.graph, placed, (x) => boxOf(name, x)).out.half }));
      ages[i] = { boxes: boxes.size, added: since.length, unplaced: homeless.length, 'new boxes': [...new Set(hints.map((h) => h.box))], hints };
    }
    newer = cur;
    i += 1;
  }
  return { name, commits: i - 1, cases, ages };
}

// --- command line ---

const { values: args } = parseArgs({ options: { repo: { type: 'string' }, commits: { type: 'string', default: '300' }, details: { type: 'string' }, worker: { type: 'boolean' } } });
const names = args.repo ? [args.repo] : Object.keys(SPLIT);
if (names.some((n) => !Object.hasOwn(SPLIT, n)) || !(Number(args.commits) > 1)) {
  console.error(`usage: group-hints.mjs [--repo ${Object.keys(SPLIT).join('|')}] [--commits N] [--details FILE]`);
  process.exit(2);
}

const pct = (n, of) => (of ? `${((100 * n) / of).toFixed(0)}%` : '-');
/** Of the files a rule named a group for, how many it got right; the rest it left alone. */
function scoreOf(cases, rule) {
  const said = cases.filter((c) => c.out[rule] !== null);
  const right = said.filter((c) => c.out[rule] === c.real).length;
  return { files: cases.length, suggested: said.length, right, 'right of suggested': pct(right, said.length), 'left alone': pct(cases.length - said.length, cases.length), 'wrong: new group': said.filter((c) => c.isNew).length };
}

if (args.worker) {
  process.stdout.write(JSON.stringify(await measure(names[0], Number(args.commits))));
} else {
  const results = await Promise.all(names.map(async (n) => {
    const { stdout } = await promisify(execFile)(process.execPath, [fileURLToPath(import.meta.url), '--worker', '--repo', n, '--commits', args.commits], { maxBuffer: 1 << 28 });
    return JSON.parse(stdout);
  }));
  for (const grain of Object.keys(GRAINS)) {
    const cases = results.flatMap((r) => r.cases.filter((c) => c.grain === grain));
    console.log(`\n${grain}: ${cases.length} new files, ${cases.filter((c) => !c.near).length} with no dependency on a placed file, ${cases.filter((c) => c.isNew).length} in a new group`);
    console.table(Object.fromEntries(Object.keys(cases[0]?.out ?? {}).map((rule) => [rule, scoreOf(cases, rule)])));
    console.table(Object.fromEntries(results.map((r) => [r.name, scoreOf(r.cases.filter((c) => c.grain === grain), 'half')])));
  }
  console.log('\nboxes listed N commits ago, holding today\'s files');
  console.table(Object.fromEntries(results.flatMap((r) => Object.entries(r.ages).map(([n, a]) => [`${r.name} ~${n}`, { boxes: a.boxes, added: a.added, unplaced: a.unplaced, 'new boxes': a['new boxes'].join(', '), hinted: a.hints.filter((h) => h.hint).length }]))));
  if (args.details) fs.writeFileSync(args.details, JSON.stringify(results, null, 1));
}
