// The keys the libraries themselves make, by running them, against the rules code-map reads keys by. The
// form table of link-forms.mjs is written by hand, so a rule misread there would be misread twice.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { keyReader } from '../../plugins/code-map/scripts/lib/values.mjs';
import { FORMS } from '../../plugins/code-map/scripts/test/link-forms.mjs';
import { loadLibrary } from '../import-accuracy/libraries.mjs';

/** That a row of the form table expects a link carrying the key the library made. */
function expects(row, key) {
  const keys = FORMS[row].links.map((l) => /^\S+ -> \S+ \S+ (.*) \w+$/.exec(l)[1]);
  assert.ok(keys.includes(key), `${row} expects ${keys.join(', ')}, and the library made ${key}`);
}
/** The types code-map reads for these members of a call of the library, by name. */
function readTypes(call, members, under = '') {
  const { keyOf } = keyReader(new Map([['a.ts', { made: call }]]), (file, name) => (name.split('.')[0] === 'made' ? { file, name } : { outside: true, name }));
  return Object.fromEntries(members.map((m) => [m, keyOf('a.ts', [under, m].filter(Boolean).reduce((of, at) => ({ of, at }), { ref: 'made' })).keys?.[0][0]]));
}
const text = (t) => ({ text: t });
const typesOf = (creators) => Object.fromEntries(Object.entries(creators).map(([name, c]) => [name, c.type]));

describe('Redux Toolkit', () => {
  test('a slice names its actions slice/reducer', async () => {
    const { createSlice } = await loadLibrary('@reduxjs/toolkit');
    const { actions } = createSlice({ name: 'todos', initialState: 0, reducers: { added: (s) => s, 'two words': (s) => s, prepared: { reducer: (s) => s, prepare: (payload) => ({ payload }) } } });
    assert.deepEqual(typesOf(actions), { added: 'todos/added', 'two words': 'todos/two words', prepared: 'todos/prepared' });
    assert.equal(actions.added().type, 'todos/added');
    assert.deepEqual(readTypes({ call: 'createSlice', args: [{ obj: { name: text('todos') } }] }, Object.keys(actions), 'actions'), typesOf(actions));
    expects('rtk-slice-actions', `action/${actions.added.type}`);
  });

  test('a slice made by a built createSlice is named the same way', async () => {
    const { asyncThunkCreator, buildCreateSlice } = await loadLibrary('@reduxjs/toolkit');
    const slice = buildCreateSlice({ creators: { asyncThunk: asyncThunkCreator } })({ name: 'todos', initialState: 0, reducers: (create) => ({ added: create.reducer((s) => s), fetched: create.asyncThunk(async () => 1) }) });
    assert.equal(slice.actions.added.type, 'todos/added');
    assert.equal(slice.actions.fetched.fulfilled.type, 'todos/fetched/fulfilled');
  });

  test('a thunk sends pending, then fulfilled or rejected, under its prefix', async () => {
    const { configureStore, createAsyncThunk } = await loadLibrary('@reduxjs/toolkit');
    const sent = [];
    const store = configureStore({ reducer: (s = 0, a) => { sent.push(a.type); return s; } });
    const thunk = createAsyncThunk('todos/fetch', async (fail) => { if (fail) throw new Error('no'); });
    sent.length = 0;
    await store.dispatch(thunk());
    await store.dispatch(thunk(true));
    assert.deepEqual(sent, ['todos/fetch/pending', 'todos/fetch/fulfilled', 'todos/fetch/pending', 'todos/fetch/rejected']);
    assert.deepEqual([thunk.pending.type, thunk.fulfilled.type, thunk.rejected.type, thunk.typePrefix], ['todos/fetch/pending', 'todos/fetch/fulfilled', 'todos/fetch/rejected', 'todos/fetch']);
    const states = ['pending', 'fulfilled', 'rejected'];
    assert.deepEqual(readTypes({ call: 'createAsyncThunk', args: [text('todos/fetch')] }, [...states, 'typePrefix']), { ...typesOf(Object.fromEntries(states.map((s) => [s, thunk[s]]))), typePrefix: thunk.typePrefix });
    expects('rtk-thunk', `action/${thunk.fulfilled.type}`);
    expects('rtk-thunk-namespace', `action/${thunk.fulfilled.type}`);
  });

  test('isAnyOf handles each action it is given and no other', async () => {
    const { createAction, isAnyOf } = await loadLibrary('@reduxjs/toolkit');
    const [loaded, failed, other] = ['todos/loaded', 'todos/failed', 'todos/other'].map((t) => createAction(t));
    assert.deepEqual([loaded(), failed(), other()].map(isAnyOf(loaded, failed)), [true, true, false]);
    expects('rtk-any-of', `action/${loaded.type}`);
    expects('rtk-any-of', `action/${failed.type}`);
  });

  test('a function thunk reaches no reducer itself', async () => {
    const { configureStore } = await loadLibrary('@reduxjs/toolkit');
    const sent = [];
    const store = configureStore({ reducer: (s = 0, a) => { sent.push(a.type); return s; } });
    sent.length = 0;
    store.dispatch(() => {});
    assert.deepEqual(sent, []);
    store.dispatch((dispatch) => dispatch({ type: 'user/loaded' }));
    assert.deepEqual(sent, ['user/loaded']);
    expects('redux-function-thunk', 'action/user/loaded');
  });
});

describe('TanStack Query', () => {
  /** The keys, of those cached, that a call on the client reaches. */
  async function reached(keys, act) {
    const { QueryClient } = await loadLibrary('@tanstack/query-core');
    const client = new QueryClient();
    for (const key of keys) client.setQueryData(key, 0);
    await act(client);
    return client.getQueryCache().getAll().filter((q) => q.state.isInvalidated || q.state.data !== 0).map((q) => q.queryKey);
  }
  const KEYS = [['todo'], ['todo', 'list'], ['todo', 'list', 1], ['todos'], ['other', 'todo']];

  test('invalidateQueries reaches every key under its own, by whole parts', async () => {
    assert.deepEqual(await reached(KEYS, (c) => c.invalidateQueries({ queryKey: ['todo'] })), [['todo'], ['todo', 'list'], ['todo', 'list', 1]]);
    assert.deepEqual(await reached(KEYS, (c) => c.invalidateQueries({ queryKey: ['todo', 'list'] })), [['todo', 'list'], ['todo', 'list', 1]]);
  });

  test('exact, and setQueryData always, reach the one key', async () => {
    assert.deepEqual(await reached(KEYS, (c) => c.invalidateQueries({ queryKey: ['todo'], exact: true })), [['todo']]);
    assert.deepEqual(await reached(KEYS, (c) => { c.setQueryData(['todo'], 1); }), [['todo']]);
  });
});

test('SWR: mutate reaches the whole key only, not the keys under it', async () => {
  const { initCache } = await loadLibrary('swr/_internal');
  const cache = new Map();
  const [, mutate] = initCache(cache);
  const set = (key, value) => mutate(key, value, { revalidate: false });
  await set('/api/todos', 'old');
  await set('/api/todos/1', 'old');
  await set('/api/todos', 'new');
  assert.deepEqual([...cache].map(([key, { data }]) => [key, data]), [['/api/todos', 'new'], ['/api/todos/1', 'old']]);
  expects('swr-mutate', `swr${[...cache.keys()][0]}`);
  assert.ok(FORMS['swr-no-prefix'].links.every((l) => !l.includes(' state ')), 'the shorter key joins nothing');
});

test('query-key-factory: a key is the group, the entry, then what the entry gives', async () => {
  const { createQueryKeys } = await loadLibrary('@lukemorales/query-key-factory');
  const todos = createQueryKeys('todos', {
    all: null, fixed: ['x'], detail: (id) => [id],
    list: (f) => ({ queryKey: [f], contextQueries: { search: (s) => ({ queryKey: [s] }) } }),
  });
  assert.deepEqual([todos._def, todos.all.queryKey, todos.fixed.queryKey, todos.detail._def], [['todos'], ['todos', 'all'], ['todos', 'fixed', 'x'], ['todos', 'detail']]);
  assert.deepEqual([todos.list('f').queryKey, todos.list('f')._ctx.search('s').queryKey], [['todos', 'list', 'f'], ['todos', 'list', 'f', 'search', 's']]);
  const param = { param: 0 };
  const call = { call: 'createQueryKeys', args: [text('todos'), { obj: {
    all: null, fixed: { list: [text('x')] }, detail: { fn: [{ list: [param] }] },
    list: { fn: [{ obj: { queryKey: { list: [param] }, contextQueries: { obj: { search: { fn: [{ obj: { queryKey: { list: [param] } } }] } } } } }] },
  } }] };
  const { keyOf } = keyReader(new Map([['a.ts', { todos: call }]]), (file, name) => (name.split('.')[0] === 'todos' ? { file, name } : { outside: true, name }));
  const read = (e) => keyOf('a.ts', e).keys?.[0];
  assert.deepEqual([read({ ref: 'todos._def' }), read({ ref: 'todos.all.queryKey' }), read({ ref: 'todos.fixed.queryKey' }), read({ ref: 'todos.detail._def' })], [todos._def, todos.all.queryKey, todos.fixed.queryKey, todos.detail._def].map((k) => [...k]));
  assert.deepEqual(read({ of: { call: 'todos.list', args: [text('f')] }, at: 'queryKey' }), [...todos.list('f').queryKey]);
  expects('query-key-factory', `query/${todos.detail(':param').queryKey.join('/')}`);
});

describe('NgRx', () => {
  test('a group names its actions [source] event, and its creators by changing the first letter of each word', async () => {
    const { createActionGroup, emptyProps } = await loadLibrary('@ngrx/store');
    const names = ['Load Todos', 'API Loaded', 'load done', 'alreadyCamel', 'Item-Added now'];
    const group = createActionGroup({ source: 'Todo', events: Object.fromEntries(names.map((n) => [n, emptyProps()])) });
    assert.deepEqual(typesOf(group), {
      loadTodos: '[Todo] Load Todos', aPILoaded: '[Todo] API Loaded', loadDone: '[Todo] load done', alreadyCamel: '[Todo] alreadyCamel', 'item-AddedNow': '[Todo] Item-Added now',
    });
    assert.deepEqual(readTypes({ call: 'createActionGroup', args: [{ obj: { source: text('Todo'), events: { obj: Object.fromEntries(names.map((n) => [n, null])) } } }] }, Object.keys(group)), typesOf(group));
    expects('ngrx-group', `action/${group.loadTodos().type}`);
  });

  test('on handles every creator it is given', async () => {
    const { createAction, createReducer, on } = await loadLibrary('@ngrx/store');
    const [load, reload, other] = ['[Todo] Load', '[Todo] Reload', '[Todo] Other'].map((t) => createAction(t));
    const reducer = createReducer(0, on(load, reload, (n) => n + 1));
    assert.deepEqual([load(), reload(), other()].map((a) => reducer(0, a)), [1, 1, 0]);
    expects('ngrx-on-several', `action/${load.type}`);
    expects('ngrx-on-several', `action/${reload.type}`);
  });

  test('an event group keeps the names of its events as they are', async () => {
    const [{ eventGroup }, { type }] = [await loadLibrary('@ngrx/signals/events'), await loadLibrary('@ngrx/signals')];
    const events = eventGroup({ source: 'Todo Page', events: { opened: type(), 'Row Clicked': type() } });
    assert.deepEqual(typesOf(events), { opened: '[Todo Page] opened', 'Row Clicked': '[Todo Page] Row Clicked' });
    assert.deepEqual(readTypes({ call: 'eventGroup', args: [{ obj: { source: text('Todo Page') } }] }, Object.keys(events)), typesOf(events));
    expects('ngrx-signals-events', `action/${events.opened().type}`);
  });
});
