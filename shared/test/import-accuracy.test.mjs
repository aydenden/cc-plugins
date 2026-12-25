import assert from 'node:assert/strict';
import { test } from 'node:test';

import { regressions, scoreRepo, summaryOf } from '../import-accuracy/score.mjs';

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

const sum = (precision, recall, extraSpecs = 0, edges = 10) => ({ precision, recall, edges, extraSpecs, unscored: 0 });

test('a drop within the tolerance passes and a larger one fails', () => {
  assert.deepEqual(regressions({ r: sum(99.5, 100) }, { r: sum(100, 100) }, 0.5), []);
  assert.deepEqual(regressions({ r: sum(99.4, 100) }, { r: sum(100, 100) }, 0.5), ['r: precision 100 → 99.4']);
  assert.equal(regressions({ r: sum(100, 98) }, { r: sum(100, 100) }, 0.5).length, 1);
});

test('more specifiers that are not imports fail', () => {
  assert.equal(regressions({ r: sum(100, 100, 3) }, { r: sum(100, 100, 2) }, 0.5).length, 1);
});

test('an empty or missing measurement fails instead of passing', () => {
  assert.deepEqual(regressions({}, { r: sum(100, 100) }, 0.5), ['r: nothing was scored']);
  assert.deepEqual(regressions({ r: summaryOf(one({}, {}, [])) }, { r: sum(100, 100) }, 0.5), ['r: nothing was scored']);
});

test('a repo without a baseline fails', () => {
  assert.deepEqual(regressions({ r: sum(100, 100) }, {}, 0.5), ['r: not in the baseline']);
});
