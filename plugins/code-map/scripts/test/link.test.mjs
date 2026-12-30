import assert from 'node:assert/strict';
import test from 'node:test';

import { link } from '../lib/link.mjs';

const lit = (s) => ({ lit: s });
const point = (over) => ({ conf: 'fact', line: 1, rule: 'test', ...over });
const arrows = (r) => r.links.map((l) => `${l.from.file} -> ${l.to.file} ${l.kind} ${l.key} ${l.conf}`).sort();

test('an HTTP call joins the route serving the same method and path; the link is as sure as its weaker end', () => {
  const r = link([
    point({ kind: 'http', role: 'call', method: 'get', parts: [lit('/api/users')], file: 'web/users.ts', conf: 'inferred' }),
    point({ kind: 'http', role: 'serve', method: 'GET', parts: [lit('api/users/')], file: 'srv/users.js' }),
    point({ kind: 'http', role: 'serve', method: 'POST', parts: [lit('/api/users')], file: 'srv/create.js' }),
  ]);
  assert.deepEqual(arrows(r), ['web/users.ts -> srv/users.js http GET /api/users inferred']);
  assert.deepEqual(r.unresolved, []);
});

test('a name key under an empty prefix and a mount joins with one separator: a nested procedure is reached by its full path', () => {
  const r = link([
    point({ kind: 'rpc', role: 'prefix', id: 'srv/root.ts#appRouter', parts: [], file: 'srv/root.ts' }),
    point({ kind: 'rpc', role: 'mount', onto: 'srv/user.ts#userRouter', base: 'srv/root.ts#appRouter', parts: [lit('user')], file: 'srv/root.ts' }),
    point({ kind: 'rpc', role: 'prefix', id: 'srv/user.ts#userRouter', parts: [], file: 'srv/user.ts' }),
    point({ kind: 'rpc', role: 'serve', base: 'srv/user.ts#userRouter', parts: [lit('get')], file: 'srv/user.ts' }),
    point({ kind: 'rpc', role: 'call', parts: [lit('user/get')], file: 'web/a.ts' }),
  ]);
  assert.deepEqual(arrows(r), ['web/a.ts -> srv/user.ts rpc user/get fact']);
});

test('path parameters written any way are one parameter, and a literal segment of a call fills a route parameter', () => {
  const r = link([
    point({ kind: 'http', role: 'call', method: 'GET', parts: [lit('/users/'), { param: 'id' }, lit('/posts')], file: 'web/a.ts' }),
    point({ kind: 'http', role: 'call', method: 'GET', parts: [lit('/users/42/posts')], file: 'web/b.ts' }),
    point({ kind: 'http', role: 'call', method: 'DELETE', parts: [lit('/users/7')], file: 'web/c.ts' }),
    point({ kind: 'http', role: 'serve', method: 'GET', parts: [lit('/users/{userId}/posts')], file: 'srv/Posts.cs' }),
    point({ kind: 'http', role: 'serve', method: '*', parts: [lit('/users/:id')], file: 'srv/any.js' }),
    point({ kind: 'http', role: 'serve', method: 'GET', parts: [lit('/users/[id]/posts')], file: 'app/route.ts' }),
  ]);
  assert.deepEqual(arrows(r), [
    'web/a.ts -> app/route.ts http GET /users/:param/posts fact',
    'web/a.ts -> srv/Posts.cs http GET /users/:param/posts fact',
    'web/b.ts -> app/route.ts http GET /users/:param/posts fact',
    'web/b.ts -> srv/Posts.cs http GET /users/:param/posts fact',
    'web/c.ts -> srv/any.js http * /users/:param fact',
  ]);
});

test('a prefix joins the keys under it — an instance base from the environment, a router mounted under another prefix', () => {
  const r = link([
    point({ kind: 'http', role: 'prefix', id: 'web/api.ts#api', parts: [{ env: 'VITE_API' }, lit('/v1')], file: 'web/api.ts' }),
    point({ kind: 'http', role: 'call', method: 'GET', base: 'web/api.ts#api', parts: [lit('users/'), { param: 'id' }], file: 'web/users.ts' }),
    point({ kind: 'http', role: 'prefix', id: 'srv/users.py#router', mounted: true, parts: [lit('/users')], file: 'srv/users.py' }),
    point({ kind: 'http', role: 'mount', onto: 'srv/users.py#router', parts: [lit('/api')], file: 'srv/main.py' }),
    point({ kind: 'http', role: 'prefix', id: 'srv/main.py#api', parts: [lit('/api')], file: 'srv/main.py' }),
    point({ kind: 'http', role: 'mount', onto: 'srv/users.py#router', base: 'srv/main.py#api', parts: [lit('/v1')], file: 'srv/main.py' }),
    point({ kind: 'http', role: 'serve', method: 'GET', base: 'srv/users.py#router', parts: [lit('/{user_id}')], file: 'srv/users.py' }),
  ], { env: { VITE_API: 'https://example.test/api/' } });
  assert.deepEqual(arrows(r), ['web/users.ts -> srv/users.py http GET /api/v1/users/:param fact']);
});

test('a key that cannot be spelled out is unresolved with the reason, and makes no link', () => {
  const r = link([
    point({ kind: 'http', role: 'call', method: 'GET', base: 'web/gone.ts#api', parts: [lit('/a')], file: 'web/1.ts' }),
    point({ kind: 'http', role: 'call', method: 'GET', parts: [{ env: 'API_URL' }, lit('/a')], file: 'web/2.ts' }),
    point({ kind: 'http', role: 'call', method: 'GET', parts: [{ ref: 'const', name: 'Routes.A' }], file: 'web/3.ts' }),
    point({ kind: 'http', role: 'prefix', id: 'srv/r.js#router', mounted: true, parts: [], file: 'srv/r.js' }),
    point({ kind: 'http', role: 'serve', method: 'GET', base: 'srv/r.js#router', parts: [lit('/a')], file: 'srv/r.js' }),
    point({ kind: 'http', role: 'serve', method: 'GET', parts: [lit('/a')], file: 'srv/a.js' }),
  ]);
  assert.deepEqual(arrows(r), []);
  assert.deepEqual(r.unresolved.map((u) => `${u.point.file} ${u.why}`).sort(), [
    'srv/r.js base-unknown', 'web/1.ts base-unknown', 'web/2.ts env-missing', 'web/3.ts dynamic-key',
  ]);
});

test('a path with no literal segment — a bare parameter route whose prefix was not found, a root — is unresolved, not a route every call reaches', () => {
  const r = link([
    point({ kind: 'http', role: 'call', method: 'GET', parts: [lit('/default')], file: 'web/a.ts', conf: 'inferred' }),
    point({ kind: 'http', role: 'call', method: 'GET', parts: [lit('/')], file: 'web/b.ts' }),
    point({ kind: 'http', role: 'serve', method: 'GET', parts: [lit('/:id')], file: 'srv/x.ts' }),
    point({ kind: 'http', role: 'serve', method: 'GET', parts: [lit('/')], file: 'srv/y.ts' }),
  ]);
  assert.deepEqual(arrows(r), []);
  assert.deepEqual(r.unresolved.map((u) => `${u.point.file} ${u.why}`).sort(), ['srv/x.ts no-literal', 'srv/y.ts no-literal', 'web/b.ts no-literal']);
});

test('an event a runtime gives every object of its kind — a stream closing, a process exiting — joins nothing across files', () => {
  const r = link([
    point({ kind: 'event', role: 'emit', parts: [lit('close')], file: 'a.ts' }),
    point({ kind: 'event', role: 'on', parts: [lit('close')], file: 'b.ts' }),
    point({ kind: 'event', role: 'on', parts: [lit('error')], file: 'b.ts' }),
    point({ kind: 'event', role: 'emit', parts: [lit('error')], file: 'c.ts' }),
    point({ kind: 'event', role: 'emit', parts: [lit('order:placed')], file: 'a.ts' }),
    point({ kind: 'event', role: 'on', parts: [lit('order:placed')], file: 'b.ts' }),
  ]);
  assert.deepEqual(arrows(r), ['a.ts -> b.ts event order:placed fact']);
  assert.deepEqual(r.unresolved, []);
});

test('events and RPC procedures join by exact name; a name with a substituted piece is a dynamic key', () => {
  const r = link([
    point({ kind: 'event', role: 'emit', parts: [lit('chat:message')], file: 'web/chat.ts' }),
    point({ kind: 'event', role: 'on', parts: [lit('chat:message')], file: 'srv/chat.js' }),
    point({ kind: 'event', role: 'on', parts: [lit('chat:Message')], file: 'srv/other.js' }),
    point({ kind: 'event', role: 'emit', parts: [lit('room:'), { param: 'id' }], file: 'web/room.ts' }),
    point({ kind: 'rpc', role: 'call', parts: [lit('user.byId')], file: 'web/user.ts' }),
    point({ kind: 'rpc', role: 'serve', parts: [lit('user.byId')], file: 'srv/router.ts' }),
  ]);
  assert.deepEqual(arrows(r), [
    'web/chat.ts -> srv/chat.js event chat:message fact',
    'web/user.ts -> srv/router.ts rpc user.byId fact',
  ]);
  assert.deepEqual(r.unresolved.map((u) => `${u.point.file} ${u.why}`), ['web/room.ts dynamic-key']);
});

test('files mapping one table join each other, an explicit table name overriding the convention for its entity', () => {
  const r = link([
    point({ kind: 'table', role: 'map', entity: 'User', parts: [lit('Users')], file: 'srv/AppDb.cs', conf: 'inferred' }),
    point({ kind: 'table', role: 'map', entity: 'User', parts: [lit('app_users')], file: 'srv/User.cs' }),
    point({ kind: 'table', role: 'map', parts: [lit('APP_USERS')], file: 'jobs/models.py' }),
    point({ kind: 'table', role: 'map', entity: 'Order', parts: [lit('Orders')], file: 'srv/AppDb.cs', conf: 'inferred' }),
  ]);
  assert.deepEqual(arrows(r), [
    'jobs/models.py -> srv/AppDb.cs table app_users fact',
    'jobs/models.py -> srv/User.cs table app_users fact',
    'srv/AppDb.cs -> srv/User.cs table app_users fact',
  ]);
});

test('a state key written joins its readers; a prefix write reaches every key under it unless it asks for exact', () => {
  const r = link([
    point({ kind: 'state', role: 'write', match: 'prefix', parts: [lit('todos')], file: 'web/add.ts' }),
    point({ kind: 'state', role: 'write', parts: [lit('todos')], file: 'web/clear.ts' }),
    point({ kind: 'state', role: 'write', parts: [lit('todos/'), { param: 'id' }], file: 'web/edit.ts' }),
    point({ kind: 'state', role: 'read', parts: [lit('todos')], file: 'web/List.tsx' }),
    point({ kind: 'state', role: 'read', parts: [lit('todos/'), { param: 'id' }], file: 'web/Item.tsx' }),
    point({ kind: 'state', role: 'read', parts: [lit('todosArchive')], file: 'web/Archive.tsx' }),
  ]);
  assert.deepEqual(arrows(r), [
    'web/add.ts -> web/Item.tsx state todos/:param fact',
    'web/add.ts -> web/List.tsx state todos fact',
    'web/clear.ts -> web/List.tsx state todos fact',
    'web/edit.ts -> web/Item.tsx state todos/:param fact',
  ]);
});

test('a write that names an id is also the prefix of the points based on it: an async thunk reaches the cases handling its outcomes', () => {
  const r = link([
    point({ kind: 'state', role: 'write', match: 'prefix', id: 'web/thunks.ts#fetchUser', parts: [lit('action/users/fetch')], file: 'web/thunks.ts' }),
    point({ kind: 'state', role: 'read', base: 'web/thunks.ts#fetchUser', parts: [lit('fulfilled')], file: 'web/usersSlice.ts' }),
    point({ kind: 'state', role: 'prefix', id: 'web/actions.ts#load', parts: [lit('action/[Users] Load')], file: 'web/actions.ts' }),
    point({ kind: 'state', role: 'write', match: 'prefix', base: 'web/actions.ts#load', parts: [], file: 'web/page.ts' }),
    point({ kind: 'state', role: 'read', base: 'web/actions.ts#load', parts: [], file: 'web/reducer.ts' }),
  ]);
  assert.deepEqual(arrows(r), [
    'web/page.ts -> web/reducer.ts state action/[Users] Load fact',
    'web/thunks.ts -> web/usersSlice.ts state action/users/fetch/fulfilled fact',
  ]);
});

test('a kind is complete — an absence may be claimed — only when no file went unread, no key unresolved and no escape was seen', () => {
  const r = link([
    point({ kind: 'http', role: 'serve', method: 'GET', parts: [lit('/a')], file: 'srv/a.js' }),
    point({ kind: 'http', role: 'call', method: 'GET', parts: [{ ref: 'const', name: 'URL' }], file: 'web/a.ts' }),
    point({ kind: 'table', role: 'map', parts: [lit('orders')], file: 'srv/Order.cs' }),
    point({ kind: 'table', role: 'escape', parts: [lit('FromSqlRaw')], file: 'srv/Report.cs' }),
    point({ kind: 'event', role: 'emit', parts: [lit('ping')], file: 'web/b.ts' }),
  ], { unread: [{ file: 'srv/old.rb', kinds: ['http'] }] });
  assert.deepEqual(r.coverage.http, { complete: false, gaps: [{ file: 'srv/old.rb', why: 'unread' }, { file: 'web/a.ts', why: 'dynamic-key' }] });
  assert.deepEqual(r.coverage.table, { complete: false, gaps: [{ file: 'srv/Report.cs', why: 'escape', what: 'FromSqlRaw' }] });
  assert.deepEqual(r.coverage.event, { complete: true, gaps: [] });
  assert.deepEqual(Object.keys(r.coverage), ['http', 'rpc', 'event', 'table', 'state']);
});

test('a call reaching routes in several files keeps every candidate, each marked ambiguous', () => {
  const r = link([
    point({ kind: 'http', role: 'call', method: 'GET', parts: [lit('/a')], file: 'web/a.ts' }),
    point({ kind: 'http', role: 'call', method: 'GET', parts: [lit('/b')], file: 'web/b.ts' }),
    point({ kind: 'http', role: 'serve', method: 'GET', parts: [lit('/a')], file: 'srv/v1.js' }),
    point({ kind: 'http', role: 'serve', method: 'GET', parts: [lit('/a')], file: 'srv/v2.js' }),
    point({ kind: 'http', role: 'serve', method: 'GET', parts: [lit('/b')], file: 'srv/v1.js' }),
  ]);
  assert.deepEqual(r.links.map((l) => `${l.from.file} -> ${l.to.file}${l.ambiguous ? ' ambiguous' : ''}`).sort(), [
    'web/a.ts -> srv/v1.js ambiguous', 'web/a.ts -> srv/v2.js ambiguous', 'web/b.ts -> srv/v1.js',
  ]);
});

test('an exact route wins over a parameter route for the same call', () => {
  const r = link([
    point({ kind: 'http', role: 'call', method: 'GET', parts: [lit('/users/me')], file: 'web/a.ts' }),
    point({ kind: 'http', role: 'serve', method: 'GET', parts: [lit('/users/me')], file: 'srv/me.js' }),
    point({ kind: 'http', role: 'serve', method: 'GET', parts: [lit('/users/:id')], file: 'srv/one.js' }),
  ]);
  assert.deepEqual(arrows(r), ['web/a.ts -> srv/me.js http GET /users/me fact']);
});

test('two ways one line writes a URL, to one route, are one link, as sure as the surer; another line is another link', () => {
  const query = { param: 'query' };
  const call = (over) => point({ kind: 'http', role: 'call', method: 'GET', file: 'web/a.ts', ...over });
  const r = link([
    call({ parts: [lit('/users/count')], conf: 'inferred' }), call({ parts: [lit('/users/count'), query] }), call({ parts: [lit('/users/count')], line: 9 }),
    point({ kind: 'http', role: 'serve', method: 'GET', parts: [lit('/users/count')], file: 'srv/count.js' }),
  ]);
  assert.deepEqual(r.links.map((l) => [l.from.line, l.to.line, l.key, l.conf]), [[1, 1, 'GET /users/count', 'fact'], [9, 1, 'GET /users/count', 'fact']]);
});

const HOLE = { param: 'value' };
const cells = (role, file, ...parts) => point({ kind: 'state', role, compare: 'cells', parts: parts.map((p) => (typeof p === 'string' ? lit(p) : p)), file });
const unheard = (points, opts) => link(points, opts).unheard.map((u) => `${u.point.file} ${u.key}`);

test('a state key written that no read has is unheard; one whose read may be the same but for a value not known is not', () => {
  const reads = [cells('read', 'web/item.ts', 'q/todos/', HOLE, '/', HOLE), cells('read', 'web/any.ts', 'q/lists/', HOLE, '/all')];
  assert.deepEqual(unheard([
    ...reads,
    cells('write', 'web/typo.ts', 'q/todo'),
    cells('write', 'web/short.ts', 'q/todos/', HOLE),
    { ...cells('write', 'web/under.ts', 'q/todos/', HOLE), match: 'prefix' },
    { ...cells('write', 'web/open.ts', 'q/lists/open'), match: 'prefix' },
  ]), ['web/typo.ts q/todo', 'web/short.ts q/todos/:param']);
});

test('a key compared whole is unheard only where the text around its values differs: a query string made elsewhere may be the one written', () => {
  const whole = (role, file, ...parts) => ({ ...cells(role, file, ...parts), compare: 'whole' });
  assert.deepEqual(unheard([
    whole('read', 'web/folders.ts', 'swr//api/folders', HOLE),
    whole('read', 'web/may.ts', 'swr//api/folders/permissions?ws=', HOLE),
    whole('write', 'web/add.ts', 'swr//api/folders?ws=', HOLE),
    whole('write', 'web/del.ts', 'swr//api/folder/permissions?ws=', HOLE),
  ]), ['web/del.ts swr/api/folder/permissions?ws=:param']);
});

test('what a test or another app reads does not hear a write, a test\'s own writes are not asked about, and nor are actions and store paths', () => {
  const apps = { sameApp: (a, b) => a.split('/')[0] === b.split('/')[0] };
  assert.deepEqual(unheard([
    cells('read', 'web/a.test.ts', 'q/a'), cells('read', 'admin/a.ts', 'q/a'), cells('write', 'web/a.ts', 'q/a'),
    cells('write', 'web/b.test.ts', 'q/b'),
    { ...cells('write', 'web/c.ts', 'action/c'), compare: 'action' }, { ...cells('write', 'web/d.ts', 'store/d'), compare: 'path' },
  ], apps), ['web/a.ts q/a']);
});
