import assert from 'node:assert/strict';
import test from 'node:test';

import { boxEdges, findCycles } from '../lib/cycles.mjs';

/** `a>b b>c:3` as edges; the number after the colon is the weight. */
const graph = (s) => s.split(/\s+/).filter(Boolean).map((e) => {
  const [, from, to, n] = /^(\w+)>(\w+)(?::(\d+))?$/.exec(e);
  return { from, to, ...(n && { n: Number(n) }) };
});
const line = (c) => `${c.from}>${c.to}`;

/** A small generator with a fixed seed, so a failure is the same failure every run. */
function randomEdges(seed, nodes, count) {
  let x = seed;
  const next = (k) => { x = (x * 1103515245 + 12345) % 2147483648; return Math.floor((x / 2147483648) * k); };
  return Array.from({ length: count }, () => ({ from: `n${next(nodes)}`, to: `n${next(nodes)}` }));
}

/** Nodes that can reach themselves, found by walking from each: a second way to tell what is in a cycle. */
function inCycle(edges) {
  const out = new Map();
  for (const e of edges) if (e.from !== e.to) out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
  return [...out.keys()].filter((start) => {
    const seen = new Set();
    const queue = [...out.get(start)];
    while (queue.length) {
      const n = queue.pop();
      if (n === start) return true;
      if (seen.has(n)) continue;
      seen.add(n);
      queue.push(...(out.get(n) ?? []));
    }
    return false;
  }).sort();
}
const cutting = (edges, cuts) => { const gone = new Set(cuts.map(line)); return edges.filter((e) => !gone.has(line(e))); };

test('a graph that never comes back has no cycles', () => {
  assert.deepEqual(findCycles([]), []);
  assert.deepEqual(findCycles(graph('a>b b>c a>c')), []);
  assert.deepEqual(findCycles(graph('a>a a>b')), [], 'a file that imports itself is not a cycle between files');
});

test('two files that import each other are one cycle, with the import to cut and the way back', () => {
  assert.deepEqual(findCycles(graph('a>b b>a b>c')), [
    { nodes: ['a', 'b'], candidates: 1, cuts: [{ from: 'b', to: 'a', n: 1, back: ['a', 'b'] }], left: 0, rough: false },
  ]);
});

test('the lighter side is cut, and an edge given twice weighs twice', () => {
  assert.deepEqual(findCycles(graph('a>b:5 b>a:2'))[0].cuts.map(line), ['b>a']);
  assert.deepEqual(findCycles(graph('a>b:2 b>a:5'))[0].cuts.map(line), ['a>b']);
  const [{ cuts }] = findCycles(graph('a>b b>a b>a'));
  assert.deepEqual(cuts.map(({ from, to, n }) => ({ from, to, n })), [{ from: 'a', to: 'b', n: 1 }]);
});

test('cycles come largest first, then by name, whatever order the edges come in', () => {
  const edges = graph('x>y y>x a>b b>a p>q q>r r>p b>x');
  const found = findCycles(edges);
  assert.deepEqual(found.map((c) => c.nodes), [['p', 'q', 'r'], ['a', 'b'], ['x', 'y']]);
  assert.deepEqual(findCycles([...edges].reverse()), found);
  for (const seed of [1, 2, 3]) {
    const e = randomEdges(seed, 12, 40);
    assert.deepEqual(findCycles([...e].reverse()), findCycles(e));
  }
});

test('at most five candidates are given, with how many there are and what stays after cutting them', () => {
  // seven pairs that share a hub: each needs its own cut
  const edges = graph([1, 2, 3, 4, 5, 6, 7].map((i) => `hub>s${i}:2 s${i}>hub`).join(' '));
  const [c] = findCycles(edges);
  assert.equal(c.cuts.length, 5);
  assert.equal(c.candidates, 7);
  assert.equal(c.left, 3, 'the hub and the two still tied to it');
  assert.equal(findCycles(edges, { cuts: 7 })[0].left, 0);
});

test('on graphs of any shape: the nodes are those in a cycle, cutting works as told, no cut is spare', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const edges = randomEdges(seed, 6 + (seed % 9), 10 + (seed % 25));
    const found = findCycles(edges);
    assert.deepEqual(found.flatMap((c) => c.nodes).sort(), inCycle(edges), `seed ${seed}`);
    for (const c of found) {
      const own = edges.filter((e) => c.nodes.includes(e.from) && c.nodes.includes(e.to));
      assert.ok(c.cuts.length <= 5 && c.cuts.length === Math.min(5, c.candidates), `seed ${seed}`);
      assert.equal(inCycle(cutting(own, c.cuts)).length, c.left, `seed ${seed}`);
      const [{ cuts: all }] = findCycles(own, { cuts: Infinity });
      assert.deepEqual(inCycle(cutting(own, all)), [], `seed ${seed}: cutting every candidate ends the cycle`);
      for (const kept of all) assert.ok(inCycle(cutting(own, all.filter((k) => k !== kept))).length, `seed ${seed}: ${line(kept)} is needed`);
    }
  }
});

test('the way back runs along real edges, from the end of the cut to its start', () => {
  assert.deepEqual(findCycles(graph('a>b b>c c>d d>a b>d'))[0].cuts.map((c) => c.back.length), [3], 'the shorter of the two ways');
  for (let seed = 1; seed <= 20; seed++) {
    const edges = randomEdges(seed, 10, 25);
    const has = new Set(edges.map(line));
    for (const { from, to, back } of findCycles(edges).flatMap((c) => c.cuts)) {
      assert.deepEqual([back[0], back.at(-1)], [to, from]);
      for (let i = 1; i < back.length; i++) assert.ok(has.has(`${back[i - 1]}>${back[i]}`), `seed ${seed}`);
    }
  }
});

test('a cycle too large to rank gets the lightest candidates and says so', () => {
  const edges = randomEdges(7, 2000, 9000);
  const [c] = findCycles(edges);
  assert.equal(c.rough, true);
  assert.equal(c.cuts.length, 5);
  assert.ok(c.candidates > 5);
  assert.equal(inCycle(cutting(edges, c.cuts)).length, c.left);
});

test('a ring of ten thousand files does not overflow the stack', () => {
  const ring = Array.from({ length: 10000 }, (_, i) => ({ from: `f${i}`, to: `f${(i + 1) % 10000}` }));
  const [c] = findCycles(ring);
  assert.equal(c.nodes.length, 10000);
  assert.equal(c.candidates, 1);
  assert.equal(c.left, 0);
});

test('file edges fold into edges between boxes, weighed by the imports behind them', () => {
  const box = { a1: 'A', a2: 'A', b1: 'B', b2: 'B' };
  const boxesOf = ({ from, to }) => (box[from] && box[to] && box[from] !== box[to] ? { from: box[from], to: box[to] } : null);
  assert.deepEqual(boxEdges(graph('a1>b1 a2>b1 a1>a2 b2>a1 quiet>a1 b1>quiet'), boxesOf), [
    { from: 'A', to: 'B', n: 2, imports: [{ from: 'a1', to: 'b1' }, { from: 'a2', to: 'b1' }] },
    { from: 'B', to: 'A', n: 1, imports: [{ from: 'b2', to: 'a1' }] },
  ]);
});
