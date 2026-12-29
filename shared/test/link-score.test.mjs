import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { accepted, changesOf, crossingsOf, totalsOf } from '../import-accuracy/link-score.mjs';

const link = (from, to, over) => ({ from, to, kind: 'http', key: 'GET /a', lines: [1, 1], conf: 'fact', ...over });
const isTest = (f) => f.includes('.spec.');

describe('the totals of a graph', () => {
  test('links by kind and certainty, points left open by kind and reason, in a fixed order', () => {
    const graph = {
      links: [link('a.ts', 'b.ts', { kind: 'state' }), link('a.ts', 'c.cs'), link('a.ts', 'd.cs', { conf: 'inferred', ambiguous: true }), link('b.ts', 'c.cs')],
      unresolved: [{ kind: 'state', why: 'dynamic-key' }, { kind: 'http', why: 'no-literal' }, { kind: 'state', why: 'dynamic-key' }],
      unsure: [{ kind: 'state', library: 'swr', call: 'mutate', count: 3 }, { kind: 'http', library: 'http', call: 'mock.get', count: 2 }],
    };
    const totals = totalsOf(graph, 1234);
    assert.deepEqual(totals, { links: { 'http fact': 2, 'http inferred ?': 1, 'state fact': 1 }, unresolved: { 'http no-literal': 1, 'state dynamic-key': 2 }, unsure: { 'http mock.get': 2, 'swr mutate': 3 }, factsBytes: 1234 });
    assert.deepEqual(Object.keys(totals.links), ['http fact', 'http inferred ?', 'state fact']);
  });

  test('injected classes are left to the baseline that names them one by one', () => {
    const graph = { links: [link('a.cs', 'b.cs', { kind: 'di' })], unresolved: [{ kind: 'di', why: 'no-class' }] };
    assert.deepEqual(totalsOf(graph, 1), { links: {}, unresolved: {}, unsure: {}, factsBytes: 1 });
  });
});

describe('a run against its baseline', () => {
  const was = { links: { 'http fact': 2 }, unresolved: { 'http no-literal': 1 }, unsure: { 'swr mutate': 1 }, factsBytes: 1000 };

  test('the same totals differ in nothing', () => assert.deepEqual(changesOf('glorp', was, structuredClone(was)), []));

  test('every total that moved is named, one gone or new included', () => {
    const now = { links: { 'state fact': 3 }, unresolved: { 'http no-literal': 4 }, unsure: {}, factsBytes: 1000 };
    assert.deepEqual(changesOf('glorp', was, now), ['glorp: links, http fact 2 → 0', 'glorp: links, state fact 0 → 3', 'glorp: unresolved, http no-literal 1 → 4', 'glorp: unsure, swr mutate 1 → 0']);
  });

  test('the cached facts may grow by 15 percent, and shrink', () => {
    assert.deepEqual(changesOf('glorp', was, { ...was, factsBytes: 1150 }), []);
    assert.deepEqual(changesOf('glorp', was, { ...was, factsBytes: 10 }), []);
    assert.deepEqual(changesOf('glorp', was, { ...was, factsBytes: 1151 }), ['glorp: facts.json 1000 → 1151 bytes, more than 15% larger']);
  });

  test('new totals are accepted with the size growth is measured from as it was, so that growth adds up', () => {
    const now = { links: { 'http fact': 3 }, unresolved: {}, factsBytes: 1100 };
    assert.deepEqual(accepted(was, now), { ...now, factsBytes: 1000 });
    assert.deepEqual(accepted(undefined, now), now);
  });

  test('a repo the baseline lacks is a difference, not a pass', () => {
    assert.deepEqual(changesOf('glorp', undefined, was), ['glorp: not in the baseline']);
  });
});

test('links that join two packages, or a test and the code it tests, are counted by kind', () => {
  const links = [
    link('web/a.ts', 'web/b.ts'), link('web/a.ts', 'admin/b.ts', { kind: 'state' }), link('web/a.spec.ts', 'web/b.ts'),
    link('web/a.spec.ts', 'web/b.spec.ts'), link('web/a.ts', 'admin/b.ts', { kind: 'di' }),
  ];
  const packages = ['package.json', 'web/package.json', 'admin/package.json'];
  assert.deepEqual(crossingsOf(links, packages, isTest), { packages: { state: 1 }, tests: { http: 1 } });
});
