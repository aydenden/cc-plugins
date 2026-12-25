import assert from 'node:assert/strict';
import test from 'node:test';

import { compareBoxes, compareDeps, depsOf, overlayDeps } from '../lib/compare.mjs';
import { buildView } from '../lib/model.mjs';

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

// --- boxes ---

const boxes = ['web', 'pay', 'db'].map((id) => ({ id, name: id, paths: [`${id}/**`] }));
const model = { name: 'glorp', groups: boxes, outside: [{ id: 'stripe', name: 'Stripe', packages: ['stripe'] }] };
const withFiles = (g) => ({ ...g, files: [...new Set(g.edges.flatMap((e) => [e.from, e.to]).concat(Object.values(g.externals).flat()))] });

/** The box differences between two graphs, as `from -> to` with the imports behind each. */
function boxDiff(baseGraph, headGraph, renames = {}, opts = {}) {
  const [base, head] = [withFiles(baseGraph), withFiles(headGraph)];
  const now = new Map(Object.entries(renames));
  const view = buildView(opts.model ?? model, head, { open: opts.open });
  const diff = compareBoxes({ base, head }, compareDeps(base, head, now), view.boxesOf, now);
  const line = (b) => `${b.from} -> ${b.to} (${b.deps.map((d) => `${d.from} -> ${d.to}`).join(', ')})`;
  return { born: diff.born.map(line), gone: diff.gone.map(line) };
}

test('two boxes joined, or parted, by a change are named with the imports behind it, in box order', () => {
  assert.deepEqual(
    boxDiff(graph('web/a.ts -> pay/p.ts', 'pay/p.ts -> npm stripe'), graph('web/b.ts -> db/d.ts', 'web/a.ts -> db/d.ts', 'pay/p.ts -> db/d.ts')),
    {
      born: ['pay -> db (pay/p.ts -> db/d.ts)', 'web -> db (web/a.ts -> db/d.ts, web/b.ts -> db/d.ts)'],
      gone: ['pay -> stripe (pay/p.ts -> stripe)', 'web -> pay (web/a.ts -> pay/p.ts)'],
    },
  );
});

test('a new import between two boxes already joined changes no arrow, and neither does one inside a box', () => {
  assert.deepEqual(boxDiff(graph('web/a.ts -> db/d.ts'), graph('web/a.ts -> db/d.ts', 'web/b.ts -> db/d.ts', 'web/a.ts -> web/b.ts')), { born: [], gone: [] });
  assert.deepEqual(boxDiff(graph('web/a.ts -> db/d.ts', 'web/a.ts -> db/e.ts'), graph('web/a.ts -> db/d.ts')), { born: [], gone: [] });
});

test('🚨 moving a file to another box, its imports untouched, joins and parts no boxes', () => {
  assert.deepEqual(boxDiff(graph('web/a.ts -> db/d.ts'), graph('pay/a.ts -> db/d.ts'), { 'web/a.ts': 'pay/a.ts' }), { born: [], gone: [] });
});

test('🚨 a file moved to another box with its import changed shows no arrow that neither picture had', () => {
  // renaming the base first would draw db -> pay as gone, though no map ever held that arrow
  assert.deepEqual(
    boxDiff(graph('web/a.ts -> pay/p.ts'), graph('db/a.ts -> web/w.ts'), { 'web/a.ts': 'db/a.ts' }),
    { born: ['db -> web (db/a.ts -> web/w.ts)'], gone: ['web -> pay (web/a.ts -> pay/p.ts)'] },
  );
});

test('a file drawn as its own box keeps its arrows when it is renamed', () => {
  const open = { ...model, groups: [{ ...boxes[0], children: [{ id: 'ui', name: 'UI', paths: ['web/ui/**'] }] }, boxes[1], boxes[2]] };
  assert.deepEqual(boxDiff(graph('web/a.ts -> db/d.ts'), graph('web/b.ts -> db/d.ts', 'web/b.ts -> pay/p.ts'), { 'web/a.ts': 'web/b.ts' }, { model: open, open: ['web'] }), {
    born: ['file:web/b.ts -> pay (web/b.ts -> pay/p.ts)'], gone: [],
  });
});

test('🚨 a file only the base had is judged by its group: a quiet one draws nothing', () => {
  const quiet = { ...model, groups: [boxes[0], { ...boxes[1], quiet: true }, boxes[2]] };
  assert.deepEqual(boxDiff(graph('web/a.ts -> pay/old.ts', 'pay/old.ts -> db/d.ts'), graph('web/a.ts -> web/b.ts'), {}, { model: quiet }), { born: [], gone: [] });
});

test('overlay marks the arrow that came, adds the one that went and its box, and leaves a written link alone', () => {
  const linked = { ...model, links: [{ from: 'web', to: 'pay', label: 'HTTPS' }] };
  const head = withFiles(graph('web/a.ts -> db/d.ts', 'web/a.ts -> pay/p.ts'));
  const view = buildView(linked, head);
  const dep = (from, to) => ({ from, to, deps: [{ from: `${from}/x.ts`, to: `${to}/y.ts` }] });
  const before = structuredClone(view.edges);
  const drawn = overlayDeps(view, { born: [dep('web', 'db'), dep('web', 'pay')], gone: [dep('db', 'stripe')] });
  assert.deepEqual(drawn.edges.map((e) => [e.from, e.to, e.label, e.change]), [
    ['web', 'db', undefined, 'born'], ['web', 'pay', 'HTTPS', undefined], ['web', 'pay', undefined, 'born'], ['db', 'stripe', undefined, 'gone'],
  ]);
  assert.deepEqual(drawn.edges[0].deps, [{ from: 'web/x.ts', to: 'db/y.ts' }]);
  assert.ok(drawn.nodes.includes('stripe') && !view.nodes.includes('stripe'));
  assert.deepEqual(view.edges, before);
});
