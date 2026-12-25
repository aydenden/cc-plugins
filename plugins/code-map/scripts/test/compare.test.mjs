import assert from 'node:assert/strict';
import test from 'node:test';

import { compareDeps, depsOf } from '../lib/compare.mjs';

/** A graph from lines such as `a.ts -> b.ts` and `a.ts -> npm stripe`. */
function graph(...lines) {
  const edges = [];
  const externals = {};
  for (const l of lines) {
    const [from, to] = l.split(' -> ');
    if (to.startsWith('npm ')) (externals[to.slice(4)] ??= []).push(from);
    else edges.push({ from, to, kind: 'import' });
  }
  return { files: [], edges, externals };
}
const shown = ({ born, gone }) => {
  const line = (d) => `${d.from} -> ${d.external ? 'npm ' : ''}${d.to}`;
  return { born: born.map(line), gone: gone.map(line) };
};
const compare = (base, head, renames = {}) => shown(compareDeps(base, head, new Map(Object.entries(renames))));

test('dependencies are the edges and the outside packages; integration links are not among them', () => {
  const g = { ...graph('a.ts -> b.ts', 'a.ts -> npm stripe'), links: [{ from: 'a.ts', to: 'c.ts', kind: 'http' }] };
  assert.deepEqual(depsOf(g), [{ from: 'a.ts', to: 'b.ts' }, { from: 'a.ts', to: 'stripe', external: true }]);
});

test('a dependency only the head has is born, one only the base has is gone, each list in path order', () => {
  assert.deepEqual(
    compare(graph('a.ts -> b.ts', 'z.ts -> b.ts', 'a.ts -> old.ts'), graph('z.ts -> c.ts', 'a.ts -> c.ts', 'a.ts -> b.ts')),
    { born: ['a.ts -> c.ts', 'z.ts -> c.ts'], gone: ['a.ts -> old.ts', 'z.ts -> b.ts'] },
  );
});

test('🚨 a change that only renames files has no difference, whichever end of the import moved', () => {
  const base = graph('a.ts -> b.ts', 'b.ts -> c.ts', 'b.ts -> npm stripe');
  const head = graph('a.ts -> lib/b.ts', 'lib/b.ts -> lib/c.ts', 'lib/b.ts -> npm stripe');
  assert.deepEqual(compare(base, head, { 'b.ts': 'lib/b.ts', 'c.ts': 'lib/c.ts' }), { born: [], gone: [] });
});

test('a dependency lost by a renamed file is named as the base had it', () => {
  assert.deepEqual(compare(graph('b.ts -> c.ts'), graph(), { 'b.ts': 'lib/b.ts' }), { born: [], gone: ['b.ts -> c.ts'] });
});

test('outside packages are compared too, and one named like a file is another dependency', () => {
  assert.deepEqual(compare(graph('a.ts -> npm stripe'), graph('a.ts -> npm toss')), { born: ['a.ts -> npm toss'], gone: ['a.ts -> npm stripe'] });
  assert.deepEqual(compare(graph('a.ts -> queue'), graph('a.ts -> npm queue')), { born: ['a.ts -> npm queue'], gone: ['a.ts -> queue'] });
  // a package is not a file, so a renamed file of the same name leaves it alone
  assert.deepEqual(compare(graph('a.ts -> npm queue'), graph('a.ts -> npm queue'), { queue: 'lib/queue' }), { born: [], gone: [] });
});

test('the kind of an edge is not compared: an import that became a template use is the same dependency', () => {
  const template = { files: [], edges: [{ from: 'a.vue', to: 'b.vue', kind: 'template' }], externals: {} };
  assert.deepEqual(compare(graph('a.vue -> b.vue'), template), { born: [], gone: [] });
});
