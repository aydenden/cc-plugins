import assert from 'node:assert/strict';
import test from 'node:test';

import { query } from '../lib/query.mjs';

const graphOf = (pairs, extra = []) => {
  const edges = pairs.map(([from, to]) => ({ from, to, kind: 'import' }));
  const files = [...new Set([...edges.flatMap((e) => [e.from, e.to]), ...extra])];
  return { files, edges, externals: {}, langs: {} };
};
const arrows = (g) => g.edges.map((e) => `${e.from} -> ${e.to}`).sort();

test('--prefix keeps files under the prefixes and --exclude drops matches, with the edges between what is left', () => {
  const g = graphOf([
    ['src/app/main.ts', 'src/lib/util.ts'],
    ['src/app/main.ts', 'test/main.test.ts'],
    ['src/lib/util.ts', 'src/lib/util.spec.ts'],
    ['tools/gen.py', 'src/lib/util.ts'],
  ]);
  const q = query(g, { prefix: ['src/'], exclude: '\\.spec\\.' });
  assert.deepEqual([...q.files].sort(), ['src/app/main.ts', 'src/lib/util.ts']);
  assert.deepEqual(arrows(q), ['src/app/main.ts -> src/lib/util.ts']);
});

test('outside packages keep only the users the filters leave, and a package with none goes', () => {
  const g = { ...graphOf([['web/a.ts', 'db/q.ts']]), externals: { stripe: ['web/a.ts'], pg: ['db/q.ts', 'web/a.ts'] } };
  assert.deepEqual(query(g, { prefix: ['db/'] }).externals, { pg: ['db/q.ts'] });
  assert.deepEqual(query(g, { reaches: 'db/' }).externals, g.externals);
});

test('with links joined, a call reaches the file serving it and --focus walks across that link; --kinds keeps only the kinds named', () => {
  const g = {
    ...graphOf([['web/page.ts', 'web/api.ts'], ['srv/app.ts', 'srv/db.ts']]),
    links: [
      { from: 'web/api.ts', to: 'srv/app.ts', kind: 'http', key: 'GET /users', conf: 'fact', lines: [3, 7] },
      { from: 'web/store.ts', to: 'web/page.ts', kind: 'state', key: 'user', conf: 'inferred', lines: [1, 2] },
    ],
  };
  g.files.push('web/store.ts');
  const kinds = (q) => q.edges.map((e) => `${e.from} -> ${e.to} ${e.kind}`).sort();

  assert.deepEqual(kinds(query(g)), ['srv/app.ts -> srv/db.ts import', 'web/page.ts -> web/api.ts import']);
  const joined = query(g, { joinLinks: true });
  assert.deepEqual(kinds(joined), [
    'srv/app.ts -> srv/db.ts import', 'web/api.ts -> srv/app.ts http', 'web/page.ts -> web/api.ts import', 'web/store.ts -> web/page.ts state',
  ]);
  assert.deepEqual(joined.edges.find((e) => e.kind === 'http'), { from: 'web/api.ts', to: 'srv/app.ts', kind: 'http', key: 'GET /users', conf: 'fact', lines: [3, 7] });
  assert.deepEqual([...query(g, { joinLinks: true, focus: '^srv/app', depth: 1 }).files].sort(), ['srv/app.ts', 'srv/db.ts', 'web/api.ts']);
  assert.deepEqual(kinds(query(g, { joinLinks: true, kinds: ['http'] })), ['web/api.ts -> srv/app.ts http']);
  assert.deepEqual(kinds(query(g, { joinLinks: true, kinds: ['import'] })), ['srv/app.ts -> srv/db.ts import', 'web/page.ts -> web/api.ts import']);
});

test('--kinds import keeps every dependency edge — template and partial too', () => {
  const g = { files: ['a.ts', 'a.html', 'P1.cs', 'P2.cs'], edges: [{ from: 'a.ts', to: 'a.html', kind: 'template' }, { from: 'P1.cs', to: 'P2.cs', kind: 'partial' }], links: [] };
  assert.equal(query(g, { joinLinks: true, kinds: ['import'] }).edges.length, 2);
  assert.equal(query(g, { joinLinks: true, kinds: ['http'] }).edges.length, 0);
});

test('--lang keeps files of the languages extract names in `langs`', () => {
  const g = graphOf([['web/App.tsx', 'web/api.ts'], ['web/api.ts', 'svc/handler.py'], ['svc/handler.py', 'svc/db.py']]);
  assert.deepEqual(arrows(query(g, { lang: ['py'] })), ['svc/handler.py -> svc/db.py']);
  assert.deepEqual(arrows(query(g, { lang: ['js'] })), ['web/App.tsx -> web/api.ts']);
});

test('--focus keeps the matching files and their neighbours up to --depth hops, either direction', () => {
  // a -> b -> c -> d, and e -> c
  const g = graphOf([['a.ts', 'b.ts'], ['b.ts', 'c.ts'], ['c.ts', 'd.ts'], ['e.ts', 'c.ts']], ['lonely.ts']);
  assert.deepEqual([...query(g, { focus: '^c\\.ts$' }).files].sort(), ['b.ts', 'c.ts', 'd.ts', 'e.ts']);
  assert.deepEqual([...query(g, { focus: '^c\\.ts$', depth: 2 }).files].sort(), ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts']);
  assert.deepEqual(query(g, { focus: '^c\\.ts$', depth: 0 }).files, ['c.ts']);
});

test('--focus drops edges between files of the outermost hop, so the result shows how the focus connects', () => {
  const g = graphOf([['a.ts', 'f.ts'], ['f.ts', 'b.ts'], ['a.ts', 'b.ts'], ['b.ts', 'c.ts']]);
  assert.deepEqual(arrows(query(g, { focus: '^f\\.ts$' })), ['a.ts -> f.ts', 'f.ts -> b.ts']);
  assert.deepEqual(arrows(query(g, { focus: '^f\\.ts$', depth: 2 })), ['a.ts -> b.ts', 'a.ts -> f.ts', 'b.ts -> c.ts', 'f.ts -> b.ts']);
});

test('--collapse N folds files into their first N folders, merging edges and dropping those inside a folder', () => {
  const g = graphOf([
    ['src/app/main.ts', 'src/lib/util.ts'],
    ['src/app/page.ts', 'src/lib/fmt.ts'],
    ['src/app/main.ts', 'src/app/page.ts'],
    ['src/lib/util.ts', 'root.ts'],
  ]);
  const q = query(g, { collapse: '2' });
  assert.deepEqual([...q.files].sort(), ['root.ts', 'src/app/', 'src/lib/']);
  assert.deepEqual(q.edges.map((e) => [e.from, e.to, e.count]).sort(), [['src/app/', 'src/lib/', 2], ['src/lib/', 'root.ts', 1]]);
  assert.deepEqual(q.members['src/lib/'].sort(), ['src/lib/fmt.ts', 'src/lib/util.ts']);
  assert.deepEqual(q.members['root.ts'], ['root.ts']);
});

test('--collapse with a pattern folds each file into the part of its path the pattern matches', () => {
  const g = graphOf([['packages/ui/src/button.ts', 'packages/core/src/a.ts'], ['apps/web/main.ts', 'packages/ui/src/index.ts']]);
  const q = query(g, { collapse: '^packages/[^/]+/' });
  assert.deepEqual([...q.files].sort(), ['apps/web/main.ts', 'packages/core/', 'packages/ui/']);
  assert.deepEqual(arrows(q), ['apps/web/main.ts -> packages/ui/', 'packages/ui/ -> packages/core/']);
});

test('files named in `unfolded` stay themselves when the rest collapse', () => {
  const g = graphOf([['app/a.ts', 'core/b.ts'], ['core/c.ts', 'core/b.ts']]);
  const q = query(g, { collapse: '1', unfolded: ['core/b.ts'] });
  assert.deepEqual(arrows(q), ['app/ -> core/b.ts', 'core/ -> core/b.ts']);
});

test('--fold-barrels sends each edge into a barrel on to the files its imported names come from, and drops the barrel', () => {
  // side.ts names nothing, so it reaches everything the barrel passes on
  const g = {
    files: ['app/page.ts', 'app/side.ts', 'ui/index.ts', 'ui/button.ts', 'ui/card.ts'],
    edges: [
      { from: 'app/page.ts', to: 'ui/index.ts', kind: 'import', via: ['ui/button.ts'] },
      { from: 'app/side.ts', to: 'ui/index.ts', kind: 'import' },
      { from: 'app/page.ts', to: 'ui/button.ts', kind: 'import' },
      { from: 'ui/index.ts', to: 'ui/button.ts', kind: 'import' },
      { from: 'ui/index.ts', to: 'ui/card.ts', kind: 'import' },
    ],
    barrels: { 'ui/index.ts': ['ui/button.ts', 'ui/card.ts'] },
  };
  const q = query(g, { foldBarrels: true });
  assert.deepEqual([...q.files].sort(), ['app/page.ts', 'app/side.ts', 'ui/button.ts', 'ui/card.ts']);
  assert.deepEqual(arrows(q), ['app/page.ts -> ui/button.ts', 'app/side.ts -> ui/button.ts', 'app/side.ts -> ui/card.ts']);
  assert.deepEqual(arrows(query(g)), arrows(g));
});

test('--reaches keeps the matching files and every file that depends on them, however far', () => {
  const g = graphOf([['a.ts', 'b.ts'], ['b.ts', 'c.ts'], ['c.ts', 'd.ts'], ['e.ts', 'd.ts']]);
  const q = query(g, { reaches: '^c\\.ts$' });
  assert.deepEqual([...q.files].sort(), ['a.ts', 'b.ts', 'c.ts']);
  assert.deepEqual(arrows(q), ['a.ts -> b.ts', 'b.ts -> c.ts']);
});
