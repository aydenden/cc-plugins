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

test('a skeleton has one region per group the walk from a file reaches, and a send and a receive event per link it crosses', () => {
  const s = skeletonOf(view, 'web/page.ts', { groupOf, depth: 4 });
  assert.deepEqual(s.regions.map((r) => [r.id, r.name, r.events.map((e) => e.type)]), [
    ['web', 'Web app', ['SEND_HTTP_GET_API_USERS']],
    ['srv', 'Server', ['RECEIVE_HTTP_GET_API_USERS', 'SEND_TABLE_USERS', 'RECEIVE_TABLE_USERS']],
  ]);
  assert.deepEqual(s.regions[1].events[0], { type: 'RECEIVE_HTTP_GET_API_USERS', at: 'srv/app.ts:3', kind: 'http', key: 'GET /api/users', conf: 'fact' });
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

test('two links that would share an event name keep apart by a number', () => {
  const twice = { files: ['a.ts', 'b.ts', 'c.ts'], edges: [
    { from: 'a.ts', to: 'b.ts', kind: 'http', key: 'GET /x', conf: 'fact', lines: [1, 1], ambiguous: true },
    { from: 'a.ts', to: 'c.ts', kind: 'http', key: 'GET /x', conf: 'fact', lines: [1, 1], ambiguous: true },
  ] };
  const one = () => ({ id: 'app', name: 'App' });
  assert.deepEqual(skeletonOf(twice, 'a.ts', { groupOf: one }).regions[0].events.map((e) => e.type),
    ['SEND_HTTP_GET_X', 'RECEIVE_HTTP_GET_X', 'SEND_HTTP_GET_X_2', 'RECEIVE_HTTP_GET_X_2']);
});

test('an injected class is walked through, and is no message of the flow', () => {
  const wired = { files: ['web/a.java', 'web/impl.java', 'srv/user.java'], edges: [
    { from: 'web/a.java', to: 'web/impl.java', kind: 'di', key: 'Users', conf: 'fact', lines: [3, 5] },
    { from: 'web/impl.java', to: 'srv/user.java', kind: 'table', key: 'users', conf: 'fact', lines: [2, 5] },
  ] };
  assert.deepEqual(skeletonOf(wired, 'web/a.java', { groupOf }).regions.flatMap((r) => r.events.map((e) => e.type)), ['SEND_TABLE_USERS', 'RECEIVE_TABLE_USERS']);
});
