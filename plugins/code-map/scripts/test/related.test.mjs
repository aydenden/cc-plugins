import assert from 'node:assert/strict';
import test from 'node:test';

import { fileFocus } from '../lib/focus.mjs';
import { relatedFiles } from '../lib/related.mjs';

/** A graph from arrows: 'a>b c>b', and files no arrow touches. */
const graphOf = (arrows, alone = []) => {
  const edges = arrows.split(' ').filter(Boolean).map((a) => ({ from: a.split('>')[0], to: a.split('>')[1], kind: 'import' }));
  return { files: [...new Set([...edges.flatMap((e) => [e.from, e.to]), ...alone])], edges };
};
const names = (found) => found.files.map((f) => f.file);

/** Repeatable numbers in [0, 1). */
function randomFrom(seed) {
  let s = seed;
  return () => (s = (s * 48271) % 2147483647) / 2147483647;
}
function randomGraph(seed, size, arrows) {
  const random = randomFrom(seed);
  const pick = () => `f${Math.floor(random() * size)}`;
  return { files: Array.from({ length: size }, (_, i) => `f${i}`), edges: Array.from({ length: arrows }, () => ({ from: pick(), to: pick(), kind: 'import' })) };
}

test('a file joined to the start comes before one two steps away', () => {
  const found = relatedFiles(graphOf('start>z z>a'), 'start');
  assert.deepEqual(names(found), ['z', 'a']);
  assert.equal(found.reached, 2);
});

test('files that rank the same come by path, whatever order the edges are in', () => {
  const graph = graphOf('start>c start>a start>b d>a d>b d>c');
  assert.deepEqual(names(relatedFiles(graph, 'start')), ['a', 'b', 'c', 'd']);
  for (let seed = 1; seed <= 20; seed++) {
    const g = randomGraph(seed, 14, 24);
    const random = randomFrom(seed + 100);
    const shuffled = { files: [...g.files].reverse(), edges: g.edges.map((e) => [random(), e]).sort((a, b) => a[0] - b[0]).map(([, e]) => e) };
    assert.deepEqual(relatedFiles(shuffled, 'f0'), relatedFiles(g, 'f0'), `seed ${seed}`);
  }
});

test('an import written twice, or of itself, changes nothing', () => {
  assert.deepEqual(relatedFiles(graphOf('start>a start>b start>b start>b b>b start>start'), 'start'), relatedFiles(graphOf('start>a start>b'), 'start'));
});

test('each file says how it is joined to the start', () => {
  const found = relatedFiles(graphOf('start>dep user>start start>twin twin>start dep>far'), 'start');
  assert.deepEqual(Object.fromEntries(found.files.map((f) => [f.file, [f.role, f.hop]])), {
    dep: ['dependency', 1], user: ['user', 1], twin: ['both', 1], far: ['nearby', 2],
  });
});

test('a file that uses the same thing is found, which focus does not list', () => {
  const graph = graphOf('start>shared sibling>shared');
  assert.deepEqual(names(relatedFiles(graph, 'start')), ['shared', 'sibling']);
  assert.ok(!fileFocus(graph, 'start').nodes.has('sibling'));
});

test('edges join every file listed to the start, and are all in the graph', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const graph = randomGraph(seed, 30, 45);
    const real = new Set(graph.edges.map((e) => `${e.from}>${e.to}`));
    const found = relatedFiles(graph, 'f0', 6);
    const joined = new Set(['f0']);
    for (let grew = true; grew;) {
      grew = false;
      for (const { from, to } of found.edges) if (joined.has(from) !== joined.has(to)) { joined.add(from).add(to); grew = true; }
    }
    assert.ok(found.edges.every((e) => real.has(`${e.from}>${e.to}`)), `seed ${seed}`);
    assert.deepEqual([...joined].sort(), ['f0', ...found.files.map((f) => f.file), ...found.between.map((f) => f.file)].sort(), `seed ${seed}`);
  }
});

test('a file on the way that did not make the list is between, and not counted', () => {
  // five ways lead to `far`, so it ranks above each file on the way
  const found = relatedFiles(graphOf([1, 2, 3, 4, 5].map((i) => `start>way${i} way${i}>far`).join(' ')), 'start', 1);
  assert.deepEqual(found, {
    files: [{ file: 'far', role: 'nearby', hop: 2 }],
    between: [{ file: 'way1', role: 'between', hop: 1 }],
    edges: [{ from: 'way1', to: 'far' }, { from: 'start', to: 'way1' }],
    reached: 6,
  });
});

test('a file nothing is joined to has no list', () => {
  assert.deepEqual(relatedFiles(graphOf('a>b', ['start']), 'start'), { files: [], between: [], edges: [], reached: 0 });
});

test('asking for more than there are gives them all, and ten when not asked', () => {
  const star = graphOf(Array.from({ length: 14 }, (_, i) => `start>f${i}`).join(' '));
  assert.equal(relatedFiles(star, 'start', 99).files.length, 14);
  assert.equal(relatedFiles(star, 'start').files.length, 10);
});

test('the order is that of the walk that returns to the start half the time', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const graph = randomGraph(seed, 12, 16);
    const at = settled(graph, 'f0');
    const list = relatedFiles(graph, 'f0', 99).files.map((f) => at.get(f.file));
    for (let i = 1; i < list.length; i++) assert.ok(list[i - 1] >= list[i] - 1e-9, `seed ${seed}, place ${i}`);
  }
});

/** Where that walk settles, solved as linear equations rather than walked. */
function settled({ files, edges }, start) {
  const n = files.length;
  const near = files.map((f) => new Set(edges.filter((e) => e.from !== e.to).flatMap((e) => (e.from === f ? [e.to] : e.to === f ? [e.from] : []))));
  const rows = files.map((f, i) => [...files.map((g, j) => (i === j ? 1 : 0) - (near[j].has(f) ? 0.5 / near[j].size : 0)), f === start ? 0.5 : 0]);
  for (let c = 0; c < n; c++) {
    const p = rows.slice(c).reduce((best, r, i) => (Math.abs(r[c]) > Math.abs(rows[best][c]) ? c + i : best), c);
    [rows[c], rows[p]] = [rows[p], rows[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const k = rows[r][c] / rows[c][c]; for (let j = c; j <= n; j++) rows[r][j] -= k * rows[c][j]; }
  }
  return new Map(files.map((f, i) => [f, rows[i][n] / rows[i][i]]));
}

test('an import of something that is not a source file, such as a picture, is not walked', () => {
  const graph = graphOf('start>a');
  graph.edges.push({ from: 'start', to: 'logo.png', kind: 'import' }, { from: 'far', to: 'logo.png', kind: 'import' });
  assert.deepEqual(relatedFiles(graph, 'start'), relatedFiles(graphOf('start>a'), 'start'));
});
