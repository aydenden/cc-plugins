import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { listedDisk } from '../import-accuracy/oracle.mjs';
import { UNJUDGED, asPackages, baselineFor, differences, recordOf, scoreRepo, withReasons } from '../import-accuracy/score.mjs';

const read = (resolved) => ({ imports: Object.keys(resolved), resolved });
const one = (specs, resolved, tos) => scoreRepo({ 'a.ts': { specs } }, { 'a.ts': read(resolved) }, tos.map((to) => ({ from: 'a.ts', to })));

test('an edge both sides name is a hit', () => {
  const s = one({ './b': { target: 'b.ts' } }, { './b': ['b.ts'] }, ['b.ts']);
  assert.deepEqual([s.tp, s.fp, s.fn], [1, 0, 0]);
});

test('a missed edge says which step lost it', () => {
  const why = (resolved, tos = []) => one({ './b': { target: 'b.ts' } }, resolved, tos).missed[0].why;
  assert.equal(why({}), 'not-extracted');
  assert.equal(why({ './b': [] }), 'not-resolved');
  assert.equal(why({ './b': ['c.ts'] }, ['c.ts']), 'wrong-file');
});

test('an edge from something that is no import is wrong, and its specifier is counted', () => {
  const s = one({}, { './b': ['b.ts'] }, ['b.ts']);
  assert.deepEqual([s.fp, s.extraSpecs, s.wrong[0].why], [1, 1, 'not-an-import']);
});

test('an edge into a package that needs a build is left out of the score', () => {
  const s = one({ pkg: { unscored: 'unbuilt-package' } }, { pkg: ['p/src/index.ts'] }, ['p/src/index.ts']);
  assert.deepEqual([s.tp, s.fp, s.unscored], [0, 0, 1]);
});

test('the .js written in the source counts where TypeScript prefers its .ts or .d.ts twin', () => {
  for (const target of ['b.ts', 'b.d.ts']) assert.equal(one({ './b.js': { target } }, { './b.js': ['b.js'] }, ['b.js']).tp, 1, target);
  assert.equal(one({ './b.js': { target: 'b.ts' } }, { './b.js': ['c.js'] }, ['c.js']).fp, 1);
});

test('the file that runs counts where TypeScript answers with a package\'s types file', () => {
  const specs = { '@x/js': { target: 'js/types/index.d.ts', runs: 'js/src/index.js' } };
  assert.equal(one(specs, { '@x/js': ['js/src/index.js'] }, ['js/src/index.js']).tp, 1);
  assert.equal(one(specs, { '@x/js': ['js/types/index.d.ts'] }, ['js/types/index.d.ts']).tp, 1);
  const other = one(specs, { '@x/js': ['js/other.js'] }, ['js/other.js']);
  assert.deepEqual([other.tp, other.fp, other.fn], [0, 1, 1]);
});

test('files drawn for a Go import count as its package only when all of the package is there', () => {
  const packages = new Map([['p', { files: ['p/a.go', 'p/b.go'], maybe: ['p/a_windows.go'] }], ['w', { files: [], maybe: ['w/w_windows.go'] }]]);
  assert.deepEqual(asPackages(['p/a.go', 'p/b.go'], packages), ['p']);
  assert.deepEqual(asPackages(['p/a.go', 'p/b.go', 'p/a_windows.go'], packages), ['p'], 'a file of another platform is allowed');
  assert.deepEqual(asPackages(['p/a.go'], packages), [], 'half a package is a miss');
  assert.deepEqual(asPackages(['p/a.go', 'p/b.go', 'p/b_test.go'], packages), ['p', 'p/b_test.go'], 'a file outside the package is wrong by itself');
  assert.deepEqual(asPackages(['w/w_windows.go'], packages), ['w'], 'a package of another platform only');
  assert.deepEqual(asPackages(['gone/x.go'], packages), ['gone/x.go']);
});

const record = (disagreements = [], { edges = 10, unscored = 0 } = {}) => ({ edges, unscored, disagreements });
const entry = (known = [], { edges = 10, unscored = 0 } = {}) => ({ edges, unscored, known: Object.fromEntries(known.map((k) => [k, 'why'])) });

test('a record names each disagreement by kind, file, specifier and the file at the other end', () => {
  const s = scoreRepo(
    { 'a.ts': { specs: { './b': { target: 'b.ts' } } } },
    { 'a.ts': read({ './b': ['c.ts'], use: [] }) },
    [{ from: 'a.ts', to: 'c.ts' }],
  );
  assert.deepEqual(recordOf(s), {
    edges: 1, unscored: 0, disagreements: ['extra a.ts: use', 'missed a.ts: ./b → b.ts', 'wrong a.ts: ./b → c.ts'],
  });
});

test('a run that matches its baseline has no differences', () => {
  assert.deepEqual(differences({ r: record(['missed a.ts: ./b → b.ts']) }, { r: entry(['missed a.ts: ./b → b.ts']) }), []);
});

test('one new disagreement of any kind is reported with its repo and file, however large the repo', () => {
  for (const key of ['missed a.ts: ./b → b.ts', 'wrong a.ts: ./b → c.ts', 'extra a.ts: use']) {
    assert.deepEqual(differences({ r: record([key], { edges: 100000 }) }, { r: entry([], { edges: 100000 }) }), [`r: new ${key}`]);
  }
});

test('a fixed disagreement that is still listed is reported', () => {
  assert.deepEqual(differences({ r: record() }, { r: entry(['extra a.ts: use']) }), ['r: no longer happens, still listed: extra a.ts: use']);
});

test('a change in how much was scored is reported', () => {
  assert.deepEqual(differences({ r: record([], { edges: 9 }) }, { r: entry() }), ['r: edges 10 → 9']);
  assert.deepEqual(differences({ r: record([], { unscored: 3 }) }, { r: entry() }), ['r: unscored 0 → 3']);
});

test('an empty or missing measurement is reported instead of passing', () => {
  assert.deepEqual(differences({}, { r: entry() }), ['r: nothing was scored']);
  assert.deepEqual(differences({ r: recordOf(one({}, {}, [])) }, { r: entry([], { edges: 0 }) }), ['r: nothing was scored']);
});

test('one repo is held to its own baseline, and one the baseline lacks is reported', () => {
  const base = { a: entry(), b: entry() };
  assert.deepEqual(differences({ a: record() }, baselineFor(base, 'a')), []);
  assert.deepEqual(differences({ c: record() }, baselineFor(base, 'c')), ['c: not in the baseline']);
  assert.equal(baselineFor(base), base);
});

test('an update keeps the reasons already written, drops what was fixed and marks what is new', () => {
  const old = { edges: 1, unscored: 0, known: { 'extra a.ts: use': 'because', 'extra a.ts: gone': 'old' } };
  assert.deepEqual(withReasons(record(['extra a.ts: use', 'extra b.ts: new']), old), {
    edges: 10, unscored: 0, known: { 'extra a.ts: use': 'because', 'extra b.ts: new': UNJUDGED },
  });
});

test('every committed disagreement has a written reason', () => {
  const baseline = JSON.parse(fs.readFileSync(new URL('../import-accuracy/baseline.json', import.meta.url), 'utf8'));
  for (const [repo, { known }] of Object.entries(baseline)) {
    for (const [key, why] of Object.entries(known)) assert.ok(why && why !== UNJUDGED, `${repo}: ${key}`);
  }
});

test('a usage error exits 2, apart from the 1 that means different', () => {
  const script = fileURLToPath(new URL('../import-accuracy/import-accuracy.mjs', import.meta.url));
  for (const args of [['--nope'], ['--repo', 'nope']]) {
    assert.equal(spawnSync(process.execPath, [script, ...args]).status, 2, args.join(' '));
  }
});

test('the listed disk says of a path what the disk does', (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'listed-disk-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'Sub/inner'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Sub/a.ts'), '');
  // a junction needs no privilege on Windows
  fs.symlinkSync(path.join(dir, 'Sub'), path.join(dir, 'link'), 'junction');
  const disk = listedDisk();
  const isA = (p, what) => Boolean(fs.statSync(p, { throwIfNoEntry: false })?.[what]());
  for (const p of ['Sub', 'Sub/', 'Sub/a.ts', 'Sub/inner', 'Sub/b.ts', 'Sub/a.ts/x', 'none/x.ts', 'link', 'link/a.ts', 'sub/A.ts', 'Sub/../Sub/a.ts'].map((x) => `${dir}/${x}`).concat(path.parse(dir).root)) {
    for (const q of [p, p.replaceAll('\\', '/')]) assert.deepEqual([disk.fileExists(q), disk.directoryExists(q)], [isA(q, 'isFile'), isA(q, 'isDirectory')], q);
  }
});
