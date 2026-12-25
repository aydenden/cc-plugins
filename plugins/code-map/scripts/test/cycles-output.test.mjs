import assert from 'node:assert/strict';
import test from 'node:test';

import { emit } from '../lib/emit.mjs';

const cut = (from, to, back, rest = {}) => ({ from, to, n: 1, back, ...rest });
const pair = (a, b) => ({ nodes: [a, b], candidates: 1, cuts: [cut(b, a, [a, b])], left: 0, rough: false });
const result = (shown, rest = {}) => ({
  title: 'Dependency cycles',
  cycles: { unit: 'files', among: 40, total: shown.length, involved: shown.reduce((n, c) => n + c.nodes.length, 0), shown, ...rest },
});
const lines = (r, format = 'text') => emit(r, { format }).text.split('\n');

test('text says what was looked at, then each cycle with what to cut and the way back', () => {
  assert.deepEqual(lines(result([
    { nodes: ['src/a.ts', 'src/b.ts', 'src/c.ts'], candidates: 7, cuts: [cut('src/a.ts', 'src/b.ts', ['src/b.ts', 'src/c.ts', 'src/a.ts'])], left: 2, rough: false },
    pair('src/x.ts', 'src/y.ts'),
  ])), [
    '2 cycles among 40 files (5 files in them)',
    'paths under src/',
    '',
    '1. 3 files: cut 1 of 7 candidates, 2 files still in a cycle after that',
    '   a.ts -> b.ts',
    '     back: b.ts -> c.ts -> a.ts',
    '2. 2 files: cut 1 and it is gone',
    '   y.ts -> x.ts',
    '     back: x.ts -> y.ts',
  ]);
});

test('text says there are none, and among how many', () => {
  assert.deepEqual(lines(result([])), ['no cycles among 40 files']);
  assert.deepEqual(lines(result([], { unit: 'boxes', among: 1 })), ['no cycles among 1 box']);
});

test('text tells how many cycles it left out and how to see them', () => {
  const out = lines(result([pair('a', 'b')], { total: 37, involved: 158 }));
  assert.equal(out[0], '37 cycles among 40 files (158 files in them)');
  assert.equal(out.at(-1), '36 more cycles: --top 37 lists them all');
});

test('text says when a cycle was too large to rank, and shortens a long way back', () => {
  const ring = Array.from({ length: 12 }, (_, i) => `f${i}`);
  const text = lines(result([{ nodes: ring, candidates: 900, cuts: [cut('f11', 'f0', ring)], left: 12, rough: true }])).join('\n');
  assert.match(text, /too large to try each candidate: these are the lightest/);
  assert.match(text, /back: f0 -> f1 -> f2 -> … 7 more … -> f10 -> f11/);
});

test('boxes go by name, with the first imports behind a cut', () => {
  const imports = [1, 2, 3, 4].map((i) => ({ from: `w${i}.ts`, to: 'db.ts' }));
  const r = result([{ nodes: ['db', 'web'], candidates: 1, cuts: [cut('web', 'db', ['db', 'web'], { n: 4, imports })], left: 0, rough: false }], { unit: 'boxes' });
  r.nodes = [{ id: 'db', label: 'Data' }, { id: 'web', label: 'Web app' }];
  assert.deepEqual(lines(r).slice(2), [
    '1. 2 boxes: cut 1 and it is gone',
    '   Web app -> Data  (4 imports)',
    '     w1.ts -> db.ts, w2.ts -> db.ts, w3.ts -> db.ts (+1 more)',
    '     back: Data -> Web app',
  ]);
  const json = JSON.parse(emit(r, { format: 'json' }).text);
  assert.deepEqual(json.names, { db: 'Data', web: 'Web app' });
  assert.equal(json.cycles[0].cuts[0].imports.length, 4);
});

test('json keeps the counts and every node of a cycle', () => {
  const json = JSON.parse(emit(result([pair('src/a', 'src/b')], { total: 9 }), { format: 'json' }).text);
  assert.deepEqual([json.unit, json.among, json.total, json.involved], ['files', 40, 9, 2]);
  assert.deepEqual(json.cycles, [pair('src/a', 'src/b')]);
  assert.deepEqual(JSON.parse(emit(result([]), { format: 'json' }).text).cycles, []);
});

test('the chart draws the loop through each cut, and marks the cut', () => {
  const out = lines(result([
    { nodes: ['a', 'b', 'c', 'unrelated'], candidates: 2, cuts: [cut('a', 'b', ['b', 'c', 'a']), cut('c', 'a', ['a', 'b', 'c'])], left: 0, rough: false },
    pair('x', 'y'),
  ]), 'mermaid');
  assert.ok(!out.join('\n').includes('unrelated'), 'only what shows the loop is drawn');
  const arrows = out.filter((l) => / (-->|-\.->\|cut\|) /.test(l));
  assert.equal(arrows.length, 5, 'an edge two loops share is drawn once');
  const styled = /linkStyle ([\d,]+) /.exec(out.join('\n'))[1].split(',').map(Number);
  assert.deepEqual(styled, arrows.flatMap((l, i) => (l.includes('|cut|') ? [i] : [])));
  assert.equal(styled.length, 3);
});

test('the chart says there are none, and leaves off cycles that no longer fit', () => {
  assert.match(emit(result([])).text, /\["no cycles among 40 files"\]/);
  const many = Array.from({ length: 30 }, (_, i) => pair(`a${i}`, `b${i}`));
  const { text, dropped } = emit(result(many));
  assert.equal(text.match(/subgraph/g).length, 20);
  assert.equal(dropped, 10);
});

test('two names that differ only in punctuation stay two boxes in the chart', () => {
  const out = lines(result([pair('a-b', 'a_b')]), 'mermaid').filter((l) => /\["a[-_]b"\]/.test(l));
  assert.equal(new Set(out.map((l) => l.trim().split('[')[0])).size, 2);
});
