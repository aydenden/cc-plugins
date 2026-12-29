// What key an expression comes to, followed through the constants and functions of the files it names.
import assert from 'node:assert/strict';
import test from 'node:test';

import { VALUE_FIELDS, VALUE_ROWS } from '../lib/value-packs.mjs';
import { keyReader } from '../lib/values.mjs';

const text = (s) => ({ text: s });
const ref = (s) => ({ ref: s });
const list = (...cells) => ({ list: cells });
const param = (i) => ({ param: i });
const call = (name, ...args) => ({ call: name, ...(args.length && { args }) });

/** `keyOf` of one file declaring these values, without whether a library makes it; `lib.*` comes from a package, any other name from nowhere. */
function reader(values) {
  const names = new Set(Object.keys(values).map((n) => n.split('.')[0]));
  const { keyOf } = keyReader(new Map([['a.ts', values]]), (file, name) => (name.startsWith('lib') ? { outside: true, name: name.slice('lib.'.length) } : names.has(name.split('.')[0]) ? { file: 'a.ts', name } : null));
  return (e) => { const { made, ...key } = keyOf('a.ts', e); return key; };
}
const UNKNOWN = { why: 'dynamic-key' };

test('a cell not known is a parameter, and the rest of the key stays', () => {
  const key = reader({ ROOT: text('todo') });
  assert.deepEqual(key(list(ref('ROOT'), text('list'), null)), { keys: [['todo', 'list', null]] });
  assert.deepEqual(key(list(ref('ROOT'), ref('id'), ref('lib.x'), { obj: { page: text('1') } })), { keys: [['todo', null, null, { object: true }]] });
});

test('a key whose first cell is not known is none', () => {
  const key = reader({ scoped: { fn: [list(param(0), text('a'))] } });
  assert.deepEqual(key(list(ref('id'), text('list'))), UNKNOWN);
  assert.deepEqual(key(ref('nowhere')), UNKNOWN);
  assert.deepEqual(key(call('scoped')), UNKNOWN);
  assert.deepEqual(key(list({ tmpl: [null, '-todo'] })), UNKNOWN);
  assert.deepEqual(key(list()), UNKNOWN);
  assert.deepEqual(key(null), UNKNOWN);
});

test('what a function is called with stands for its parameters', () => {
  const key = reader({ keyOf: { fn: [list(param(0), { any: [param(1), { obj: {} }] })] }, ROOT: text('feed'), byId: { fn: [call('keyOf', ref('ROOT'), param(0))] }, many: { fn: [list(text('m'), { spread: { param: 0, rest: true } })] } });
  assert.deepEqual(key(call('keyOf', text('todo'), text('open'))), { keys: [['todo', null]] }, 'a cell that may be anything is a parameter');
  assert.deepEqual(key(call('byId', null)), { keys: [['feed', null]] }, 'two answers that are one key are one');
  assert.deepEqual(key(call('many', text('a'), text('b'))), { keys: [['m', 'a', 'b']] });
});

test('a factory object whose entries call each other', () => {
  const key = reader({ keys: { obj: { all: list(text('todos')), lists: { fn: [list({ spread: ref('keys.all') }, text('list'))] }, list: { fn: [list({ spread: call('keys.lists') }, param(0))] } }, with: [ref('more')] }, more: { obj: { extra: list(text('x')) } }, 'Kind.Todo': text('todo') });
  assert.deepEqual(key(call('keys.list', ref('id'))), { keys: [['todos', 'list', null]] });
  assert.deepEqual(key(ref('keys.extra')), { keys: [['x']] }, 'spread into it');
  assert.deepEqual(key(list(ref('Kind.Todo'))), { keys: [['todo']] }, 'a member of an enum');
  assert.deepEqual(key(ref('keys.none')), UNKNOWN);
});

test('a fallback in a cell makes no second key', () => {
  const key = reader({});
  assert.deepEqual(key(list(text('todo'), { any: [ref('id'), text('')] })), { keys: [['todo', null]] });
  assert.deepEqual(key(list(text('todo'), { any: [text('open'), text('done')] })), { keys: [['todo', 'open'], ['todo', 'done']], several: true });
});

test('a part of what a call returns, and a frozen array', () => {
  const key = reader({ make: { fn: [{ obj: { queryKey: list(text('a'), param(0)) } }] }, two: { fn: [list(list(text('x')), list(text('y')))] } });
  assert.deepEqual(key({ of: call('make', text('b')), at: 'queryKey' }), { keys: [['a', 'b']] });
  assert.deepEqual(key({ of: call('two'), at: 1 }), { keys: [['y']] });
  assert.deepEqual(key(call('Object.freeze', list(text('z')))), { keys: [['z']] });
});

test('one of several is no fact, one of them unknown included; past four nothing is said', () => {
  const key = reader({ either: { fn: [list(text('a')), list(text('b'))] }, partly: { fn: [list(text('a')), null] } });
  assert.deepEqual(key(call('either')), { keys: [['a'], ['b']], several: true });
  assert.deepEqual(key(call('partly')), { keys: [['a']], several: true });
  const of = (n) => ({ any: Array.from({ length: n }, (_, i) => list(text(`k${i}`))) });
  assert.equal(key(of(4)).keys.length, 4);
  assert.deepEqual(key(of(5)), UNKNOWN);
});

test('what a loop goes over gives a key for each of its elements, and all of them are meant', () => {
  const key = reader({ KEYS: list(text('a'), text('b')), either: { any: [list(text('a')), list(text('b'))] }, MANY: list(...Array.from({ length: 17 }, (_, i) => text(`k${i}`))), SIXTEEN: list(...Array.from({ length: 16 }, (_, i) => text(`k${i}`))), PAIRS: list(list(text('a'), text('x')), list(text('b'), text('y'))) });
  const each = (e) => ({ each: e });
  assert.deepEqual(key(list(each(ref('KEYS')), ref('id'))), { keys: [['a', null], ['b', null]] });
  assert.deepEqual(key(list(text('todo'), each(ref('KEYS')), each(ref('KEYS')))), { keys: [['todo', 'a', 'a'], ['todo', 'b', 'b']] }, 'one element at a time');
  assert.deepEqual(key(list({ of: each(ref('PAIRS')), at: 0 }, { of: each(ref('PAIRS')), at: 1 })), { keys: [['a', 'x'], ['b', 'y']] });
  assert.equal(key(list(each(ref('SIXTEEN')))).keys.length, 16);
  assert.deepEqual(key(list(each(ref('MANY')))), UNKNOWN, 'a table of this many is data');
  assert.deepEqual(key(list(each(ref('either')))), { keys: [['a'], ['b']], several: true }, 'one of two lists is meant');
  assert.deepEqual(key(list(each(list(text('a'), ref('id'))))), { keys: [['a']], several: true }, 'an element not known may be any');
  assert.deepEqual(key(list(text('todo'), each(ref('nowhere')))), { keys: [['todo', null]] });
  assert.deepEqual(key(list(text('todo'), { ...each(ref('nowhere')), id: true })), { keys: [['todo', { id: true }]] });
  assert.deepEqual(key(each(ref('nowhere'))), UNKNOWN);
  assert.deepEqual(key(each(list())), UNKNOWN);
});

test('text put together keeps what is known around a value', () => {
  const key = reader({ BASE: text('/api') });
  assert.deepEqual(key(list({ tmpl: [ref('BASE'), '/todos'] })), { keys: [['/api/todos']] });
  assert.deepEqual(key(list(text('todo'), { tmpl: ['v-', ref('id')] })), { keys: [['todo', ['v-', null]]] });
});

test('a definition that leads back to itself ends', () => {
  const key = reader({ a: ref('b'), b: ref('a'), f: { fn: [list(text('x'), { spread: call('f') })] }, wide: { fn: [list(text('w'), call('wide'), call('wide'), call('wide'))] } });
  assert.deepEqual(key(ref('a')), UNKNOWN);
  assert.deepEqual(key(call('f')), UNKNOWN);
  assert.deepEqual(key(call('wide')), UNKNOWN);
});

// --- What libraries make ---

test('an action a library makes is told from a type written out', () => {
  const { actionOf } = keyReader(new Map([['a.ts', { load: call('createAction', text('todos/load')), own: { obj: { type: text('todos/load') } } }]]), (file, name) => (name.startsWith('create') ? null : { file, name }));
  assert.deepEqual([actionOf('a.ts', call('load')).made, actionOf('a.ts', ref('own')).made], [true, undefined]);
});

test('an action is keyed by its type, called or not, and by the members of a thunk', () => {
  const key = reader({ PAGE: text('[Todo]'), load: call('createAction', { tmpl: [ref('PAGE'), ' Load'] }), fetch: call('createAsyncThunk', text('todos/fetch')) });
  for (const e of [ref('load'), call('load', { obj: {} }), ref('load.type'), call('createAction', text('[Todo] Load'))]) assert.deepEqual(key(e), { keys: [['[Todo] Load']] });
  assert.deepEqual(key(call('fetch', null)), { keys: [['todos/fetch']] });
  assert.deepEqual(key(ref('fetch.fulfilled')), { keys: [['todos/fetch/fulfilled']] });
  assert.deepEqual(key(ref('fetch.fulfilled.type')), { keys: [['todos/fetch/fulfilled']] });
  assert.deepEqual(key(ref('load.fulfilled')), UNKNOWN, 'a plain action has no such member');
  assert.deepEqual(key(call('createAction', ref('nowhere'))), UNKNOWN);
});

test('the actions of a slice and of a group go by their members', () => {
  const key = reader({
    slice: call('createSlice', { obj: { name: text('todos'), reducers: null } }), 'lost': call('createSlice', { obj: { reducers: null } }),
    shared: { obj: { 'Load Failed': null } },
    group: call('createActionGroup', { obj: { source: text('Todo'), events: { obj: { 'Load Todos': null, 'API Loaded': null }, with: [ref('shared')] } } }),
    events: call('eventGroup', { obj: { source: text('Page'), events: null } }),
  });
  assert.deepEqual(key(ref('slice.actions.added')), { keys: [['todos/added']] });
  assert.deepEqual(key(call('slice.actions.fetched')), { keys: [['todos/fetched']] });
  assert.deepEqual(key(ref('slice.actions.fetched.fulfilled')), { keys: [['todos/fetched/fulfilled']] }, 'a thunk among the reducers');
  assert.deepEqual(key(ref('slice.reducer')), UNKNOWN);
  assert.deepEqual(key(ref('slice.actions')), UNKNOWN);
  assert.deepEqual(key(ref('lost.actions.added')), UNKNOWN);
  assert.deepEqual(key(ref('group.loadTodos')), { keys: [['[Todo] Load Todos']] });
  assert.deepEqual(key(ref('group.aPILoaded')), { keys: [['[Todo] API Loaded']] });
  assert.deepEqual(key(ref('group.apiLoaded')), { keys: [['[Todo] API Loaded']] }, 'as NgRx named it before version 15');
  assert.deepEqual(key(ref('group.loadFailed')), { keys: [['[Todo] Load Failed']] }, 'spread into the events');
  assert.deepEqual(key(ref('group.gone')), UNKNOWN);
  assert.deepEqual(key(ref('events.opened')), { keys: [['[Page] opened']] });
});

test('a function of the repository goes by its body, and by the library only where that says nothing', () => {
  const key = reader({
    createAction: { fn: [call('lib.createAction', { tmpl: ['app/', param(0)] })] },
    createAsyncThunk: { fn: [null] },
    createAppSlice: call('buildCreateSlice', { obj: {} }), typed: ref('lib.createAsyncThunk.withTypes'), createAppThunk: call('typed'),
    slice: call('createAppSlice', { obj: { name: text('todos') } }),
    pair: { fn: [list(call('lib.createAction', { tmpl: [param(0), ' Start'] }), call('lib.createAction', { tmpl: [param(0), ' Done'] }))] },
  });
  assert.deepEqual(key(call('createAction', text('load'))), { keys: [['app/load']] });
  assert.deepEqual(key(call('createAsyncThunk', text('load'))), { keys: [['load']] });
  assert.deepEqual(key(ref('slice.actions.added')), { keys: [['todos/added']] });
  assert.deepEqual(key(call('lib.other', text('a'))), UNKNOWN);
  assert.deepEqual(key({ of: call('pair', text('[Todo] Load')), at: 1 }), { keys: [['[Todo] Load Done']] }, 'made in a function, but told by what is written');
});

test('an action sent by a function around it is told apart', () => {
  const key = reader({ inner: call('createAction', text('[Todo] Load')), load: { fn: [call('inner')] }, same: { fn: [ref('inner')] } });
  assert.deepEqual(key(call('load')), { keys: [['[Todo] Load']], wrapped: true });
  assert.deepEqual(key(call('same')), { keys: [['[Todo] Load']] });
});

test('the key of options is that of the object they are, given whole, passed through or spread', () => {
  const key = reader({
    one: { fn: [call('queryOptions', { obj: { queryKey: list(text('todo'), param(0)), staleTime: null } })] },
    plain: { obj: { queryKey: list(text('plain')) } }, over: { obj: { queryKey: list(text('over')) } }, none: { obj: { retry: text('1') } },
  });
  assert.deepEqual(key(call('one', text('a'))), { keys: [['todo', 'a']] });
  assert.deepEqual(key(ref('plain')), { keys: [['plain']] });
  assert.deepEqual(key({ obj: {}, with: [ref('plain'), ref('over'), ref('nowhere')] }), { keys: [['over']] }, 'the last one written wins');
  assert.deepEqual(key(ref('none')), UNKNOWN);
});

test('the keys of a query key factory are the group, the entry, then what the entry gives', () => {
  const key = reader({ todos: call('createQueryKeys', text('todos'), { obj: {
    all: null, fixed: list(text('x')), detail: { fn: [list(param(0))] },
    list: { fn: [{ obj: { queryKey: list(param(0)), contextQueries: { obj: { search: { fn: [{ obj: { queryKey: list(param(0)) } }] } } } } }] },
  } }), bare: call('createQueryKeys', text('bare')) });
  const at = (of, ...names) => names.reduce((e, name) => ({ of: e, at: name }), of);
  assert.deepEqual(key(ref('todos._def')), { keys: [['todos']] });
  assert.deepEqual(key(ref('bare._def')), { keys: [['bare']] });
  assert.deepEqual(key(ref('todos.all.queryKey')), { keys: [['todos', 'all']] });
  assert.deepEqual(key(ref('todos.fixed.queryKey')), { keys: [['todos', 'fixed', 'x']] });
  assert.deepEqual(key(ref('todos.detail._def')), { keys: [['todos', 'detail']] });
  assert.deepEqual(key(at(call('todos.detail', ref('id')), 'queryKey')), { keys: [['todos', 'detail', null]] });
  assert.deepEqual(key(call('todos.detail', text('7'))), { keys: [['todos', 'detail', '7']] }, 'given whole, as options');
  assert.deepEqual(key(at(call('todos.list', text('f')), '_ctx', 'search', '_def')), { keys: [['todos', 'list', 'f', 'search']] });
  const searched = { of: at(call('todos.list', text('f')), '_ctx'), at: 'search' };
  assert.deepEqual(key(at(searched, 'queryKey')), UNKNOWN, 'a function not called has no key');
  assert.deepEqual(key(ref('todos.gone.queryKey')), UNKNOWN);
});

test('a row of what a library makes stays a row', () => {
  assert.ok(VALUE_FIELDS.length <= 7, 'more fields than this make a program of the rows');
  for (const row of VALUE_ROWS) {
    assert.deepEqual(Object.keys(row).filter((k) => !VALUE_FIELDS.includes(k)), [], row.call);
    assert.equal(['type', 'gives', 'is'].filter((k) => row[k]).length, 1, `${row.call} says what it makes, one way`);
  }
  assert.equal(new Set(VALUE_ROWS.map((r) => r.call)).size, VALUE_ROWS.length);
});
