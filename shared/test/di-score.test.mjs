import assert from 'node:assert/strict';
import { test } from 'node:test';

import { diRecordOf, scoreDi } from '../import-accuracy/di-score.mjs';

const point = (over) => ({ file: 'use', type: 'port', impls: ['impl'], class: 'one', ...over });
const link = (to, over) => ({ from: 'use', to, kind: 'di', conf: 'fact', ...over });
const score = (points, links, drawn = {}) => scoreDi(points, links, new Map(Object.entries(drawn).map(([f, tos]) => [f, new Set(tos)])), (f) => f.startsWith('test'));

test('a pair is found by a di link or by an edge straight to the class', () => {
  assert.deepEqual(score([point()], []).missed, [{ from: 'use', to: 'impl' }]);
  assert.equal(score([point()], [link('impl')]).summary.recall, 100);
  assert.equal(score([point()], [], { use: ['impl'] }).summary.recall, 100);
  assert.equal(score([point()], [link('impl', { kind: 'http' })]).summary.recall, 0);
});

test('a class in the file of the type asked for is neither wanted nor wrong', () => {
  for (const p of [point({ impls: ['port'] }), point({ type: 'impl', class: 'itself' })]) {
    const s = score([p], [link(p.impls[0])]);
    assert.deepEqual([s.summary.pairs, s.wrong], [0, []]);
  }
});

test('precision is told apart for facts and guesses, and a test file is not scored', () => {
  const s = score([point()], [link('impl'), link('impl', { conf: 'inferred' }), link('fake', { conf: 'inferred' }), link('x', { from: 'test/a' })]);
  assert.deepEqual([s.summary.links, s.summary['precision, fact'], s.summary['precision, inferred']], [2, 100, 0]);
  assert.deepEqual(s.wrong, [{ from: 'use', to: 'fake', conf: 'inferred' }]);
});

test('where no class is written, a guess is right by the classes under the type, and a fact never is', () => {
  const p = point({ impls: [], class: 'config', subtypes: ['impl'] });
  assert.deepEqual(score([p], [link('impl', { conf: 'inferred' })]).wrong, []);
  assert.deepEqual(score([p], [link('other', { conf: 'inferred' })]).wrong.length, 1);
  assert.deepEqual(score([p], [link('impl')]).wrong.length, 1);
  assert.deepEqual(score([p], []).summary.pairs, 0);
  assert.deepEqual(score([point({ subtypes: ['impl', 'fake'] })], [link('fake', { conf: 'inferred' })]).wrong.length, 1, 'a class is written, so a stand-in is wrong');
});

test('a repo guarded for its imports alone records no injected class', () => {
  const r = { summary: { edges: 3, unscored: 0 }, missed: [{ from: 'a', to: 'b', how: 'import' }], wrong: [], di: score([point()], [link('fake')]) };
  assert.deepEqual(diRecordOf(r, 'import'), { edges: 3, unscored: 0, disagreements: ['missed a → b'] });
  assert.deepEqual(diRecordOf(r, 'all'), { edges: 3, unscored: 0, pairs: 1, links: 1, disagreements: ['di missed use → impl', 'di wrong fact use → fake', 'missed a → b'] });
});
