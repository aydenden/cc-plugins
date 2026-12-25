import assert from 'node:assert/strict';
import test from 'node:test';

import { overlayDeps } from '../lib/compare.mjs';
import { assignFiles, buildView, foldChanges, globRe, groupsWithChanges, validateModel, viewWarnings } from '../lib/model.mjs';
import { renderStates, renderStructure } from '../lib/render.mjs';

const model = {
  name: 'Shelf',
  exclude: ['test/**'],
  groups: [
    { id: 'web', name: 'Website', paths: ['web/**'] },
    {
      id: 'server', name: 'Server', paths: ['server/**'],
      children: [
        { id: 'api', name: 'API', paths: ['server/api/**'] },
        { id: 'rules', name: 'Loan rules', paths: ['server/rules/**'] },
      ],
    },
    { id: 'shared', name: 'Shared', quiet: true, paths: ['lib/**'] },
  ],
  outside: [{ id: 'stripe', name: 'Stripe', packages: ['stripe', '@stripe/*'] }],
  actors: [{ id: 'members', name: 'Members' }],
  links: [{ from: 'members', to: 'web', label: 'HTTPS' }],
};

const graph = {
  files: ['web/page.ts', 'server/api/loans.ts', 'server/rules/can-borrow.ts', 'server/main.ts', 'lib/util.ts', 'test/a.ts', 'misc/x.ts'],
  edges: [
    { from: 'web/page.ts', to: 'server/api/loans.ts' },
    { from: 'server/api/loans.ts', to: 'server/rules/can-borrow.ts' },
    { from: 'server/main.ts', to: 'server/api/loans.ts' },
    { from: 'web/page.ts', to: 'lib/util.ts' },
  ],
  externals: { stripe: ['server/api/loans.ts'], react: ['web/page.ts'] },
};

// --- globRe / validateModel / assignFiles ---

test('globs: ** crosses folders, * stays inside one', () => {
  assert.ok(globRe('src/**').test('src/a/b.ts'));
  assert.ok(globRe('src/*.ts').test('src/a.ts'));
  assert.ok(!globRe('src/*.ts').test('src/a/b.ts'));
  assert.ok(globRe('**/*_test.go').test('pkg/x/a_test.go'));
});

test('validation reports duplicate ids, missing names, empty groups and dangling links together', () => {
  const problems = validateModel({
    groups: [{ id: 'a', name: 'A', paths: ['a/**'] }, { id: 'a', paths: ['b/**'] }, { id: 'c', name: 'C' }],
    links: [{ from: 'a', to: 'zz' }],
  });
  assert.deepEqual(problems.sort(), ['duplicate id "a"', 'group "a": missing name', 'group "c": needs paths or children', 'link a→zz: unknown id "zz"'].sort());
  assert.deepEqual(validateModel(model), []);
});

test('children win over their parent; excluded and unplaced files are reported apart', () => {
  const { owner, unplaced, excluded } = assignFiles(model, graph.files);
  assert.deepEqual(owner.get('server/api/loans.ts'), ['server', 'api']);
  assert.deepEqual(owner.get('server/main.ts'), ['server']);
  assert.deepEqual(unplaced, ['misc/x.ts']);
  assert.deepEqual(excluded, ['test/a.ts']);
});

// --- buildView ---

test('closed groups fold their files; quiet hubs keep a box but lose their arrows; links carry labels', () => {
  const v = buildView(model, graph);
  const edges = v.edges.map((e) => `${e.from}>${e.to}${e.label ? `:${e.label}` : ''}`).sort();
  assert.deepEqual(edges, ['members>web:HTTPS', 'server>stripe', 'web>server']);
  assert.ok(v.nodes.includes('shared'));
  assert.deepEqual(v.unmatchedExternals, { react: 1 });
});

test('opening a group shows its children, and its own fallback files as files', () => {
  const v = buildView(model, graph, { open: ['server'] });
  const edges = v.edges.map((e) => `${e.from}>${e.to}`).sort();
  assert.deepEqual(edges, ['api>rules', 'api>stripe', 'file:server/main.ts>api', 'members>web', 'web>api']);
});

test('🚨 opening an unknown group is an error, not an empty map', () => {
  assert.throws(() => buildView(model, graph, { open: ['nope'] }), /no such group/);
});

test('warnings: unplaced files and a box with no arrows', () => {
  const lonely = { ...model, groups: [...model.groups, { id: 'docs', name: 'Docs', paths: ['misc/**'] }] };
  const w = viewWarnings(buildView(lonely, graph));
  assert.ok(w.some((s) => s.includes('"docs" connects to nothing')));
  assert.ok(viewWarnings(buildView(model, graph)).some((s) => s.includes('1 file(s) unplaced')));
});

test('warnings: a hub is a box tied to every other group box, not one with many outside packages', () => {
  const groups = ['a', 'b', 'c', 'd'].map((id) => ({ id, name: id, paths: [`${id}/**`] }));
  const files = ['a/1.ts', 'b/1.ts', 'c/1.ts', 'd/1.ts'];
  const outside = ['x', 'y', 'z'].map((id) => ({ id, name: id, packages: [id] }));
  const chain = { files, edges: [{ from: 'a/1.ts', to: 'b/1.ts' }, { from: 'b/1.ts', to: 'c/1.ts' }, { from: 'c/1.ts', to: 'd/1.ts' }], externals: { x: ['a/1.ts'], y: ['a/1.ts'], z: ['a/1.ts'] } };
  const w = viewWarnings(buildView({ name: 'glorp', groups, outside }, chain));
  assert.ok(!w.some((s) => s.includes('connects to every other box')), w.join('\n'));

  const star = { files, edges: ['b', 'c', 'd'].map((id) => ({ from: 'a/1.ts', to: `${id}/1.ts` })), externals: {} };
  assert.ok(viewWarnings(buildView({ name: 'glorp', groups }, star)).some((s) => s.includes('"a" connects to every other box')));
});

// --- changes ---

test('changes fold onto visible boxes, deleted files included; unknown paths are listed apart', () => {
  const v = buildView(model, graph);
  const { byNode, outside } = foldChanges(v, [
    { path: 'server/api/loans.ts', status: 'M', add: 3, del: 1 },
    { path: 'server/rules/gone.ts', status: 'D', add: 0, del: 9 },
    { path: 'web/new.ts', status: 'A', add: 5, del: 0 },
    { path: 'elsewhere/z.ts', status: 'M', add: 1, del: 1 },
  ]);
  assert.deepEqual(byNode.get('server'), { files: 2, add: 3, del: 10, added: 0 });
  assert.deepEqual(byNode.get('web'), { files: 1, add: 5, del: 0, added: 1 });
  assert.deepEqual(outside, ['elsewhere/z.ts']);
  assert.deepEqual(groupsWithChanges(model, graph.files, ['server/api/loans.ts', 'web/page.ts']), ['server']);
});

// --- render ---

test('structure renders a flowchart with the system box, actors, outside services, labels and change classes', () => {
  const v = buildView(model, graph);
  const changes = foldChanges(v, [{ path: 'web/new.ts', status: 'A', add: 5, del: 0 }]);
  const text = renderStructure(v, { changes });
  assert.match(text, /^flowchart LR/);
  assert.match(text, /subgraph sys_root\["Shelf"\]/);
  assert.match(text, /x_members\(\["Members"\]\)/);
  assert.match(text, /x_stripe\{\{"Stripe"\}\}/);
  assert.match(text, /x_members -->\|HTTPS\| g_web/);
  assert.match(text, /g_web\["Website \(1\)<br\/>\+5 −0"\]/);
  assert.match(text, /class g_web added/);
  assert.match(text, /class g_shared quiet/);
});

test('🚨 an arrow that came or went is named on the arrow, and its colour lands on that arrow', () => {
  const v = buildView(model, graph, { open: ['server'] });
  const text = renderStructure(overlayDeps(v, {
    born: [{ from: 'api', to: 'rules', deps: [] }],
    gone: [{ from: 'web', to: 'stripe', deps: [] }, { from: 'file:server/old.ts', to: 'rules', deps: [] }],
  }));
  assert.match(text, /g_api ==>\|new\| g_rules/);
  assert.match(text, /g_web -\.->\|gone\| x_stripe/);
  // Mermaid numbers arrows in the order they are written, and linkStyle names them by number
  const arrows = text.split('\n').filter((l) => /(-->|==>|-\.->)/.test(l));
  const styled = (color) => new RegExp(`linkStyle ([\\d,]+) stroke:${color}`).exec(text)[1].split(',').map((i) => arrows[i].trim());
  assert.deepEqual(styled('#2f9e44'), ['g_api ==>|new| g_rules']);
  assert.deepEqual(styled('#e03131'), ['g_web -.->|gone| x_stripe', 'f_server_old_ts -.->|gone| g_rules']);
  // a file only the base had is a box like any other, not a bare id
  assert.match(text, /f_server_old_ts\["old\.ts"\]/);
  assert.doesNotMatch(renderStructure(v), /linkStyle/);
});

test('opened groups render as subgraphs; quotes in names are escaped', () => {
  const m = { ...model, groups: model.groups.map((g) => (g.id === 'web' ? { ...g, name: 'Web "app"' } : g)) };
  const text = renderStructure(buildView(m, graph, { open: ['server'] }));
  assert.match(text, /subgraph g_server\["Server"\]/);
  assert.match(text, /f_server_main_ts\["main.ts"\]/);
  assert.match(text, /Web #quot;app#quot;/);
});

test('states render as stateDiagram-v2 with marks', () => {
  const text = renderStates({
    title: 'Pay',
    states: [{ id: 's0', label: 'Idle' }, { id: 's1', label: 'Paid twice', mark: 'breaks' }, { id: 's2', label: 'Paying', bugPath: true }],
    starts: ['s0'],
    arrows: [{ from: 's0', to: 's2', label: 'you press pay' }, { from: 's2', to: 's1', label: 'the retry fires: again' }],
  });
  assert.match(text, /^---\ntitle: Pay\n---\nstateDiagram-v2/);
  assert.match(text, /\[\*\] --> s0/);
  assert.match(text, /s2 --> s1 : the retry fires  again/);
  assert.match(text, /class s1 breaks/);
  assert.match(text, /class s2 bugPath/);
});
