import assert from 'node:assert/strict';
import test from 'node:test';

import { skeletonOf } from '../lib/skeleton.mjs';

const http = { from: 'web/api.ts', to: 'srv/app.ts', kind: 'http', key: 'GET /api/users', conf: 'fact', lines: [1, 3] };
const table = { from: 'srv/db.ts', to: 'srv/user.entity.ts', kind: 'table', key: 'users', conf: 'inferred', lines: [2, 5] };
const view = {
  files: ['web/page.ts', 'web/api.ts', 'srv/app.ts', 'srv/db.ts', 'srv/user.entity.ts', 'other/x.ts'],
  edges: [
    { from: 'web/page.ts', to: 'web/api.ts', kind: 'import' },
    http,
    { from: 'srv/app.ts', to: 'srv/db.ts', kind: 'import' },
    table,
    { from: 'other/x.ts', to: 'srv/app.ts', kind: 'http', key: 'POST /api/users', conf: 'fact', lines: [9, 9] },
  ],
};
const groupOf = (f) => ({ id: f.split('/')[0], name: f.startsWith('web/') ? 'Web app' : 'Server' });

test('a skeleton has one region per group the walk from a file reaches, and a send and a receive event per key that crosses', () => {
  const s = skeletonOf(view, 'web/page.ts', { groupOf, depth: 4 });
  assert.deepEqual(s.regions.map((r) => [r.id, r.name, r.events.map((e) => e.type)]), [
    ['web', 'Web app', ['SEND_HTTP_GET_API_USERS']],
    ['srv', 'Server', ['RECEIVE_HTTP_GET_API_USERS', 'SEND_TABLE_USERS', 'RECEIVE_TABLE_USERS']],
  ]);
  assert.deepEqual(s.regions[1].events[0], { type: 'RECEIVE_HTTP_GET_API_USERS', kind: 'http', key: 'GET /api/users', places: [{ at: 'srv/app.ts:3', conf: 'fact' }] });
});

test('the walk follows edge direction and stops after --depth hops, 3 by default', () => {
  assert.deepEqual(skeletonOf(view, 'web/page.ts', { groupOf }).regions.flatMap((r) => r.events.map((e) => e.type)),
    ['SEND_HTTP_GET_API_USERS', 'RECEIVE_HTTP_GET_API_USERS']);
  assert.deepEqual(skeletonOf(view, 'web/page.ts', { groupOf, depth: 1 }).regions, []);
  assert.deepEqual(skeletonOf(view, 'srv/db.ts', { groupOf }).regions.flatMap((r) => r.events.map((e) => e.type)),
    ['SEND_TABLE_USERS', 'RECEIVE_TABLE_USERS']);
});

test('the text is a model file: parallel regions, each event beside where the code does it, rules left empty for a source outside the code', () => {
  const { text } = skeletonOf(view, 'web/page.ts', {
    groupOf, depth: 4, header: 'code-map@1 skeleton --from web/page.ts', unresolved: [{ file: 'srv/app.ts', line: 7, kind: 'http', why: 'env-missing' }, { file: 'other/x.ts', line: 1, kind: 'http', why: 'dynamic-key' }],
  });
  assert.match(text, /^\/\/ code-map@1 skeleton --from web\/page\.ts$/m);
  assert.match(text, /type: 'parallel'/);
  assert.match(text, /web: \{ \/\/ Web app/);
  assert.match(text, /SEND_HTTP_GET_API_USERS: \{\}, \/\/ web\/api\.ts:1 http GET \/api\/users$/m);
  assert.match(text, /SEND_TABLE_USERS: \{\}, \/\/ srv\/db\.ts:2 table users \(inferred\)$/m);
  assert.match(text, /invariants: \{\s*\/\/[^\n]*not from the code/);
  // one idle state per region cannot move, so a deadlock check would only report the skeleton itself
  assert.match(text, /checkDeadlock: false, \/\/ [^\n]*once/);
  assert.match(text, /srv\/app\.ts:7 http env-missing/);
  assert.doesNotMatch(text, /other\/x\.ts:1/);
});

const state = (from, to, key = 'query/todos', more = {}) => ({ from, to, kind: 'state', key, conf: 'fact', lines: [1, 2], ...more });
const typesOf = (s) => s.regions.map((r) => [r.id, r.events.map((e) => e.type)]);

test('a key several files write and several read is one event at each end, beside every place it stands for', () => {
  const links = ['a', 'b'].flatMap((w) => ['x', 'y', 'z'].map((r) => state(`web/${w}.ts`, `web/${r}.ts`)));
  const edges = [{ from: 'web/p.ts', to: 'web/a.ts', kind: 'import' }, { from: 'web/p.ts', to: 'web/b.ts', kind: 'import' }, ...links];
  const s = skeletonOf({ edges }, 'web/p.ts', { groupOf });
  assert.deepEqual(typesOf(s), [['web', ['SEND_STATE_QUERY_TODOS', 'RECEIVE_STATE_QUERY_TODOS']]]);
  assert.match(s.text, /SEND_STATE_QUERY_TODOS: \{\}, \/\/ web\/a\.ts:1 state query\/todos\n +\/\/ also web\/b\.ts:1\n/);
  assert.match(s.text, /RECEIVE_STATE_QUERY_TODOS: \{\}, \/\/ web\/x\.ts:2 state query\/todos\n +\/\/ also web\/y\.ts:2\n +\/\/ also web\/z\.ts:2\n/);
});

test('🚨 regions that hear one key do so by events of their own: one name in two regions would arrive in both at once', () => {
  const edges = [state('web/a.ts', 'srv/x.ts'), state('web/a.ts', 'jobs/y.ts')];
  const s = skeletonOf({ edges }, 'web/a.ts', { groupOf: (f) => ({ id: f.split('/')[0], name: f }) });
  assert.deepEqual(typesOf(s), [['web', ['SEND_STATE_QUERY_TODOS']], ['srv', ['RECEIVE_STATE_QUERY_TODOS__SRV']], ['jobs', ['RECEIVE_STATE_QUERY_TODOS__JOBS']]]);
});

test('regions whose names have no letter an event can take are told apart by a number', () => {
  const edges = [state('web/a.ts', '화면/x.ts'), state('web/a.ts', '서버/y.ts')];
  const s = skeletonOf({ edges }, 'web/a.ts', { groupOf: (f) => ({ id: f.split('/')[0], name: f }) });
  assert.deepEqual(typesOf(s).slice(1).map(([, e]) => e), [['RECEIVE_STATE_QUERY_TODOS__1'], ['RECEIVE_STATE_QUERY_TODOS__2']]);
});

test('two keys an event name cannot tell apart are numbered, the same at both ends', () => {
  const edges = [state('web/a.ts', 'srv/x.ts', 'query/to-do'), state('web/a.ts', 'srv/y.ts', 'query/to_do')];
  assert.deepEqual(typesOf(skeletonOf({ edges }, 'web/a.ts', { groupOf })), [
    ['web', ['SEND_STATE_QUERY_TO_DO', 'SEND_STATE_QUERY_TO_DO_2']], ['srv', ['RECEIVE_STATE_QUERY_TO_DO', 'RECEIVE_STATE_QUERY_TO_DO_2']],
  ]);
});

test('a place is inferred only while no link to it is a fact, and a pack of this machine is marked', () => {
  const edges = [state('web/a.ts', 'srv/x.ts', 'query/todos', { conf: 'inferred', by: 'mine' }), state('web/a.ts', 'srv/y.ts')];
  const { text } = skeletonOf({ edges }, 'web/a.ts', { groupOf });
  assert.match(text, /SEND_STATE_QUERY_TODOS: \{\}, \/\/ web\/a\.ts:1 state query\/todos \*\n/);
  assert.match(text, /\/\/ srv\/x\.ts:2 state query\/todos \* \(inferred\)\n +\/\/ also srv\/y\.ts:2\n/);
});

test('an injected class is walked through, and is no message of the flow', () => {
  const wired = { files: ['web/a.java', 'web/impl.java', 'srv/user.java'], edges: [
    { from: 'web/a.java', to: 'web/impl.java', kind: 'di', key: 'Users', conf: 'fact', lines: [3, 5] },
    { from: 'web/impl.java', to: 'srv/user.java', kind: 'table', key: 'users', conf: 'fact', lines: [2, 5] },
  ] };
  assert.deepEqual(skeletonOf(wired, 'web/a.java', { groupOf }).regions.flatMap((r) => r.events.map((e) => e.type)), ['SEND_TABLE_USERS', 'RECEIVE_TABLE_USERS']);
});
