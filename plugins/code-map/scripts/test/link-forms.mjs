/**
 * The ways a library writes a call, a route, a table or a state key, each as a small repository with
 * the links it must yield. The expected values say what is right, not what the extractor does today:
 * where the two differ, link-form-gaps.mjs holds the difference with its reason.
 *
 * A row:
 * - `lib`, `form` what is written, and in which library
 * - `files` path → source lines. `// @kind` at the end of a line marks a site of that kind a reader
 *   sees there, `// @kind x2` two of them, whether or not the extractor sees it
 * - `links` `from:line -> to:line kind key conf`
 * - `unresolved` `file:line kind why`
 * - `unsure` `file:line kind library call xN`: N calls that may be of a library, the first of them at that line
 * - `excluded` `file:line kind` → why the site rightly ends in neither
 */

// --- Shared sources ---

const TANSTACK = "import { useQuery, useQueryClient } from '@tanstack/react-query';";
const NGRX = "import { createReducer, on } from '@ngrx/store';";
const SLICE = "import { createSlice } from '@reduxjs/toolkit';";
const NO_SELECTOR = 'nothing in the example reads this slice of the store';
const NOT_HTTP = 'not an HTTP client';
const OTHER_SERVICE = 'the host is of another service';
const NOT_ACTION = 'what is dispatched is not an action';
const NOT_READ_IN_APP = 'only another app reads the key, from a store of its own';

/** An Express server with one route, on line 3. */
const server = (path, method = 'get') => ["import express from 'express';", 'const app = express();', `app.${method}('${path}', handler); // @http`];
/** A query read on line 3 and a write on line 3, each with its key as written. */
const query = (imports, read, write) => ({
  'read.tsx': [TANSTACK, imports, `export const useTodo = (id) => useQuery({ queryKey: ${read}, queryFn }); // @state`],
  'write.ts': [TANSTACK, imports, `export const save = (client, id) => client.invalidateQueries({ queryKey: ${write} }); // @state`],
});
/** A reducer handling an action and a component dispatching it, both on line 3. */
const action = (imports, handled, sent) => ({
  'read.ts': [NGRX, imports, `export const reducer = createReducer(init, on(${handled}, (s) => s)); // @state`],
  'write.ts': ["import { Store } from '@ngrx/store';", imports, `export const run = (store) => store.dispatch(${sent}); // @state`],
});
const W_R = (key, conf = 'fact') => [`write.ts:3 -> read.ts:3 state action/${key} ${conf}`];
const Q = (key, conf = 'fact') => [`write.ts:3 -> read.tsx:3 state query/${key} ${conf}`];

/** The files of a row, moved into a folder. */
const inside = (dir, files) => Object.fromEntries(Object.entries(files).map(([name, lines]) => [`${dir}/${name}`, lines]));
const pkg = (name) => [JSON.stringify({ name, main: './index.ts' })];

export const FORMS = {
  // --- Which files share a store ---
  'state-two-apps': {
    lib: 'TanStack Query', form: 'two apps of one repository with one key, and a write only the other app reads',
    files: {
      'apps/web/package.json': pkg('web'), ...inside('apps/web', query('', "['todo', id]", "['todo']")),
      'apps/admin/package.json': pkg('admin'), ...inside('apps/admin', query('', "['todo', id]", "['todo']")),
      'apps/kiosk/package.json': pkg('kiosk'), 'apps/kiosk/write.ts': query('', '', "['todo']")['write.ts'],
    },
    links: ['admin', 'web'].map((app) => `apps/${app}/write.ts:3 -> apps/${app}/read.tsx:3 state query/todo/:param fact`),
    excluded: { 'apps/kiosk/write.ts:3 state': NOT_READ_IN_APP },
  },
  'state-package-inside-app': {
    lib: 'NgRx', form: 'a package.json inside the one app, whose files import across it',
    files: {
      'package.json': pkg('app'), 'src/app/package.json': ['{ "sideEffects": false }'],
      'src/actions.ts': ["import { createAction } from '@ngrx/store';", "export const load = createAction('[Todo] load');"],
      ...inside('src/app', { 'read.ts': action("import { load } from '../actions';", 'load', 'load()')['read.ts'] }),
      ...inside('src', { 'write.ts': action("import { load } from './actions';", 'load', 'load()')['write.ts'] }),
    },
    links: ['src/write.ts:3 -> src/app/read.ts:3 state action/[Todo] load fact'],
  },
  'state-shared-package': {
    lib: 'TanStack Query', form: 'two packages one app imports, and an app importing one of them',
    files: {
      'apps/web/package.json': pkg('web'), 'apps/web/main.ts': ["import '@x/reads';", "import '@x/writes';"],
      'packages/reads/package.json': pkg('@x/reads'), 'packages/reads/index.ts': ["export * from './read';"],
      'packages/writes/package.json': pkg('@x/writes'), 'packages/writes/index.ts': ["export * from './write';"],
      'packages/reads/read.tsx': query('', "['todo', id]", '')['read.tsx'], 'packages/writes/write.ts': query('', '', "['todo']")['write.ts'],
      'apps/admin/package.json': pkg('admin'), 'apps/admin/write.ts': query("import '@x/reads';", '', "['todo']")['write.ts'],
      'apps/kiosk/package.json': pkg('kiosk'), 'apps/kiosk/write.ts': query('', '', "['todo']")['write.ts'],
    },
    links: ['apps/admin', 'packages/writes'].map((dir) => `${dir}/write.ts:3 -> packages/reads/read.tsx:3 state query/todo/:param fact`),
    excluded: { 'apps/kiosk/write.ts:3 state': NOT_READ_IN_APP },
  },

  'state-nx-apps': {
    lib: 'NgRx', form: 'two apps of a workspace with one package.json and one key, a library one of them imports, and an app of angular.json',
    files: {
      'package.json': pkg('workspace'), 'angular.json': ['{ "projects": { "tour": { "root": "projects/tour/", "projectType": "application" }, "kit": { "root": "libs/kit", "projectType": "library" } } }'],
      'apps/shop/project.json': ['{ "projectType": "application" }'], 'apps/admin/project.json': ['{ "projectType": "application" }'], 'libs/kit/project.json': ['{ "projectType": "library" }'],
      'apps/shop/main.ts': ["import '../../libs/kit/index';", "export const shop = provideState('user', reducer); // @state"],
      'apps/admin/main.ts': ["export const admin = provideState('user', reducer); // @state"], 'apps/admin/read.ts': ["export const user = createFeatureSelector('user'); // @state"],
      'libs/kit/index.ts': ["export const user = createFeatureSelector('user'); // @state"], 'projects/tour/read.ts': ["export const user = createFeatureSelector('user'); // @state"],
    },
    links: ['apps/shop/main.ts:2 -> libs/kit/index.ts:1 state store/user fact', 'apps/admin/main.ts:1 -> apps/admin/read.ts:1 state store/user fact'],
    excluded: { 'projects/tour/read.ts:1 state': NOT_READ_IN_APP },
  },

  // --- React: TanStack Query ---
  'tanstack-array': { lib: 'TanStack Query', form: 'the key written as an array', files: query('', "['todo', id]", "['todo']"), links: Q('todo/:param') },
  'tanstack-constant': {
    lib: 'TanStack Query', form: 'an imported constant',
    files: { 'def.ts': ["export const TODO_KEY = ['todo', 'list'];"], ...query("import { TODO_KEY } from './def';", 'TODO_KEY', 'TODO_KEY') },
    links: Q('todo/list'),
  },
  'tanstack-first-element': {
    lib: 'TanStack Query', form: 'an imported constant as the first element',
    files: { 'def.ts': ["export const TODO = 'todo';"], ...query("import { TODO } from './def';", '[TODO, id]', '[TODO]') },
    links: Q('todo/:param'),
  },
  'tanstack-function': {
    lib: 'TanStack Query', form: 'an imported key function',
    files: { 'def.ts': ["export const todoKey = (id) => ['todo', 'detail', id];"], ...query("import { todoKey } from './def';", 'todoKey(id)', 'todoKey(id)') },
    links: Q('todo/detail/:param'),
  },
  'tanstack-conditional': {
    lib: 'TanStack Query', form: 'a key function returning one of two keys',
    files: { 'def.ts': ["export const todoKey = (done) => (done ? ['todo', 'done'] : ['todo', 'open']);"], ...query("import { todoKey } from './def';", 'todoKey(id)', "['todo']") },
    links: [...Q('todo/done', 'inferred'), ...Q('todo/open', 'inferred')],
  },
  'tanstack-factory': {
    lib: 'TanStack Query', form: 'a key factory object whose entries spread each other',
    files: {
      'def.ts': ['export const todoKeys = {', "  all: ['todos'] as const,", "  lists: () => [...todoKeys.all, 'list'] as const,", '  list: (filter: string) => [...todoKeys.lists(), filter] as const,', '};'],
      ...query("import { todoKeys } from './def';", 'todoKeys.list(id)', 'todoKeys.all'),
    },
    links: Q('todos/list/:param'),
  },
  'tanstack-options': {
    lib: 'TanStack Query', form: 'queryOptions passed whole to the hook, its queryKey to the client',
    files: {
      'def.ts': ["import { queryOptions } from '@tanstack/react-query';", "export const todoOptions = (id) => queryOptions({ queryKey: ['todo', id], queryFn }); // @state"],
      'read.tsx': [TANSTACK, "import { todoOptions } from './def';", 'export const useTodo = (id) => useQuery(todoOptions(id)); // @state'],
      'write.ts': [TANSTACK, "import { todoOptions } from './def';", 'export const save = (client, id, todo) => client.setQueryData(todoOptions(id).queryKey, todo); // @state'],
    },
    links: ['write.ts:3 -> def.ts:2 state query/todo/:param fact', ...Q('todo/:param')],
  },
  'tanstack-options-spread': {
    lib: 'TanStack Query', form: 'options spread into those of the hook, kept in a constant of the function, given whole to the client',
    files: {
      'def.ts': ["import { queryOptions } from '@tanstack/react-query';", 'export const todoQueries = {', "  all: () => ['todo'],", "  list: (page) => queryOptions({ queryKey: [...todoQueries.all(), 'list', page], queryFn }), // @state", '};'],
      'read.tsx': [TANSTACK, "import { todoQueries } from './def';", 'export const useTodos = (page, config) => useQuery({ ...todoQueries.list(page), ...config }); // @state'],
      'write.ts': ["import { todoQueries } from './def';", 'export const load = (client) => async (page) => { const query = todoQueries.list(page);', '  return client.getQueryData(query.queryKey) // @state', '    ?? client.fetchQuery(query); // @state', '};', 'export const drop = (client) => client.invalidateQueries(todoQueries.list(1)); // @state'],
    },
    links: [
      ...['def.ts:4', 'read.tsx:3', 'write.ts:3'].flatMap((to) => [`write.ts:4 -> ${to} state query/todo/list/:param fact`, `write.ts:6 -> ${to} state query/todo/list/:param fact`]),
      'write.ts:6 -> write.ts:4 state query/todo/list/:param fact',
    ].sort(),
  },
  'tanstack-options-unknown': {
    lib: 'TanStack Query', form: 'options handed in, and an Apollo document passed by its name',
    files: {
      'read.tsx': [TANSTACK, 'export const useAny = (options) => useQuery(options); // @state', 'export const useMore = (options) => useQuery({ ...options, retry: 1 }); // @state'],
      'apollo.tsx': ["import { useQuery } from '@apollo/client';", 'export const useTodos = () => useQuery(GET_TODOS); // @state'],
      'write.ts': ['export const save = (cache) => cache.writeQuery({ query: GET_TODOS, data }); // @state'],
    },
    links: ['write.ts:1 -> apollo.tsx:2 state document/GET_TODOS inferred'],
    unresolved: ['read.tsx:2 state dynamic-key', 'read.tsx:3 state dynamic-key'],
  },
  'query-key-factory': {
    lib: '@lukemorales/query-key-factory', form: 'createQueryKeys',
    files: {
      'def.ts': ["import { createQueryKeys } from '@lukemorales/query-key-factory';", "export const todos = createQueryKeys('todos', { detail: (id) => [id] });"],
      ...query("import { todos } from './def';", 'todos.detail(id).queryKey', 'todos.detail(id).queryKey'),
    },
    links: Q('todos/detail/:param'),
  },
  'tanstack-local': {
    lib: 'TanStack Query', form: 'a key kept in a constant of the component, given by its name',
    files: {
      'def.ts': ["export const todoKeys = { list: (id) => ['todo', id] };"],
      'read.tsx': [TANSTACK, "import { todoKeys } from './def';", 'export function useTodo(id) { const queryKey = todoKeys.list(id); return useQuery({ queryKey, queryFn }); } // @state'],
      'write.ts': [TANSTACK, "import { todoKeys } from './def';", 'export const save = (client, id) => { const key = todoKeys.list(id); return () => client.setQueryData(key, 1); }; // @state'],
    },
    links: Q('todo/:param'),
  },
  'tanstack-local-array': {
    lib: 'TanStack Query', form: 'an array kept in a constant of the component',
    files: {
      'read.tsx': [TANSTACK, "export function useTodo(id) { const queryKey = ['todo', id]; return useQuery({ queryKey, queryFn }); } // @state"],
      'write.ts': [TANSTACK, "export const save = (client, id) => client.setQueryData(['todo', id], 1); // @state"],
    },
    links: ['write.ts:2 -> read.tsx:2 state query/todo/:param fact'],
  },
  'tanstack-loop': {
    lib: 'TanStack Query', form: 'the variable of a loop over keys: for…of, forEach, map, with the list in another file or in place',
    files: {
      'keys.ts': ["export const ROOTS = ['todos', 'tags'] as const;"],
      'read.tsx': [TANSTACK, "export const useTodos = (page) => useQuery({ queryKey: ['todos', 'open', page], queryFn }); // @state", "export const useTags = () => useQuery({ queryKey: ['tags'], queryFn }); // @state", "export const useUsers = () => useQuery({ queryKey: ['users'], queryFn }); // @state"],
      'write.ts': [TANSTACK, "import { ROOTS } from './keys';",
        'export function a(client) { for (const root of ROOTS) client.invalidateQueries({ queryKey: [root] }); } // @state',
        "export const b = (client) => ['todos', 'users'].forEach((key) => client.invalidateQueries({ queryKey: [key] })); // @state",
        'export const c = (client) => Promise.all(ROOTS.map(async (root) => { await client.refetchQueries({ queryKey: [root] }); })); // @state',
        "export function d(client) { for (const k of ROOTS) use(k); for (const k of ['users']) { const queryKey = [k]; client.invalidateQueries({ queryKey }); } } // @state"],
    },
    links: ['write.ts:3 -> read.tsx:2 state query/todos/open/:param fact', 'write.ts:3 -> read.tsx:3 state query/tags fact', 'write.ts:4 -> read.tsx:2 state query/todos/open/:param fact', 'write.ts:4 -> read.tsx:4 state query/users fact', 'write.ts:5 -> read.tsx:2 state query/todos/open/:param fact', 'write.ts:5 -> read.tsx:3 state query/tags fact', 'write.ts:6 -> read.tsx:4 state query/users fact'],
  },
  'tanstack-loop-unknown': {
    lib: 'TanStack Query', form: 'a loop over what only the run knows, the names of an object, or with a variable set again',
    files: {
      'read.tsx': [TANSTACK, "export const useTodos = () => useQuery({ queryKey: ['todos'], queryFn }); // @state"],
      'write.ts': [TANSTACK, "const ROOTS = ['todos'];",
        'export const undo = (client, snapshots) => snapshots.forEach(([key, data]) => client.setQueryData(key, data)); // @state',
        'export function a(client) { for (const [key, data] of client.getQueriesData({})) client.setQueryData(key, data); } // @state',
        'export function b(client) { for (const i in ROOTS) client.invalidateQueries({ queryKey: [i] }); } // @state',
        'export function c(client, next) { for (let root of ROOTS) { root = next(root); client.invalidateQueries({ queryKey: [root] }); } } // @state',
        'export const d = (client) => ROOTS.forEach((root, i) => client.invalidateQueries({ queryKey: [i] })); // @state'],
    },
    unresolved: [3, 4, 5, 6, 7].map((n) => `write.ts:${n} state dynamic-key`),
    excluded: { 'read.tsx:2 state': 'no write says this key' },
  },
  'events-relay': {
    lib: 'Events', form: 'what one emitter tells passed on by another under the same name, in one line',
    files: {
      'relay.ts': ["for (const name of ['joined', 'left']) source.on(name, (e) => target.emit(name, e)); // @event x4"],
      'show.ts': ["target.on('joined', show); // @event"], 'send.ts': ["source.emit('left', 1); // @event"],
    },
    links: ['relay.ts:1 -> show.ts:1 event joined fact', 'send.ts:1 -> relay.ts:1 event left fact'],
    excluded: { 'relay.ts:1 event': 'nobody here tells or hears the other two' },
  },
  'http-own-server': {
    lib: 'fetch', form: 'a test asking the server it starts itself, at a port only the run knows, while another app has a route that takes any path',
    files: {
      'apps/api/package.json': pkg('api'), 'apps/api/server.js': server('/api/todos'),
      'apps/api/keys.spec.ts': ["const PATHS = ['/api/keys', '/api/todos'];", 'export async function ask(port) { for (const path of PATHS) await fetch(`http://127.0.0.1:${port}${path}`); } // @http'],
      'apps/web/package.json': pkg('web'), 'apps/web/app/api/[...path]/route.ts': ['export async function GET() {} // @http'],
      'apps/web/call.ts': ["export const load = () => fetch('/api/anything'); // @http"],
    },
    links: ['apps/api/keys.spec.ts:2 -> apps/api/server.js:3 http GET /api/todos fact', 'apps/web/call.ts:1 -> apps/web/app/api/[...path]/route.ts:1 http GET /api/:rest fact'],
  },
  'events-loop': {
    lib: 'Events', form: 'one listener for each name of a list',
    files: {
      'send.ts': ["export const a = (io) => io.emit('todo-added', 1); // @event", "export const b = (io) => io.emit('todo-gone', 1); // @event"],
      'listen.ts': ["const NAMES = ['todo-added', 'todo-gone'];", 'export const all = (socket) => NAMES.map((name) => socket.on(name, show)); // @event'],
    },
    links: ['send.ts:1 -> listen.ts:2 event todo-added fact', 'send.ts:2 -> listen.ts:2 event todo-gone fact'],
  },
  'tanstack-shadowed': {
    lib: 'TanStack Query', form: 'a parameter with the name of a constant of the file',
    files: {
      'def.ts': ["export const TODO = 'todo';"],
      'read.tsx': [TANSTACK, "import { TODO } from './def'; const id = 'fixed';", 'export const useTodo = (id) => useQuery({ queryKey: [TODO, id], queryFn }); // @state'],
      'write.ts': [TANSTACK, "import { TODO } from './def';", "export const save = (client) => client.setQueryData([TODO, 'fixed'], 1); // @state"],
    },
    excluded: { 'read.tsx:3 state': 'the only write is of another key', 'write.ts:3 state': 'no reader is known to use this key' },
  },
  'tanstack-default': {
    lib: 'TanStack Query', form: 'a factory object exported by default',
    files: { 'def.ts': ["export default { all: ['todo'] };"], ...query("import keys from './def';", 'keys.all', 'keys.all') },
    links: Q('todo'),
  },
  'tanstack-changed-array': {
    lib: 'TanStack Query', form: 'a key array changed after it is made',
    files: {
      'def.ts': ['export const todoKey = (id) => {', "  const parts = ['todo'];", '  if (id) parts.push(id);', '  return parts;', '};'],
      ...query("import { todoKey } from './def';", 'todoKey(id)', 'todoKey(id)'),
    },
    unresolved: ['read.tsx:3 state dynamic-key', 'write.ts:3 state dynamic-key'],
  },
  'tanstack-unknown-first': {
    lib: 'TanStack Query', form: 'a first element known only at run time',
    files: {
      'read.tsx': [TANSTACK, "export const useAny = (scope, id) => useQuery({ queryKey: [scope, id], queryFn }); // @state"],
      'write.ts': [TANSTACK, "export const save = (client) => client.invalidateQueries({ queryKey: ['todo'] }); // @state"],
    },
    unresolved: ['read.tsx:2 state dynamic-key'],
    excluded: { 'write.ts:2 state': 'no reader whose key is known sits under it' },
  },

  // --- React: Redux Toolkit ---
  'rtk-slice-actions': {
    lib: 'Redux Toolkit', form: 'actions taken out of slice.actions',
    files: {
      'def.ts': [SLICE, "const slice = createSlice({ name: 'todos', initialState, reducers: { added: (s) => s } }); // @state", 'export const { added } = slice.actions;'],
      'read.ts': [SLICE, "import { added } from './def';", "export const log = createSlice({ name: 'log', initialState, reducers: {}, // @state", '  extraReducers: (b) => { b.addCase(added, (s) => s); }, // @state', '});'],
      'write.ts': ["import { added } from './def';", 'export const run = (dispatch) => dispatch(added()); // @state'],
    },
    links: ['write.ts:2 -> read.ts:4 state action/todos/added fact'],
    excluded: { 'def.ts:2 state': NO_SELECTOR, 'read.ts:3 state': NO_SELECTOR },
  },
  'rtk-thunk': {
    lib: 'Redux Toolkit', form: 'createAsyncThunk and its fulfilled case, imported by name',
    files: {
      'def.ts': ["import { createAsyncThunk } from '@reduxjs/toolkit';", "export const fetchTodos = createAsyncThunk('todos/fetch', load); // @state"],
      'read.ts': ["import { fetchTodos } from './def';", 'export const cases = (b) => b.addCase(fetchTodos.fulfilled, (s) => s); // @state'],
      'write.ts': ["import { fetchTodos } from './def';", 'export const run = (dispatch) => dispatch(fetchTodos()); // @state'],
    },
    links: ['def.ts:2 -> read.ts:2 state action/todos/fetch/fulfilled fact', 'write.ts:2 -> read.ts:2 state action/todos/fetch/fulfilled fact'],
  },
  'rtk-thunk-namespace': {
    lib: 'Redux Toolkit', form: 'A.thunk.fulfilled through import * as A',
    files: {
      'def.ts': ["import { createAsyncThunk } from '@reduxjs/toolkit';", "export const fetchTodos = createAsyncThunk('todos/fetch', load); // @state"],
      'read.ts': ["import * as A from './def';", 'export const cases = (b) => b.addCase(A.fetchTodos.fulfilled, (s) => s); // @state'],
      'write.ts': ["import * as A from './def';", 'export const run = (dispatch) => dispatch(A.fetchTodos()); // @state'],
    },
    links: ['def.ts:2 -> read.ts:2 state action/todos/fetch/fulfilled fact', 'write.ts:2 -> read.ts:2 state action/todos/fetch/fulfilled fact'],
  },
  'rtk-any-of': {
    lib: 'Redux Toolkit', form: 'addMatcher(isAnyOf(a, b))',
    files: {
      'def.ts': ["import { createAction } from '@reduxjs/toolkit';", "export const loaded = createAction('todos/loaded');", "export const failed = createAction('todos/failed');"],
      'read.ts': ["import { isAnyOf } from '@reduxjs/toolkit';", "import { loaded, failed } from './def';", 'export const cases = (b) => b.addMatcher(isAnyOf(loaded, failed), (s) => s); // @state x2'],
      'write.ts': ["import { loaded, failed } from './def';", 'export const ok = (dispatch) => dispatch(loaded()); // @state', 'export const no = (dispatch) => dispatch(failed()); // @state'],
    },
    links: ['write.ts:2 -> read.ts:3 state action/todos/loaded fact', 'write.ts:3 -> read.ts:3 state action/todos/failed fact'],
  },
  'rtk-query-tag-constant': {
    lib: 'RTK Query', form: 'tags of an enum of another file, alone and with an id, and one known only at run time',
    files: {
      'tags.ts': ["export enum Tag { Todo = 'Todo', User = 'User' }", 'export const chosen = load();'],
      'read.ts': ["import { Tag } from './tags';", 'export const reads = api.injectEndpoints({ endpoints: (b) => ({', '  todos: b.query({ queryFn, providesTags: [Tag.Todo] }), // @state', "  user: b.query({ queryFn, providesTags: (r, e, id) => [{ type: Tag.User, id }] }), // @state", '}) });'],
      'write.ts': ["import { Tag, chosen } from './tags';", 'export const writes = api.injectEndpoints({ endpoints: (b) => ({', '  add: b.mutation({ queryFn, invalidatesTags: [{ type: Tag.Todo }] }), // @state', '  gone: b.mutation({ queryFn, invalidatesTags: [Tag.User] }), // @state', '  any: b.mutation({ queryFn, invalidatesTags: [chosen] }), // @state', '}) });'],
    },
    links: ['write.ts:3 -> read.ts:3 state tag/Todo fact', 'write.ts:4 -> read.ts:4 state tag/User/:param fact'],
    unresolved: ['write.ts:5 state dynamic-key'],
  },
  'event-constant': {
    lib: 'socket.io', form: 'an event named by a constant of another file; a name that leads to no text is of anything with an `on`',
    files: {
      'events.ts': ["export const Events = { joined: 'room:joined' };", 'export const chosen = load();'],
      'send.ts': ["import { Events, chosen } from './events';", 'export const a = (io) => io.emit(Events.joined, 1); // @event', 'export const b = (bus) => bus.emit(chosen, 1); // @event'],
      'listen.ts': ["import { Events, chosen } from './events';", 'export const a = (socket) => socket.on(Events.joined, show); // @event', 'export const b = (chart, name) => chart.on(chosen, show).on(name, show); // @event'],
    },
    links: ['send.ts:2 -> listen.ts:2 event room:joined fact'],
    excluded: { 'send.ts:3 event': 'nothing says it names an event', 'listen.ts:3 event': 'nothing says it names an event' },
  },
  'rtk-thunk-unknown': {
    lib: 'Redux Toolkit', form: 'a thunk whose name is known only at run time',
    files: { 'def.ts': ["import { createAsyncThunk } from '@reduxjs/toolkit';", 'export const made = (name) => createAsyncThunk(name, load); // @state'] },
    unresolved: ['def.ts:2 state dynamic-key'],
  },
  'ngrx-feature-constant': {
    lib: 'NgRx', form: 'the name of a feature in a constant of another file, registered and selected by it; and a feature registered as the object that has the name',
    files: {
      'key.ts': ["export const todosKey = 'todos';", 'export const chosen = load();'],
      'feature.ts': ["import { createFeature } from '@ngrx/store';", "import { todosKey } from './key';", 'export const todosFeature = createFeature({ name: todosKey, reducer }); // @state'],
      'module.ts': ["import { todosKey } from './key';", "import { todosFeature } from './feature';", 'export const old = StoreModule.forFeature(todosKey, reducer); // @state', 'export const now = provideState(todosFeature); // @state'],
      'read.ts': ["import { todosKey, chosen } from './key';", 'export const todos = createFeatureSelector(todosKey); // @state', 'export const other = createFeatureSelector(chosen); // @state'],
    },
    links: ['feature.ts:3 -> read.ts:2 state store/todos fact', 'module.ts:3 -> read.ts:2 state store/todos fact'],
    unresolved: ['read.ts:3 state dynamic-key'],
    excluded: { 'module.ts:4 state': 'the feature it registers is named where it is made' },
  },
  'rtk-slice-constant': {
    lib: 'Redux Toolkit', form: 'the name of a slice in a constant of another file',
    files: { 'key.ts': ["export const NAME = 'todos';"], 'slice.ts': ["import { NAME } from './key';", 'export const slice = createSlice({ name: NAME, initialState, reducers: {} }); // @state'], 'read.ts': ['export const items = (id) => useSelector((s) => s.todos.items); // @state'] },
    links: ['slice.ts:2 -> read.ts:1 state store/todos/items fact'],
  },
  'rtk-query': {
    lib: 'RTK Query', form: 'endpoints under a base URL, and the tags they provide and invalidate',
    files: {
      'def.ts': ["import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';", "export const api = createApi({ baseQuery: fetchBaseQuery({ baseUrl: '/api' }), endpoints: () => ({}) });"],
      'read.ts': ["import { api } from './def';", 'export const reads = api.injectEndpoints({ endpoints: (b) => ({', "  todos: b.query({ query: () => '/todos', // @http", "    providesTags: ['Todo'] }), // @state", '}) });'],
      'write.ts': ["import { api } from './def';", 'export const writes = api.injectEndpoints({ endpoints: (b) => ({', "  add: b.mutation({ query: (body) => ({ url: '/todos', method: 'POST', body }), // @http", "    invalidatesTags: ['Todo'] }), // @state", '}) });'],
      'server.js': [...server('/api/todos'), "app.post('/api/todos', handler); // @http"],
    },
    links: ['read.ts:3 -> server.js:3 http GET /api/todos fact', 'write.ts:3 -> server.js:4 http POST /api/todos fact', 'write.ts:4 -> read.ts:4 state tag/Todo fact'],
  },
  'rtk-query-slash': {
    lib: 'RTK Query', form: 'a tag with a slash in it, and one that is the text before the slash with an id after it',
    files: {
      'read.ts': ['export const reads = (b) => ({', "  one: b.query({ providesTags: ['team/todo'] }), // @state", "  two: b.query({ providesTags: [{ type: 'team', id: 'todo' }] }), // @state", '});'],
      'write.ts': ["export const writes = (b) => ({ add: b.mutation({ invalidatesTags: ['team/todo'] }) }); // @state"],
    },
    links: ['write.ts:1 -> read.ts:2 state tag/team/todo fact'],
    excluded: { 'read.ts:3 state': 'its first cell is another' },
  },
  'redux-function-thunk': {
    lib: 'Redux', form: 'dispatch of a function thunk, which is no action',
    files: {
      'def.ts': ['export const fetchUser = (id) => async (dispatch) => {', "  dispatch({ type: 'user/loaded', id }); // @state", '};'],
      'made.ts': ['const request = (options) => async (dispatch) => { await options.send(); };', 'export function fetchTeam(id) {', '  return request({ send: client.team, id });', '}'],
      'read.ts': ["export const cases = (b) => b.addCase('user/loaded', (s) => s); // @state"],
      'write.ts': ["import { fetchUser } from './def';", 'export const run = (dispatch) => dispatch(fetchUser(1)); // @state', "import { fetchTeam } from './made';", 'export const team = (dispatch) => dispatch(fetchTeam(1)); // @state'],
    },
    links: ['def.ts:2 -> read.ts:1 state action/user/loaded fact'],
    excluded: { 'write.ts:2 state': NOT_ACTION, 'write.ts:4 state': NOT_ACTION },
  },
  'redux-type-constant': {
    lib: 'Redux', form: 'an action object whose type is a constant, written in place or returned by a function',
    files: {
      'def.ts': ["export const LOADED = 'user/loaded';", "export const FAILED = 'user/failed';", 'export const failed = (error) => ({ type: FAILED, error });'],
      'read.ts': ["import { LOADED, FAILED } from './def';", 'export const cases = (b) => b.addCase(LOADED, (s) => s); // @state', 'export const errors = (b) => b.addCase(FAILED, (s) => s); // @state'],
      'write.ts': ["import { LOADED, failed } from './def';", 'export const ok = (dispatch, user) => dispatch({ type: LOADED, user }); // @state', 'export const no = (dispatch, e) => dispatch(failed(e)); // @state', 'export const any = (dispatch, kind) => dispatch({ type: kind }); // @state'],
    },
    links: ['write.ts:2 -> read.ts:2 state action/user/loaded fact', 'write.ts:3 -> read.ts:3 state action/user/failed fact'],
    unsure: ['write.ts:4 state redux dispatch x1'],
  },

  // --- React: SWR ---
  'swr-mutate': {
    lib: 'SWR', form: 'mutate(key) of the key a hook reads',
    files: {
      'server.js': server('/api/todos'),
      'read.tsx': ["import useSWR from 'swr';", "export const useTodos = () => useSWR('/api/todos', fetcher); // @http @state"],
      'write.ts': ["import { mutate } from 'swr';", "export const refresh = () => mutate('/api/todos'); // @state"],
    },
    links: ['read.tsx:2 -> server.js:3 http GET /api/todos fact', 'write.ts:2 -> read.tsx:2 state swr/api/todos fact'],
  },
  'swr-query-string': {
    lib: 'SWR', form: 'keys that differ only before or in their query string, a condition around them, and a constant',
    files: {
      'def.ts': ["export const ALL = '/api/labels/all';"],
      'read.tsx': ["import useSWR from 'swr';", "import { ALL } from './def';", 'export const useLabels = (id) => useSWR(id && `/api/labels?space=${id}`, fetcher); // @http @state', 'export const useForms = (id) => useSWR(id ? `/api/forms?space=${id}` : null, fetcher); // @http @state', 'export const useAll = () => useSWR(ALL, fetcher); // @http @state'],
      'write.ts': ["import { useSWRConfig } from 'swr';", "import { ALL } from './def';", 'export function useSave(id) {', '  const { mutate } = useSWRConfig();', '  return () => {', '    mutate(`/api/labels?space=${id}`); // @state', '    mutate(ALL); // @state', '  };', '}'],
    },
    links: ['write.ts:6 -> read.tsx:3 state swr/api/labels?space=:param fact', 'write.ts:7 -> read.tsx:5 state swr/api/labels/all fact'],
    excluded: { 'read.tsx:4 state': 'no mutate names this key', ...Object.fromEntries([3, 4, 5].map((n) => [`read.tsx:${n} http`, 'the example has no server'])) },
  },
  'swr-bound-mutate': {
    lib: 'SWR', form: 'the mutate a hook gives, which takes data, and one of another library',
    files: {
      'read.tsx': ["import useSWR from 'swr';", 'export function useMe(next) {', "  const { data, mutate } = useSWR('/api/me', fetcher); // @http @state", '  return () => mutate(next(data)); // @state', '}'],
      'other.ts': ["import { useMutation } from '@tanstack/react-query';", 'export function useSave(todo) {', '  const { mutate } = useMutation({ mutationFn });', '  return () => mutate({ id: todo.id }); // @state', '}'],
      'all.ts': ["import { mutate } from 'swr';", "export const refresh = (start) => mutate((key) => key.startsWith(start)); // @state"],
    },
    unresolved: ['all.ts:2 state dynamic-key'],
    excluded: { 'read.tsx:3 http': 'the example has no server', 'read.tsx:3 state': 'no mutate names this key', 'read.tsx:4 state': 'it writes what its own hook reads', 'other.ts:4 state': 'it sends variables, not a key' },
  },
  'swr-no-prefix': {
    lib: 'SWR', form: 'mutate(key) of a key that is only the start of the one read',
    files: {
      'server.js': server('/api/todos/:id'),
      'read.tsx': ["import useSWR from 'swr';", "export const useTodo = () => useSWR('/api/todos/1', fetcher); // @http @state"],
      'write.ts': ["import { mutate } from 'swr';", "export const refresh = () => mutate('/api/todos'); // @state"],
    },
    links: ['read.tsx:2 -> server.js:3 http GET /api/todos/:param fact'],
    excluded: { 'read.tsx:2 state': 'no mutate names this whole key', 'write.ts:2 state': 'SWR matches a key whole, and no hook reads this one' },
  },

  // --- HTTP calls ---
  'fetch-constant': {
    lib: 'fetch', form: 'an imported URL constant',
    files: { 'def.ts': ["export const TODOS_URL = '/api/todos';"], 'call.ts': ["import { TODOS_URL } from './def';", 'export const load = () => fetch(TODOS_URL); // @http'], 'server.js': server('/api/todos') },
    links: ['call.ts:2 -> server.js:3 http GET /api/todos fact'],
  },
  'fetch-built': {
    lib: 'fetch', form: 'a URL a function builds, and a base from the environment with a default',
    files: {
      'def.ts': ["const BASE = process.env.WUMPUS_API ?? 'http://localhost:3000/api';", 'export const todoUrl = (id) => `${BASE}/todos/${id}`;'],
      'call.ts': ["import { todoUrl } from './def';", 'export const load = (id) => fetch(todoUrl(id)); // @http'], 'server.js': server('/api/todos/:id'),
    },
    links: ['call.ts:2 -> server.js:3 http GET /api/todos/:param inferred'],
  },
  'fetch-query-string': {
    lib: 'fetch', form: 'a query string after the path',
    files: { 'call.ts': ["export const a = (id) => fetch(`/api/todos?user=${id}&page=1`); // @http", "export const b = () => fetch('/api/todos?all=1#top'); // @http", "export const c = (id) => fetch(id ? '/api/todos?user=' + id : '/api/todos'); // @http"], 'server.js': server('/api/todos') },
    links: ['call.ts:3 -> server.js:3 http GET /api/todos fact', 'call.ts:1 -> server.js:3 http GET /api/todos fact', 'call.ts:2 -> server.js:3 http GET /api/todos fact'],
  },
  'fetch-vue-script': {
    lib: 'fetch', form: 'calls in the two scripts of a Vue component, below its template',
    files: {
      'Todos.vue': [
        '<template>', '  <ul><li>é 한</li></ul>', '</template>', '', '<script lang="ts">', "export const all = () => fetch('/api/todos'); // @http", '</script>', '', '<script setup lang="ts">', 'const one = (id) =>', '  fetch(`/api/todos/${id}`); // @http', "import { apiFetch } from './def';", "const again = () => apiFetch('/api/todos'); // @http", '</script>',
      ],
      'def.ts': ['export const apiFetch = (path) => fetch(path); // @http'],
      'all.js': server('/api/todos'), 'one.js': server('/api/todos/:id'),
    },
    links: ['Todos.vue:6 -> all.js:3 http GET /api/todos fact', 'Todos.vue:11 -> one.js:3 http GET /api/todos/:param fact', 'Todos.vue:13 -> all.js:3 http GET /api/todos inferred'],
    unresolved: ['def.ts:1 http dynamic-key'],
  },
  'fetch-query-value': {
    lib: 'fetch', form: 'a value right after the text of a segment: a query string where a route is spelled like the text, a part of the segment elsewhere',
    files: {
      'call.ts': [
        'export const count = (query) => fetch(`/api/folders/count${query}`); // @http', 'export const one = (id) => fetch(`/api/folders/${id}`); // @http', 'export const named = (id) => fetch(`/api/folders/f_${id}`); // @http',
        "export const cut = (query) => fetch(`/api/folders/count${query}`, { method: 'DELETE' }); // @http", 'export const health = (query) => fetch(`/health${query}`); // @http', 'export const gone = (query) => fetch(`/gone${query}`); // @http',
      ],
      'count.js': server('/api/folders/count'), 'one.js': server('/api/folders/:id'), 'cut.js': server('/api/folders/:id', 'delete'), 'health.js': server('/health'), 'slug.js': server('/api/:slug/:part'),
    },
    links: [
      'call.ts:1 -> count.js:3 http GET /api/folders/count fact', 'call.ts:2 -> one.js:3 http GET /api/folders/:param fact', 'call.ts:3 -> one.js:3 http GET /api/folders/:param fact',
      'call.ts:4 -> cut.js:3 http DELETE /api/folders/:param fact', 'call.ts:5 -> health.js:3 http GET /health fact',
    ],
    unresolved: ['call.ts:6 http no-literal'],
    excluded: { 'slug.js:3 http': 'every call has a route spelled closer to it' },
  },
  'fetch-other-service': {
    lib: 'fetch', form: 'the URL of another service, whose path a route of the repository has too',
    files: {
      'def.ts': ["export const WUMPUS_API = 'https://api.wumpus.dev/api';", 'export const shopUrl = (shop) => `https://${shop}.glorp.dev/api/todos`;'],
      'call.ts': ["import { WUMPUS_API, shopUrl } from './def';", 'export const a = () => fetch(`${WUMPUS_API}/todos`); // @http', 'export const b = (shop) => fetch(shopUrl(shop)); // @http'],
      'server.js': server('/api/todos'),
    },
    excluded: { 'call.ts:2 http': OTHER_SERVICE, 'call.ts:3 http': OTHER_SERVICE, 'server.js:3 http': 'nothing in the example calls it' },
  },
  'fetch-own-host': {
    lib: 'fetch', form: 'a URL with a host of this machine, of the network of containers, or known only at run time',
    files: {
      'call.ts': ["export const a = () => fetch('http://localhost:3000/api/todos'); // @http", "export const b = () => fetch('http://127.0.0.1/api/todos'); // @http", "export const c = () => fetch('http://backend:8080/api/todos'); // @http", 'export const d = (host) => fetch(`https://${host}:443/api/todos`); // @http', "export const e = () => fetch('https://sync.example.com/api/todos'); // @http"],
      'server.js': server('/api/todos'),
    },
    links: [1, 2, 3, 4, 5].map((n) => `call.ts:${n} -> server.js:3 http GET /api/todos fact`),
  },
  'fetch-unknown': {
    lib: 'fetch', form: 'a URL no constant tells',
    files: { 'call.ts': ["import { urlOf } from './gone';", 'export const load = (id) => fetch(urlOf(id)); // @http'] },
    unresolved: ['call.ts:2 http dynamic-key'],
  },
  'route-constant': {
    lib: 'Express', form: 'a route and an axios base written as constants of another file',
    files: {
      'paths.js': ["export const PATHS = { todos: '/todos' };", "export const BASE_URL = '/api';"],
      'server.js': ["import express from 'express';", "import { PATHS, BASE_URL } from './paths';", 'const app = express(); const r = express.Router(); app.use(BASE_URL, r);', 'r.get(PATHS.todos, handler); // @http'],
      'call.js': ["import axios from 'axios';", "import { BASE_URL } from './paths'; const api = axios.create({ baseURL: BASE_URL });", "export const load = () => api.get('/todos'); // @http"],
    },
    links: ['call.js:3 -> server.js:4 http GET /api/todos fact'],
  },
  'call-own-base': {
    lib: 'axios, ofetch', form: 'a base written at the call, in place of that of the client; one not known; and a whole URL, which takes none',
    files: {
      'env.ts': ["export const env = { API: 'http://localhost:5000/api/', gone: load() };"],
      'client.ts': ["import axios from 'axios';", "export const roles = axios.create({ baseURL: '/api/roles' });"],
      'call.ts': [
        "import { roles } from './client';", "import { env } from './env';", "export const mine = () => roles.get('me/permissions', { baseURL: env.API, signal }); // @http", "export const one = (id) => roles.get(`/${id}/permissions`, { signal }); // @http",
        "export const lost = () => roles.get('me/permissions', { baseURL: env.gone }); // @http", "export const todos = () => $fetch('/todos', { baseURL: '/api' }); // @http", "export const whole = () => roles.get('http://localhost/api/todos', { baseURL: '/v2' }); // @http",
      ],
      'mine.js': server('/api/me/permissions'), 'role.js': server('/api/roles/:id/permissions'), 'todos.js': server('/api/todos'),
    },
    links: ['call.ts:3 -> mine.js:3 http GET /api/me/permissions fact', 'call.ts:4 -> role.js:3 http GET /api/roles/:param/permissions fact', 'call.ts:6 -> todos.js:3 http GET /api/todos fact', 'call.ts:7 -> todos.js:3 http GET /api/todos fact'],
    unresolved: ['call.ts:5 http dynamic-key'],
  },
  'map-get-constant': {
    lib: 'JavaScript', form: 'Map.get with a constant of another file',
    files: { 'def.ts': ["export const KEY = 'todos';", 'export const cache = new Map();'], 'read.ts': ["import { KEY, cache } from './def';", 'export const a = () => cache.get(KEY); // @http', 'export const b = (m) => m.get(KEY); // @http'] },
    excluded: { 'read.ts:2 http': NOT_HTTP, 'read.ts:3 http': NOT_HTTP },
  },
  'fetch-wrapped': {
    lib: 'fetch', form: "the repository's own function around fetch",
    files: { 'def.ts': ['export const apiFetch = (path, init) => fetch(path, init); // @http'], 'call.ts': ["import { apiFetch } from './def';", "export const load = () => apiFetch('/api/todos'); // @http"], 'server.js': server('/api/todos') },
    links: ['call.ts:2 -> server.js:3 http GET /api/todos inferred'],
    unresolved: ['def.ts:1 http dynamic-key'],
  },
  'fetch-wrapped-base': {
    lib: 'fetch', form: 'a function that puts a base before the path it is given and passes on the options, called with a query string, a constant, a method and as itself in another file',
    files: {
      'env.ts': ['export const env = load();'],
      'def.ts': [
        "import { env } from './env';", 'export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {', '  const { headers, ...rest } = init;',
        "  const url = path.startsWith('http') ? path : `${env.apiBase}${path}`;", '  const run = () => fetch(url, { ...rest, headers }); // @http', '  let response = await run();',
        '  if (response.status === 401) response = await fetch(url, { ...rest, headers }); // @http', '  return response.json();', '}',
        "export const ping = () => request('/api/todos'); // @http",
      ],
      'call.ts': [
        "import { request as sendRequest } from './def';", "const ROOT = '/api/todos';", 'export const list = (q) => { const more = q ? `?${q}` : \'\'; return sendRequest<Todo[]>(`${ROOT}${more}`); }; // @http',
        "export const add = (todo) => sendRequest<{ id: string }>(ROOT, { method: 'POST', body: JSON.stringify(todo) }); // @http", 'export const one = (id) => sendRequest(`${ROOT}/${encodeURIComponent(id)}`); // @http', 'export const any = (id) => sendRequest(gone(id) + \'/x\'); // @http',
      ],
      'server.js': server('/api/todos'), 'add.js': server('/api/todos', 'post'), 'one.js': server('/api/todos/:id'),
    },
    links: ['call.ts:3 -> server.js:3 http GET /api/todos inferred', 'call.ts:4 -> add.js:3 http POST /api/todos inferred', 'call.ts:5 -> one.js:3 http GET /api/todos/:param inferred', 'def.ts:10 -> server.js:3 http GET /api/todos inferred'],
    unresolved: ['call.ts:6 http dynamic-key', 'def.ts:5 http dynamic-key', 'def.ts:7 http dynamic-key'],
  },
  'fetch-wrapped-options': {
    lib: 'fetch, axios', form: 'functions given the method or an object with the URL, or whose verb is their own',
    files: {
      'def.ts': [
        "import axios from 'axios';", "const API = '/api';", 'export const send = (method, path, body) => fetch(`${API}${path}`, { method, body }); // @http',
        'export function call({ url, method = "GET" }) { return fetch(API + url, { method }); } // @http', 'export default async function remove(path) { return axios.delete(API + path); } // @http',
      ],
      'call.ts': ["import remove, { send, call } from './def';", "export const a = (todo) => send('PUT', '/todos', todo); // @http", "export const b = () => call({ url: '/todos' }); // @http", "export const c = (id) => remove(`/todos/${id}`); // @http"],
      'put.js': server('/api/todos', 'put'), 'get.js': server('/api/todos'), 'delete.js': server('/api/todos/:id', 'delete'),
    },
    links: ['call.ts:2 -> put.js:3 http PUT /api/todos inferred', 'call.ts:3 -> get.js:3 http GET /api/todos inferred', 'call.ts:4 -> delete.js:3 http DELETE /api/todos/:param inferred'],
    unresolved: [3, 4, 5].map((n) => `def.ts:${n} http no-literal`),
  },
  'fetch-wrapped-twice': {
    lib: 'fetch', form: 'functions around a function around fetch, each with a method of its own, in its file and in another',
    files: {
      'base.ts': ['export async function request(path, options) { return fetch(`/api${path}`, options); } // @http', "export const get = (path) => request(path, { method: 'GET' }); // @http", 'export const post = (path, body) => request(path, { method: "POST", body }); // @http'],
      'todos.ts': ["import { request } from './base';", "export const send = (path) => request(`/todos${path}`, { method: 'PUT' }); // @http"],
      'call.ts': ["import { get, post } from './base';", "import { send } from './todos';", "export const a = () => get('/todos'); // @http", "export const b = (todo) => post('/todos', todo); // @http", "export const c = () => send('/order'); // @http"],
      'get.js': server('/api/todos'), 'post.js': server('/api/todos', 'post'), 'put.js': server('/api/todos/order', 'put'),
    },
    links: ['call.ts:3 -> get.js:3 http GET /api/todos inferred', 'call.ts:4 -> post.js:3 http POST /api/todos inferred', 'call.ts:5 -> put.js:3 http PUT /api/todos/order inferred'],
    unresolved: ['base.ts:1 http no-literal', 'base.ts:2 http no-literal', 'base.ts:3 http no-literal'],
    excluded: { 'todos.ts:2 http': 'its own path goes on with what it is given, and no route is that alone' },
  },
  'fetch-method-constant': {
    lib: 'fetch, axios', form: 'a method in a constant of another file, given to fetch and to a function around it; and one known only at run time, which any route may take',
    files: {
      'verbs.ts': ["export const CHANGE = 'PUT';", "export const Verbs = { remove: 'delete' };", 'export const chosen = load();'],
      'def.ts': ['export const sendRequest = (method, path) => fetch(`/api${path}`, { method }); // @http'],
      'call.ts': [
        "import { CHANGE, Verbs, chosen } from './verbs';", "import { sendRequest } from './def';", "export const a = () => fetch('/api/todos', { method: CHANGE }); // @http", "export const b = () => fetch('/api/todos', { method: Verbs.remove }); // @http",
        "export const c = () => sendRequest(CHANGE, '/todos'); // @http", "export const d = (method) => fetch('/api/users', { method }); // @http", "export const e = () => sendRequest(chosen, '/users'); // @http", "export const f = () => sendRequest(pick(), '/users'); // @http",
      ],
      'get.js': server('/api/todos'), 'put.js': server('/api/todos', 'put'), 'delete.js': server('/api/todos', 'delete'), 'users.js': server('/api/users', 'post'),
    },
    links: ['call.ts:3 -> put.js:3 http PUT /api/todos fact', 'call.ts:4 -> delete.js:3 http DELETE /api/todos fact', 'call.ts:5 -> put.js:3 http PUT /api/todos inferred', 'call.ts:6 -> users.js:3 http POST /api/users inferred', 'call.ts:7 -> users.js:3 http POST /api/users inferred', 'call.ts:8 -> users.js:3 http POST /api/users inferred'],
    unresolved: ['def.ts:1 http no-literal'],
    excluded: { 'get.js:3 http': 'nothing in the example calls it' },
  },
  'fetch-method-several': {
    lib: 'fetch', form: 'a method and a URL chosen together, and a default beside a method known only at run time',
    files: {
      'call.ts': [
        'export async function save(id) {', "  const to = id ? { method: 'PATCH', url: `/api/links/${id}` } : { method: 'POST', url: '/api/links' };", '  return fetch(to.url, { method: to.method }); // @http x2', '}',
        "export const any = (options) => fetch('/api/proxy', { method: options.method ?? 'GET' }); // @http x2",
      ],
      'links.js': [...server('/api/links', 'post'), "app.get('/api/links', handler); // @http"], 'link.js': [...server('/api/links/:id', 'patch'), "app.delete('/api/links/:id', handler); // @http"],
      'proxy.js': [...server('/api/proxy'), "app.post('/api/proxy', handler); // @http"],
    },
    links: ['call.ts:3 -> link.js:3 http PATCH /api/links/:param inferred', 'call.ts:3 -> links.js:3 http POST /api/links inferred', 'call.ts:5 -> proxy.js:3 http GET /api/proxy inferred', 'call.ts:5 -> proxy.js:4 http POST /api/proxy inferred'],
    excluded: { 'links.js:4 http': 'no call may list them', 'link.js:4 http': 'no call may delete one' },
  },
  'fetch-not-wrapped': {
    lib: 'fetch', form: 'a function whose URL is its own but for a part, and one that sends nothing, each given a path',
    files: {
      'def.ts': ['export const todo = (id) => fetch(`/api/todos/${id}`); // @http', 'export const go = (path) => history.push(path);', "export const log = (path) => fetch('/api/log', { method: 'POST', body: path }); // @http"],
      'call.ts': ["import { todo, go, log } from './def';", "export const a = () => todo('/api/users');", "export const b = () => go('/api/users');", "export const c = () => log('/api/users');", "export const d = (go) => go('/api/users');"],
      'server.js': server('/api/users'), 'todo.js': server('/api/todos/:id'), 'log.js': server('/api/log', 'post'),
    },
    links: ['def.ts:1 -> todo.js:3 http GET /api/todos/:param fact', 'def.ts:3 -> log.js:3 http POST /api/log fact'],
    excluded: { 'server.js:3 http': 'nothing in the example calls it' },
  },
  'map-get': {
    lib: 'JavaScript', form: 'Map.get, imported and local, at the top of a file and in a function',
    files: {
      'def.ts': ['export const cache = new Map();'],
      'read.ts': ["import { cache } from './def';", "export const one = () => cache.get('users'); // @http", 'const seen = new Map();', 'export const two = (id) => seen.get(`users/${id}`); // @http', 'export const three = (id) => cache.get(`/users/${id}`); // @http', 'export function four(ids) {', '  const met = new Map();', '  return ids.filter((id) => met.get(`/users/${id}`)); // @http', '}'],
      'server.js': server('/users/:id'),
    },
    excluded: { ...Object.fromEntries([2, 4, 5, 8].map((n) => [`read.ts:${n} http`, NOT_HTTP])), 'server.js:3 http': 'nothing in the example calls it' },
  },

  // --- Angular: NgRx ---
  'ngrx-action': {
    lib: 'NgRx', form: 'createAction imported by name',
    files: { 'def.ts': ["import { createAction } from '@ngrx/store';", "export const load = createAction('[Todo] Load');"], ...action("import { load } from './def';", 'load', 'load()') },
    links: W_R('[Todo] Load'),
  },
  'ngrx-namespace': {
    lib: 'NgRx', form: 'A.load through import * as A',
    files: { 'def.ts': ["import { createAction } from '@ngrx/store';", "export const load = createAction('[Todo] Load');"], ...action("import * as A from './def';", 'A.load', 'A.load()') },
    links: W_R('[Todo] Load'),
  },
  'ngrx-renamed': {
    lib: 'NgRx', form: 'import { load as l }',
    files: { 'def.ts': ["import { createAction } from '@ngrx/store';", "export const load = createAction('[Todo] Load');"], ...action("import { load as l } from './def';", 'l', 'l()') },
    links: W_R('[Todo] Load'),
  },
  'ngrx-on-several': {
    lib: 'NgRx', form: 'on(a, b, reducer)',
    files: {
      'def.ts': ["import { createAction } from '@ngrx/store';", "export const load = createAction('[Todo] Load');", "export const reload = createAction('[Todo] Reload');"],
      'read.ts': [NGRX, "import { load, reload } from './def';", 'export const reducer = createReducer(init, on(load, reload, (s) => s)); // @state x2'],
      'write.ts': ["import { load, reload } from './def';", 'export const one = (store) => store.dispatch(load()); // @state', 'export const two = (store) => store.dispatch(reload()); // @state'],
    },
    links: ['write.ts:2 -> read.ts:3 state action/[Todo] Load fact', 'write.ts:3 -> read.ts:3 state action/[Todo] Reload fact'],
  },
  'ngrx-group': {
    lib: 'NgRx', form: 'createActionGroup',
    files: {
      'def.ts': ["import { createActionGroup, emptyProps } from '@ngrx/store';", "export const TodoActions = createActionGroup({ source: 'Todo', events: { 'Load Todos': emptyProps() } });"],
      ...action("import { TodoActions } from './def';", 'TodoActions.loadTodos', 'TodoActions.loadTodos()'),
    },
    links: W_R('[Todo] Load Todos'),
  },
  'ngrx-destructured': {
    lib: 'NgRx', form: "actions destructured from the repository's own factory",
    files: {
      'factory.ts': ["import { createAction } from '@ngrx/store';", 'export const makeActions = (name: string) => [createAction(`${name} Start`), createAction(`${name} Done`)];'],
      'def.ts': ["import { makeActions } from './factory';", "export const [start, done] = makeActions('[Todo] Load');"],
      ...action("import { done } from './def';", 'done', 'done()'),
    },
    links: W_R('[Todo] Load Done'),
  },
  'ngrx-wrapped': {
    lib: 'NgRx', form: 'a function around an action creator',
    files: {
      'def.ts': ["import { createAction } from '@ngrx/store';", "export const inner = createAction('[Todo] Load');", 'export const load = () => inner();'],
      'read.ts': [NGRX, "import { inner } from './def';", 'export const reducer = createReducer(init, on(inner, (s) => s)); // @state'],
      'write.ts': ["import { Store } from '@ngrx/store';", "import { load } from './def';", 'export const run = (store) => store.dispatch(load()); // @state'],
    },
    links: W_R('[Todo] Load', 'inferred'),
  },
  'ngrx-class': {
    lib: 'NgRx', form: 'class actions: ofType(Actions.LOAD), dispatch(new Actions.Load())',
    files: {
      'def.ts': ["export const LOAD = '[Todo] Load';", 'export class Load { readonly type = LOAD; constructor(public payload?: object) {} }', 'export class Untyped { }'],
      'read.ts': ["import { ofType } from '@ngrx/effects';", "import * as Actions from './def';", 'export const load$ = (actions$) => actions$.pipe(ofType(Actions.LOAD)); // @state'],
      'write.ts': ["import { Store } from '@ngrx/store';", "import * as Actions from './def';", 'export const run = (store) => store.dispatch(new Actions.Load()); // @state', 'export const again = (store, id) => {', '  const action = new Actions.Load({ id });', '  store.dispatch(action); // @state', '};', 'export const bare = (store) => store.dispatch(new Actions.Untyped()); // @state'],
    },
    links: [...W_R('[Todo] Load'), 'write.ts:6 -> read.ts:3 state action/[Todo] Load fact'],
    unsure: ['write.ts:8 state redux dispatch x1'],
  },
  'ngrx-signals-events': {
    lib: 'NgRx Signals', form: 'eventGroup, handled in withReducer and sent by a Dispatcher',
    files: {
      'def.ts': ["import { eventGroup, type } from '@ngrx/signals/events';", "export const todoEvents = eventGroup({ source: 'Todo Page', events: { opened: type<void>() } });"],
      'read.ts': ["import { on, withReducer } from '@ngrx/signals/events';", "import { todoEvents } from './def';", 'export const feature = withReducer(on(todoEvents.opened, () => ({}))); // @state'],
      'write.ts': ["import { Dispatcher } from '@ngrx/signals/events';", "import { todoEvents } from './def';", 'export const run = (dispatcher: Dispatcher) => dispatcher.dispatch(todoEvents.opened()); // @state'],
    },
    links: W_R('[Todo Page] opened'),
  },
  'ngrx-signals-event': {
    lib: 'NgRx Signals', form: 'one event made by event(), and a function of the repository of that name',
    files: {
      'def.ts': ["import { event } from '@ngrx/signals/events';", "export const opened = event('[Todo Page] Opened');"],
      'own.ts': ['export function event(name) {', '  return registry.find(name);', '}', "export const closed = event('[Todo Page] Opened');"],
      'read.ts': ["import { on, withReducer } from '@ngrx/signals/events';", "import { opened } from './def';", 'export const feature = withReducer(on(opened, () => ({}))); // @state'],
      'write.ts': ["import { opened } from './def';", "import { closed } from './own';", 'export const run = (dispatcher) => dispatcher.dispatch(opened()); // @state', 'export const no = (dispatcher) => dispatcher.dispatch(closed()); // @state'],
    },
    links: W_R('[Todo Page] Opened'),
    unsure: ['write.ts:4 state redux dispatch x1'],
  },
  'dispatch-not-action': {
    lib: 'DOM and editors', form: 'dispatch on an object that is no store',
    files: {
      'def.ts': ["import { createAction } from '@ngrx/store';", "export const load = createAction('[Todo] Load');"],
      'read.ts': [NGRX, "import { load } from './def';", 'export const reducer = createReducer(init, on(load, (s) => s)); // @state'],
      'write.ts': ['export const type = (view) => {', '  const change = view.state.tr;', '  view.dispatch(change); // @state', '};', "export const tell = (target) => target.dispatch(new Event('load')); // @state", 'export const go = (navigation) => navigation.dispatch(StackActions.pop()); // @state', 'export const send = (store, action) => store.dispatch(action); // @state'],
    },
    excluded: { 'read.ts:3 state': 'nothing in the example sends it', 'write.ts:5 state': NOT_ACTION, 'write.ts:6 state': NOT_ACTION, 'write.ts:7 state': 'counted with the first' },
    unsure: ['write.ts:3 state redux dispatch x4'],
  },
  'component-store-select': {
    lib: 'NgRx', form: 'select of the global store, and of the component store a class is itself',
    files: {
      'module.ts': ["export const feature = StoreModule.forFeature('albums', reducer); // @state"],
      'facade.ts': ['export class Facade {', '  constructor(private store: Store) {}', '  albums$ = this.store.select((s) => s.albums); // @state', '}'],
      'search.store.ts': ["import { ComponentStore } from '@ngrx/component-store';", 'export class SearchStore extends ComponentStore<SearchState> {', '  readonly albums$ = this.select((s) => s.albums); // @state', '}'],
    },
    links: ['module.ts:1 -> facade.ts:3 state store/albums fact'],
    excluded: { 'search.store.ts:3 state': 'the state it selects is its own' },
  },
  'tanstack-cells': {
    lib: 'TanStack Query', form: 'keys of one cell with slashes in it, compared cell by cell, written in place and made by functions of another file',
    files: {
      'keys.ts': ['export const one = ({ id }) => [`/api/users/${id}`] as const;', 'export const roles = ({ id }) => [`/api/users/${id}/roles`] as const;', "export const all = (params) => ['/api/users', ...(params ? [params] : [])] as const;"],
      'one.tsx': ["import { one } from './keys';", 'export const useOne = (id) => useQuery({ queryKey: one({ id }), queryFn }); // @state'],
      'roles.tsx': ["import { roles } from './keys';", 'export const useRoles = (id) => useQuery({ queryKey: roles({ id }), queryFn }); // @state', "export const useTeam = () => useQuery({ queryKey: ['/api/team/roles'], queryFn }); // @state"],
      'write.ts': ["import { one, all } from './keys';", 'export const a = (id) => queryClient.invalidateQueries({ queryKey: one({ id }) }); // @state', 'export const b = () => queryClient.invalidateQueries({ queryKey: all() }); // @state', "export const c = () => queryClient.invalidateQueries({ queryKey: ['/api/team'] }); // @state"],
    },
    links: ['write.ts:2 -> one.tsx:2 state query/api/users/:param fact'],
    excluded: { 'roles.tsx:2 state': 'its one cell is another', 'roles.tsx:3 state': 'its one cell is another', 'write.ts:3 state': 'no query has that cell', 'write.ts:4 state': 'no query has that cell' },
  },
  'tanstack-object-cell': {
    lib: 'TanStack Query', form: 'an id where another key has an object, made by functions and written in place',
    files: {
      'one.ts': ["export const oneOptions = (todoId: string) => queryOptions({ queryKey: ['todos', todoId], queryFn }); // @state"],
      'page.ts': ["export const pageOptions = ({ page }) => queryOptions({ queryKey: ['todos', { page }], queryFn }); // @state"],
      'write.ts': ["import { oneOptions } from './one';", 'export const a = (todo) => queryClient.refetchQueries({ queryKey: oneOptions(todo.id).queryKey }); // @state', "export const b = (todo) => queryClient.refetchQueries({ queryKey: ['todos', todo.id] }); // @state", "export const c = (filter) => queryClient.refetchQueries({ queryKey: ['todos', filter] }); // @state"],
    },
    links: ['write.ts:2 -> one.ts:1 state query/todos/:param fact', 'write.ts:3 -> one.ts:1 state query/todos/:param fact', 'write.ts:4 -> one.ts:1 state query/todos/:param fact', 'write.ts:4 -> page.ts:1 state query/todos/:param fact'],
  },
  'tanstack-object-cell-chosen': {
    lib: 'TanStack Query', form: 'an id and an object, each in one of the keys a condition chooses',
    files: {
      'one.ts': ["export const useOne = (todoId) => useQuery({ queryKey: todoId ? ['todos', todoId] : ['todos'], queryFn }); // @state"],
      'page.ts': ["export const usePage = ({ page }) => useQuery({ queryKey: page ? ['todos', { page }] : ['todos'], queryFn }); // @state"],
      'any.ts': ["export const useAny = (what) => useQuery({ queryKey: what && ['todos', what], queryFn }); // @state"],
      'write.ts': ["export const a = (todo) => queryClient.refetchQueries({ queryKey: ['todos', todo.id] }); // @state", "export const b = (page) => queryClient.refetchQueries({ queryKey: page ? ['todos', { page }] : ['other'] }); // @state"],
    },
    links: ['write.ts:1 -> one.ts:1 state query/todos/:param inferred', 'write.ts:1 -> any.ts:1 state query/todos/:param fact', 'write.ts:2 -> page.ts:1 state query/todos/:param inferred', 'write.ts:2 -> any.ts:1 state query/todos/:param inferred'],
  },
  'tanstack-object-cell-ids': {
    lib: 'TanStack Query', form: 'an object where another key has an id of another name than id',
    files: {
      'one.ts': ["export const useOne = (did) => useQuery({ queryKey: ['profile', did], queryFn }); // @state"],
      'kept.ts': ["export const useKept = (did) => useQuery({ queryKey: ['profile', { did }, { version: 1 }], queryFn }); // @state"],
      'keys.ts': ["export const profileKey = (did: string) => ['profile', did];"],
      'write.ts': [
        "import { profileKey } from './keys';", "export const a = (user) => queryClient.invalidateQueries({ queryKey: ['profile', user.did] }); // @state", 'export const b = (actorDid) => queryClient.invalidateQueries({ queryKey: profileKey(actorDid) }); // @state',
        "export const c = (userUuid) => queryClient.invalidateQueries({ queryKey: ['profile', userUuid] }); // @state", "export const d = () => queryClient.invalidateQueries({ queryKey: ['profile'] }); // @state",
        "export const e = (user) => queryClient.invalidateQueries({ queryKey: profileKey(user.did ?? '') }); // @state", "export const f = (user) => queryClient.invalidateQueries({ queryKey: ['profile', user.did ?? ''] }); // @state",
        "export const g = (user) => queryClient.invalidateQueries({ queryKey: ['profile', user?.did!] }); // @state",
      ],
    },
    links: [...[2, 3, 4, 5, 6, 7, 8].map((n) => `write.ts:${n} -> one.ts:1 state query/profile/:param fact`), 'write.ts:5 -> kept.ts:1 state query/profile/:param/:param fact'],
  },
  'tanstack-spread-tuple': {
    lib: 'TanStack Query', form: 'a key ending in a parameter spread, whose type says what its first cell is',
    files: {
      'page.ts': ["export const usePage = ({ page }) => useQuery({ queryKey: ['todos', 'list', { page }], queryFn }); // @state"],
      'team.ts': ["export const useTeam = (team) => useQuery({ queryKey: ['todos', 'list', team, { all: true }], queryFn }); // @state"],
      'write.ts': [
        "export function a(base: Prefixes<[team: string, params: { all?: boolean }]>) { return queryClient.invalidateQueries({ queryKey: ['todos', 'list', ...base] }); } // @state",
        "export const b = (base: [string]) => queryClient.invalidateQueries({ queryKey: ['todos', 'list', ...base] }); // @state",
        "export const c = (base: [params: { page: number }]) => queryClient.invalidateQueries({ queryKey: ['todos', 'list', ...base] }); // @state",
        "export const d = (base) => queryClient.invalidateQueries({ queryKey: ['todos', 'list', ...base] }); // @state",
        "export const e = (base: [team?: string]) => queryClient.invalidateQueries({ queryKey: ['todos', 'list', ...base] }); // @state",
        "export const f = (base: [string] | [params: { page: number }]) => queryClient.invalidateQueries({ queryKey: ['todos', 'list', ...base] }); // @state",
        "export const g = (base: [string?]) => queryClient.invalidateQueries({ queryKey: ['todos', 'list', ...base] }); // @state",
      ],
    },
    links: [
      ...[1, 2, 3, 4, 5, 6, 7].map((n) => `write.ts:${n} -> team.ts:1 state query/todos/list/:param/:param fact`), ...[3, 4, 5, 6, 7].map((n) => `write.ts:${n} -> page.ts:1 state query/todos/list/:param fact`),
    ],
  },
  'tanstack-destructured': {
    lib: 'TanStack Query', form: 'methods taken out of the client, and functions of the repository with their names',
    files: {
      'read.ts': ["import { useQuery } from '@tanstack/react-query';", "export const useTodos = () => useQuery({ queryKey: ['todos'], queryFn }); // @state"],
      'write.ts': ["import { useQueryClient } from '@tanstack/react-query';", 'export function useSave() {', '  const { invalidateQueries } = useQueryClient();', "  return () => invalidateQueries({ queryKey: ['todos'] }); // @state", '}'],
      'own.ts': ['function invalidateQueries(options) { log(options); }', "export const save = () => invalidateQueries({ queryKey: ['todos'] }); // @state"],
    },
    links: ['write.ts:4 -> read.ts:2 state query/todos fact'],
    excluded: { 'own.ts:2 state': 'a function of the file itself' },
  },
  'library-other-name': {
    lib: 'TanStack Query, Redux', form: 'a function of a library under another name: renamed or of a namespace in the import, or given back by one and kept as something else',
    files: {
      'read.ts': ["import { useQuery as ask } from '@tanstack/react-query';", "import * as RQ from '@tanstack/react-query';", "export const useTodos = () => ask({ queryKey: ['todos'], queryFn }); // @state", "export const useTeams = () => RQ.useQuery({ queryKey: ['teams'], queryFn }); // @state", "export const other = (ask) => ask({ queryKey: ['todos'] }); // @state"],
      'write.ts': ["import { useQueryClient } from '@tanstack/react-query';", "export function useSave() { const client = useQueryClient(); return () => { client.setQueryData(['todos'], []); }; } // @state", "export function useJoin() { const client = useQueryClient(); return () => { client.setQueryData(['teams'], []); }; } // @state"],
      'send.ts': ["import { useDispatch as useSend } from 'react-redux';", "export function useAdd() { const send = useSend<Send>(); return () => send({ type: 'todos/add' }); } // @state", "export const log = (send) => send({ type: 'todos/add' }); // @state"],
      'both.ts': ["import { useDispatch } from 'react-redux';", 'export function useAny() { const dispatch = useDispatch(); return dispatch; }', 'export const pass = (dispatch, what) => dispatch(what); // @state'],
      'cases.ts': ["export const cases = (b) => b.addCase('todos/add', (s) => s); // @state"],
    },
    links: ['write.ts:2 -> read.ts:3 state query/todos fact', 'write.ts:3 -> read.ts:4 state query/teams fact', 'send.ts:2 -> cases.ts:1 state action/todos/add fact'],
    unsure: ['both.ts:3 state redux dispatch x1'],
    excluded: { 'read.ts:5 state': 'a parameter with the name of the import', 'send.ts:3 state': 'a parameter with the name another function keeps it by' },
  },
  'state-in-tests': {
    lib: 'TanStack Query', form: 'a write without a key, in the app and in a test; a write of a test with a key; and two tests of one key',
    files: {
      'read.tsx': ["export const useTodos = () => useQuery({ queryKey: ['todos'], queryFn }); // @state"],
      'reset.ts': ['export const reset = (queryClient) => queryClient.invalidateQueries(); // @state'],
      'all.test.tsx': ["test('all', () => queryClient.refetchQueries()); // @state"],
      'one.test.tsx': ["test('one', () => queryClient.setQueryData(['todos'], [])); // @state"],
      'two.spec.tsx': ["test('two', () => queryClient.getQueryData(['todos'])); // @state"],
    },
    links: ['reset.ts:1 -> read.tsx:1 state query/todos fact', 'one.test.tsx:1 -> read.tsx:1 state query/todos fact'],
    excluded: { 'all.test.tsx:1 state': 'it reaches the client of the test alone', 'two.spec.tsx:1 state': 'no other test runs with it' },
  },
  'dispatch-any-receiver': {
    lib: 'NgRx', form: 'an action sent through an object not named a store',
    files: {
      'def.ts': ["import { createAction } from '@ngrx/store';", "export const load = createAction('[Todo] Load');"],
      'read.ts': [NGRX, "import { load } from './def';", 'export const reducer = createReducer(init, on(load, (s) => s)); // @state'],
      'write.ts': ['', "import { load } from './def';", 'export const run = (state$) => state$.dispatch(load()); // @state'],
    },
    links: W_R('[Todo] Load'),
  },
  'on-not-ngrx': {
    lib: 'jQuery and Solid', form: 'a function called on that is not of NgRx',
    files: {
      'own.js': ['function on(elem, types, fn) { return elem.add(types, fn); }', 'export const bind = (elem, types, fn) => on(elem, types, fn); // @state x2'],
      'solid.ts': ["import { on, createEffect } from 'solid-js';", 'export const watch = (value, run) => createEffect(on(value, () => run())); // @state'],
      'read.ts': ["import { on } from '@ngrx/store';", 'export const handle = (action, run) => on(action, run); // @state'],
    },
    unresolved: ['read.ts:2 state dynamic-key'],
    excluded: { 'own.js:2 state': 'a function of the file itself', 'solid.ts:2 state': 'it watches a value' },
  },

  // --- Where a call comes from ---
  'origin-followed': {
    lib: 'Redux, TanStack Query', form: 'a store and a hook of another file, a type written for a parameter, and one injected',
    files: {
      'store.ts': ["import { configureStore, createAction } from '@reduxjs/toolkit';", "import { useDispatch, useSelector } from 'react-redux';", 'export const store = configureStore({ reducer });', 'export const useAppDispatch = () => useDispatch<AppDispatch>();', 'export type AppDispatch = typeof store.dispatch;', "export const load = createAction('todos/load');"],
      'read.ts': ["import { load } from './store';", 'export const cases = (b) => b.addCase(load, (s) => s); // @state'],
      'write.ts': [
        "import { store, useAppDispatch, load } from './store';", "import type { AppDispatch } from './store';", 'export const a = (what) => store.dispatch(what); // @state',
        'export const b = (what: string) => { const dispatch = useAppDispatch(); dispatch({ type: what }); }; // @state', 'export const c = (dispatch: AppDispatch, what) => dispatch(what); // @state',
      ],
      'effects.ts': ["import { Store } from '@ngrx/store';", 'export class Effects {', '  private store = inject(Store);', '  a(what) { this.store.dispatch(what); } // @state', '}', 'export class More { constructor(private readonly bus: Store<State>) {}', '  b(what) { this.bus.dispatch(what); } // @state', '}'],
    },
    unresolved: ['effects.ts:4 state dynamic-key', 'effects.ts:7 state dynamic-key', 'write.ts:3 state dynamic-key', 'write.ts:4 state dynamic-key', 'write.ts:5 state dynamic-key'],
    excluded: { 'read.ts:2 state': 'nothing in the example sends it' },
  },
  'dispatch-own': {
    lib: 'Redux', form: 'a dispatch the file makes itself: of its own, passing on to the store, and one of a test that sends an action',
    files: {
      'def.ts': ["import { createAction } from '@reduxjs/toolkit';", "export const load = createAction('todos/load');"],
      'read.ts': ["import { load } from './def';", 'export const cases = (b) => b.addCase(load, (s) => s); // @state'],
      'own.ts': ['const dispatch = (event) => listeners.forEach((l) => l(event));', "export const tell = () => dispatch({ type: 'resize' }); // @state", 'export const any = (what) => dispatch(what); // @state'],
      'e2e.ts': ['const dispatch = async (page, action) => { await page.evaluate((a) => window.helpers.store.dispatch(a), action); }; // @state', "export const send = (page) => dispatch(page, { type: 'todos/load' }); // @state"],
      'local.tsx': ["import { useReducer } from 'react';", 'export function useForm(what) { const [form, dispatch] = useReducer(reduce, {}); return () => dispatch(what); } // @state'],
      'pass.ts': ["import { store } from './made';", 'const dispatch = (action) => store.dispatch(action); // @state', "export const tell = () => dispatch({ type: 'todos/load' }); // @state"],
      'made.ts': ["import { configureStore } from '@reduxjs/toolkit';", 'export const store = configureStore({ reducer });'],
      'one.test.ts': ["import { load } from './def';", 'const dispatch = (action) => harness.run(action);', "test('one', () => dispatch(load())); // @state"],
    },
    links: ['e2e.ts:2 -> read.ts:2 state action/todos/load fact', 'one.test.ts:3 -> read.ts:2 state action/todos/load fact', 'pass.ts:3 -> read.ts:2 state action/todos/load fact'],
    unresolved: ['pass.ts:2 state dynamic-key'],
    unsure: ['e2e.ts:1 state redux dispatch x1'],
    excluded: { 'own.ts:2 state': 'a function of the file itself', 'own.ts:3 state': 'a function of the file itself', 'local.tsx:2 state': 'the state of one component' },
  },
  'origin-other': {
    lib: 'TanStack Query, SWR', form: 'the names of a library on what is of another package, and on what no file says the origin of',
    files: {
      'read.tsx': ["import useSWR from 'swr';", "export const useTodos = () => useSWR(['todos', 1], load); // @http @state", "export const useOther = () => useSWR('other', load); // @http @state"],
      'editor.ts': ["import { mutate } from 'made-up-editor';", "export const a = () => mutate('other'); // @state"],
      'handed.ts': ["export const b = ({ mutate }) => mutate('other'); // @state", "export const c = ({ mutate }) => mutate('gone'); // @state", 'export const d = ({ mutate }, id) => mutate({ id }); // @state'],
    },
    links: ['handed.ts:1 -> read.tsx:3 state swr/other fact'],
    unsure: ['handed.ts:2 state swr mutate x2'],
    excluded: { 'read.tsx:2 state': 'nothing writes this key', 'read.tsx:2 http': 'the example has no server', 'read.tsx:3 http': 'the example has no server', 'editor.ts:2 state': 'it is of another package', 'handed.ts:3 state': 'counted with the first' },
  },
  'origin-not-used': {
    lib: 'JavaScript', form: 'a name of a library in a repository that has nothing of it',
    files: { 'own.ts': ['export const save = (mutate) => mutate({ id: 1 }); // @state', "export const run = (bus) => bus.dispatch('saved'); // @state"] },
    excluded: { 'own.ts:1 state': 'no file has SWR', 'own.ts:2 state': 'no file has Redux' },
  },
  'http-mocked': {
    lib: 'msw', form: 'the handlers of a mocked server, which look like the calls of a client',
    files: {
      'mocks.ts': ["import { http, HttpResponse } from 'msw';", "export const all = http.get('/api/todos', () => HttpResponse.json([])); // @http", "export const add = http.post('/api/todos', () => HttpResponse.json({})); // @http", 'export const one = http.get(`${API}/api/todos`, () => HttpResponse.json({})); // @http'],
      'server.js': server('/api/todos'),
    },
    unsure: ['mocks.ts:2 http http http.get x2', 'mocks.ts:3 http http http.post x1'],
    excluded: { 'mocks.ts:4 http': 'counted with the first', 'server.js:3 http': 'nothing in the example calls it' },
  },
  'get-of-state': {
    lib: 'JavaScript', form: 'the get of a Map kept in a state or a field, with a key made of values',
    files: {
      'read.ts': ['export const a = (state, host, token) => state.tokens.get(`${host} ${token}`); // @http', 'export const b = (state, name) => state.values.get(name + ".value"); // @http', 'export class Seen {', '  private readonly seen = new Map<string, number>();', '  one(id) { return this.seen.get(`/todos/${id}`); } // @http', '}'],
      'server.js': server('/todos/:id'),
    },
    excluded: { ...Object.fromEntries([1, 2, 5].map((n) => [`read.ts:${n} http`, NOT_HTTP])), 'server.js:3 http': 'nothing in the example calls it' },
  },

  // --- Angular: HTTP ---
  'angular-http': {
    lib: 'HttpClient', form: 'a URL written in the call',
    files: { 'call.ts': ['export class Todos {', '  constructor(private http: HttpClient) {}', "  load() { return this.http.get<Todo[]>('/api/todos'); } // @http", '}'], 'server.js': server('/api/todos') },
    links: ['call.ts:3 -> server.js:3 http GET /api/todos inferred'],
  },
  'angular-field-url': {
    lib: 'HttpClient', form: 'a URL kept in a class field',
    files: { 'call.ts': ['export class Todos {', "  private readonly url = '/api/todos';", '  constructor(private http: HttpClient) {}', '  load() { return this.http.get<Todo[]>(this.url); } // @http', '}'], 'server.js': server('/api/todos') },
    links: ['call.ts:4 -> server.js:3 http GET /api/todos inferred'],
  },
  'angular-environment-base': {
    lib: 'HttpClient', form: 'baseUrl = environment.apiUrl with a path added',
    files: {
      'environment.ts': ["export const environment = { production: false, apiUrl: 'http://localhost:5000/api/' };"],
      'call.ts': ["import { environment } from './environment';", 'export class Todos {', '  private readonly baseUrl = environment.apiUrl;', '  constructor(private http: HttpClient) {}', "  load() { return this.http.get<Todo[]>(this.baseUrl + 'todos'); } // @http", '}'],
      'server.js': server('/api/todos'),
    },
    links: ['call.ts:5 -> server.js:3 http GET /api/todos inferred'],
  },
  'angular-field-changed': {
    lib: 'HttpClient', form: 'a class field set again after it is made',
    files: { 'call.ts': ['export class Todos {', "  private url = '/api/todos';", '  constructor(private http: HttpClient) { this.url = other(); }', "  load() { return this.http.get<Todo[]>(this.url + '/all'); } // @http", '}'] },
    unresolved: ['call.ts:4 http dynamic-key'],
  },
  'angular-field-handed': {
    lib: 'HttpClient', form: 'fields left empty for whoever makes the component to fill, one with a default, and an empty one of its own',
    files: {
      'environment.ts': ["export const environment = { apiUrl: 'http://localhost:5000/api/' };"],
      'call.ts': [
        "import { environment } from './environment';", 'export class Members { private url = environment.apiUrl;', "  @Input() roleId = '';", "  userId = '';", "  @Input() part = 'users';", "  private base = '';", '  constructor(private http: HttpClient) {}',
        '  all() { return this.http.get(`${this.url}roles/${this.roleId}/users`); } // @http', '  add(id) { return this.http.put(`${this.url}roles/${this.roleId}/users/${id}`, null); } // @http',
        '  roles() { return this.http.get(`${this.url}users/${this.userId}/roles`); } // @http', '  parts() { return this.http.get(`${this.url}roles/${this.roleId}/${this.part}`); } // @http',
        '  list() { return this.http.get(`${this.url}${this.base}roles`); } // @http', '}',
      ],
      'members.js': server('/api/roles/:id/users'), 'add.js': server('/api/roles/:id/users/:user', 'put'), 'role.js': server('/api/roles/:id'), 'roles.js': server('/api/users/:id/roles'), 'list.js': server('/api/roles'), 'proxy.js': server('/api/*', 'put'),
    },
    links: [
      'call.ts:8 -> members.js:3 http GET /api/roles/:param/users inferred', 'call.ts:9 -> add.js:3 http PUT /api/roles/:param/users/:param inferred', 'call.ts:10 -> roles.js:3 http GET /api/users/:param/roles inferred',
      'call.ts:11 -> members.js:3 http GET /api/roles/:param/users inferred', 'call.ts:12 -> list.js:3 http GET /api/roles inferred',
    ],
    excluded: { 'role.js:3 http': 'nothing in the example calls it', 'proxy.js:3 http': 'the call has a route of its own' },
  },
  'angular-http-resource': {
    lib: 'HttpClient', form: 'httpResource, given a URL or a request',
    files: {
      'call.ts': ["import { httpResource } from '@angular/common/http';", "export const all = httpResource(() => '/api/todos'); // @http", "export const same = httpResource(() => ({ url: '/api/todos', method: 'GET' })); // @http"],
      'server.js': server('/api/todos'),
    },
    links: ['call.ts:2 -> server.js:3 http GET /api/todos fact', 'call.ts:3 -> server.js:3 http GET /api/todos fact'],
  },
  'angular-http-resource-built': {
    lib: 'HttpClient', form: 'httpResource with a base in a field, no request under a condition, and a plain text answer',
    files: {
      'environment.ts': ["export const environment = { apiUrl: '/api/' };"],
      'call.ts': ["import { httpResource } from '@angular/common/http';", "import { environment } from './environment';", 'export class Todos {', '  baseUrl = environment.apiUrl;',
        "  all(on) { return httpResource<Todo[]>(() => on() ? this.baseUrl + 'todos' : undefined); } // @http",
        '  one(todo) { return httpResource.text(() => { // @http', '    const id = todo();', '    if (!id) return undefined;', '    return `${this.baseUrl}todos/${id}?full=1`;', '  }); }',
        "  find(body) { return httpResource(() => ({ url: this.baseUrl + 'todos', method: 'POST', body: body() })); } // @http", '  any(url) { return httpResource(() => url()); } // @http', '}'],
      'server.js': [...server('/api/todos'), "app.get('/api/todos/:id', handler); // @http", "app.post('/api/todos', handler); // @http"],
    },
    links: ['call.ts:11 -> server.js:5 http POST /api/todos fact', 'call.ts:5 -> server.js:3 http GET /api/todos fact', 'call.ts:6 -> server.js:4 http GET /api/todos/:param fact'],
    unresolved: ['call.ts:12 http dynamic-key'],
  },
  'get-key-not-url': {
    lib: 'Redis, js-cookie, chat clients', form: 'a key that is no URL, on an object imported from elsewhere; and a client handed in or imported',
    files: {
      'store.ts': ["import { Redis } from '@upstash/redis';", 'export const redis = new Redis();'],
      'call.ts': [
        "import { redis } from './store';", "import Cookies from 'js-cookie';", "import { client } from 'made-up-client';", 'export const a = (id) => redis.get(`import:list:${id}`); // @http', "export const b = () => Cookies.get('token'); // @http",
        'export const c = (thread, text) => thread.post(`echo: ${text} / done`); // @http', 'export const d = (http, id) => http.get(`/users/${id}`); // @http', "export const e = () => client.get('/users/me'); // @http", 'export const f = (http, base, id) => http.get(`${base}/users/${id}`); // @http', "export const g = (http, id) => http.get('/users/ ' + id); // @http",
      ],
      'server.js': server('/users/:id'),
    },
    links: ['call.ts:7 -> server.js:3 http GET /users/:param inferred', 'call.ts:10 -> server.js:3 http GET /users/:param inferred'],
    unresolved: ['call.ts:9 http dynamic-key'],
    unsure: ['call.ts:8 http http client.get x1'],
    excluded: { 'call.ts:4 http': NOT_HTTP, 'call.ts:5 http': NOT_HTTP, 'call.ts:6 http': NOT_HTTP },
  },
  'get-not-http': {
    lib: 'Cypress, ngx-translate, Angular forms', form: 'get on an object that is no HTTP client',
    files: {
      'call.ts': [
        "export const a = () => cy.get('.btn'); // @http", 'export const b = (id) => cy.get(`[data-id="${id}"]`); // @http', "export const c = () => cy.get('a[href=\"/todos\"]'); // @http",
        "export const d = (translate) => translate.get('MENU.HOME'); // @http", 'export const e = (translate, key) => translate.get(`MENU.${key}`); // @http',
        "export const f = (form) => form.get('email'); // @http", 'export const g = (form, i) => form.get(`rows.${i}`); // @http',
      ],
      'server.js': server('/:page'),
    },
    unresolved: ['server.js:3 http no-literal'],
    excluded: Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((n) => [`call.ts:${n} http`, NOT_HTTP])),
  },

  // --- .NET: controllers ---
  'aspnet-controller': {
    lib: 'ASP.NET', form: "the controller's own [Route], and a rooted action that ignores it",
    files: {
      'call.ts': ["export const list = () => fetch('/api/Users/list'); // @http", "export const ping = () => fetch('/ping'); // @http"],
      'UsersController.cs': ['[Route("api/[controller]")]', 'public class UsersController : ControllerBase {', '  [HttpGet("list")] public IActionResult List() => Ok(); // @http', '  [HttpGet("/ping")] public IActionResult Ping() => Ok(); // @http', '}'],
    },
    links: ['call.ts:1 -> UsersController.cs:3 http GET /api/Users/list fact', 'call.ts:2 -> UsersController.cs:4 http GET /ping fact'],
  },
  'aspnet-inherited-route': {
    lib: 'ASP.NET', form: '[Route] inherited from a base controller',
    files: {
      'BaseApiController.cs': ['namespace App;', '[Route("api/[controller]")]', 'public class BaseApiController : ControllerBase { }'],
      'UsersController.cs': ['namespace App;', 'public class UsersController : BaseApiController {', '  [HttpGet("list")] public IActionResult List() => Ok(); // @http', '  [HttpGet] public IActionResult All() => Ok(); // @http', '}'],
      'call.ts': ["export const list = () => fetch('/api/Users/list'); // @http", "export const all = () => fetch('/api/Users'); // @http"],
    },
    links: ['call.ts:1 -> UsersController.cs:3 http GET /api/Users/list fact', 'call.ts:2 -> UsersController.cs:4 http GET /api/Users fact'],
  },
  'aspnet-own-route-wins': {
    lib: 'ASP.NET', form: "a controller's own [Route] in place of its base's",
    files: {
      'BaseApiController.cs': ['namespace App;', '[Route("api/[controller]")]', 'public class BaseApiController : ControllerBase { }'],
      'UsersController.cs': ['namespace App;', '[Route("people")]', 'public class UsersController : BaseApiController {', '  [HttpGet("list")] public IActionResult List() => Ok(); // @http', '}'],
      'call.ts': ["export const right = () => fetch('/people/list'); // @http", "export const wrong = () => fetch('/api/Users/list'); // @http"],
    },
    links: ['call.ts:1 -> UsersController.cs:4 http GET /people/list fact'],
    excluded: { 'call.ts:2 http': 'no controller serves this URL' },
  },
  'aspnet-outside-base': {
    lib: 'ASP.NET', form: 'a base controller from a package',
    files: {
      'UsersController.cs': ['using Vendor.Web;', 'public class UsersController : VendorController {', '  [HttpGet("list")] public IActionResult List() => Ok(); // @http', '}'],
      'call.ts': ["export const list = () => fetch('/list'); // @http"],
    },
    unresolved: ['UsersController.cs:3 http base-unknown'],
    excluded: { 'call.ts:1 http': 'the only route has a prefix the repository does not say' },
  },
  'aspnet-inherited-far': {
    lib: 'ASP.NET', form: '[Route]s of the nearest base that has any, through a generic one without',
    files: {
      'RootController.cs': ['namespace App;', '[Route("root")]', 'public abstract class RootController : ControllerBase { }'],
      'ApiBase.cs': ['namespace App;', '[Route("api/[controller]")]', '[Route("v1/[controller]")]', 'public abstract class ApiBase : RootController { }'],
      'CrudBase.cs': ['namespace App;', 'public abstract class CrudBase<T> : ApiBase { }'],
      'OrdersController.cs': ['namespace App;', 'public class OrdersController : CrudBase<Order>, IOrders {', '  [HttpGet("{id}/lines")] public IActionResult Lines(int id) => Ok(); // @http', '}'],
      'call.ts': ['export const b = (id) => fetch(`/api/Orders/${id}/lines`); // @http', 'export const c = (id) => fetch(`/v1/Orders/${id}/lines`); // @http', 'export const d = (id) => fetch(`/root/${id}/lines`); // @http'],
    },
    links: ['call.ts:1 -> OrdersController.cs:3 http GET /api/Orders/:param/lines fact', 'call.ts:2 -> OrdersController.cs:3 http GET /v1/Orders/:param/lines fact'],
    excluded: { 'call.ts:3 http': 'a nearer base has routes of its own' },
  },
  'aspnet-class-action': {
    lib: 'ASP.NET', form: '[action] in the route of the class',
    files: {
      'UsersController.cs': ['[Route("api/[controller]/[action]")]', 'public class UsersController : ControllerBase {', '  [HttpGet] public IActionResult ListAsync() => Ok(); // @http', '  [HttpGet("{id}")] public IActionResult One(int id) => Ok(); // @http', '}'],
      'call.ts': ["export const list = () => fetch('/api/Users/List'); // @http", 'export const one = (id) => fetch(`/api/Users/One/${id}`); // @http'],
    },
    links: ['call.ts:1 -> UsersController.cs:3 http GET /api/Users/List fact', 'call.ts:2 -> UsersController.cs:4 http GET /api/Users/One/:param fact'],
  },
  'aspnet-partial-controller': {
    lib: 'ASP.NET', form: 'the [Route] on another part of a partial controller',
    files: {
      'UsersController.cs': ['namespace App;', '[Route("api/users")]', 'public partial class UsersController : ControllerBase { }'],
      'UsersController.List.cs': ['namespace App;', 'public partial class UsersController {', '  [HttpGet("list")] public IActionResult List() => Ok(); // @http', '}'],
      'call.ts': ["export const list = () => fetch('/api/users/list'); // @http"],
    },
    links: ['call.ts:1 -> UsersController.List.cs:3 http GET /api/users/list fact'],
  },
  'aspnet-no-prefix': {
    lib: 'ASP.NET', form: 'no [Route] up to the class of the framework: the action template is the whole URL, and without one the URL is conventional',
    files: {
      'CartController.cs': ['public class CartController : Controller {', '  [HttpGet("cart")] public IActionResult Index() => View(); // @http', '  [HttpPost] public IActionResult Add() => Ok(); // @http', '}'],
      'call.ts': ["export const cart = () => fetch('/cart'); // @http"],
    },
    links: ['call.ts:1 -> CartController.cs:2 http GET /cart fact'],
    unresolved: ['CartController.cs:3 http base-unknown'],
  },
  'aspnet-abstract-action': {
    lib: 'ASP.NET', form: 'an action of an abstract controller, served under the routes of the classes extending it',
    files: {
      'LogBase.cs': ['namespace App;', 'public abstract class LogBase : ControllerBase {', '  [HttpGet("files")] public IActionResult Files() => Ok(); // @http', '}'],
      'call.ts': ["export const files = () => fetch('/files'); // @http"],
    },
    unresolved: ['LogBase.cs:3 http base-unknown'],
    excluded: { 'call.ts:1 http': 'no class serves the action at the root' },
  },
  'aspnet-abstract-served': {
    lib: 'ASP.NET', form: 'actions of an abstract controller, one route for each class that extends it, near or through a generic one',
    files: {
      'LogBase.cs': ['namespace App;', '[Route("base/[controller]")]', 'public abstract class LogBase : ControllerBase {', '  [HttpGet("files")] public IActionResult Files() => Ok(); // @http', '  [HttpGet("[controller]/info")] public IActionResult Info() => Ok(); // @http', '}'],
      'TypedLogs.cs': ['namespace App;', 'public abstract class TypedLogs<T> : LogBase { }'],
      'AppLogController.cs': ['namespace App;', '[Route("api/log/app")]', 'public class AppLogController : LogBase { }'],
      'DbLogController.cs': ['namespace App;', 'public class DbLogController : TypedLogs<Row> { }'],
      'call.ts': ["export const app = () => fetch('/api/log/app/files'); // @http", "export const db = () => fetch('/base/DbLog/files'); // @http", "export const info = () => fetch('/base/DbLog/DbLog/info'); // @http", "export const none = () => fetch('/base/LogBase/files'); // @http"],
    },
    links: ['call.ts:1 -> LogBase.cs:4 http GET /api/log/app/files fact', 'call.ts:2 -> LogBase.cs:4 http GET /base/DbLog/files fact', 'call.ts:3 -> LogBase.cs:5 http GET /base/DbLog/DbLog/info fact'],
    excluded: { 'call.ts:4 http': 'nothing is an abstract class itself' },
  },
  'aspnet-extended-action': {
    lib: 'ASP.NET', form: 'actions of a controller that is served itself and extended, one of them overridden at the same URL',
    files: {
      'ItemsController.cs': ['namespace App;', '[Route("api/[controller]")]', 'public class ItemsController : ControllerBase {', '  [HttpGet("list")] public virtual IActionResult List() => Ok(); // @http', '  [HttpGet("count")] public IActionResult Count() => Ok(); // @http', '}'],
      'PartsController.cs': ['namespace App;', 'public class PartsController : ItemsController {', '  [HttpGet("list")] public override IActionResult List() => Ok(); // @http', '}'],
      'call.ts': ["export const items = () => fetch('/api/Items/list'); // @http", "export const parts = () => fetch('/api/Parts/list'); // @http", "export const count = () => fetch('/api/Parts/count'); // @http"],
    },
    links: ['call.ts:1 -> ItemsController.cs:4 http GET /api/Items/list fact', 'call.ts:2 -> PartsController.cs:3 http GET /api/Parts/list fact', 'call.ts:3 -> ItemsController.cs:5 http GET /api/Parts/count fact'],
  },
  'aspnet-overridden-action': {
    lib: 'ASP.NET', form: 'an abstract action every class extending it overrides under the same template',
    files: {
      'LogBase.cs': ['namespace App;', 'public abstract class LogBase : ControllerBase {', '  [HttpGet("files")] public abstract IActionResult Files(); // @http', '}'],
      'AppLogController.cs': ['namespace App;', '[Route("api/log")]', 'public class AppLogController : LogBase {', '  [HttpGet("files")] public override IActionResult Files() => Ok(); // @http', '}'],
      'call.ts': ["export const files = () => fetch('/api/log/files'); // @http"],
    },
    links: ['call.ts:1 -> AppLogController.cs:4 http GET /api/log/files fact'],
    excluded: { 'LogBase.cs:3 http': 'the class serving it has its own' },
  },
  'aspnet-own-attribute': {
    lib: 'ASP.NET', form: "a route attribute of the repository's own on the class, whose template its constructor makes",
    files: {
      'TagController.cs': ['[V3ApiController]', 'public class TagController : Controller {', '  [HttpGet("schema")] public IActionResult Schema() => Ok(); // @http', '}'],
      'call.ts': ["export const schema = () => fetch('/schema'); // @http"],
    },
    unresolved: ['TagController.cs:3 http dynamic-key'],
    excluded: { 'call.ts:1 http': 'the attribute gives the only route a prefix' },
  },
  'aspnet-any-case': {
    lib: 'ASP.NET', form: 'a URL in another case than the route, which other frameworks keep apart',
    files: {
      'UsersController.cs': ['[Route("api/[controller]")]', 'public class UsersController : ControllerBase {', '  [HttpGet("by-name/{Name}")] public IActionResult One(string name) => Ok(); // @http', '}'],
      'Program.cs': ['app.MapGet("/api/Health", () => 1); // @http'],
      'app/api/Files/route.ts': ['export async function GET() {} // @http'],
      'call.ts': ['export const one = (n) => fetch(`/api/users/By-Name/${n}`); // @http', "export const health = () => fetch('/api/health'); // @http", "export const files = () => fetch('/api/files'); // @http"],
    },
    links: ['call.ts:1 -> UsersController.cs:3 http GET /api/Users/by-name/:param fact', 'call.ts:2 -> Program.cs:1 http GET /api/Health inferred'],
    excluded: { 'call.ts:3 http': 'Next.js tells the case of a folder', 'app/api/Files/route.ts:1 http': 'no call spells it so' },
  },
  'aspnet-split-attributes': {
    lib: 'ASP.NET', form: '[HttpGet] and [Route] apart on one action',
    files: {
      'OrdersController.cs': ['[Route("api/orders")]', 'public class OrdersController : ControllerBase {', '  [HttpGet] // @http', '  [Route("recent")]', '  public IActionResult Recent() => Ok();', '}'],
      'call.ts': ["export const recent = () => fetch('/api/orders/recent'); // @http", "export const all = () => fetch('/api/orders'); // @http"],
    },
    links: ['call.ts:1 -> OrdersController.cs:3 http GET /api/orders/recent fact'],
    excluded: { 'call.ts:2 http': 'no action serves this URL' },
  },
  'aspnet-constant-prefix': {
    lib: 'ASP.NET', form: "the prefix is another file's constant",
    files: {
      'Constants.cs': ['namespace App;', 'public static class Constants { public const string PrefixApi = "api"; }'],
      'UsersController.cs': ['namespace App;', '[Route(Constants.PrefixApi)]', 'public class UsersController : ControllerBase {', '  [HttpGet("users")] public IActionResult List() => Ok(); // @http', '}'],
      'call.ts': ["export const list = () => fetch('/api/users'); // @http"],
    },
    links: ['call.ts:1 -> UsersController.cs:4 http GET /api/users fact'],
  },

  // --- .NET: endpoints ---
  'aspnet-constant-built': {
    lib: 'ASP.NET', form: 'constants put together from others, of a class within a class, on a parent, on an action from the root, in a group; and one not known',
    files: {
      'Routes.cs': ['namespace App.Shared;', 'public static class ApiRoutes {', '  public const string Root = "/api";', '  private const string Version = "v2";', '  public const string Base = Root + "/" + Version;', '  public static class Orders { public const string One = ApiRoutes.Base + "/orders/{id}"; public static readonly string Lines = $"{ApiRoutes.Base}/lines"; }', '}'],
      'Base.cs': ['using App.Shared;', 'namespace App.Web;', '[Route(ApiRoutes.Base)]', 'public abstract class BaseController : ControllerBase { }'],
      'Users.cs': ['using App.Shared;', 'namespace App.Web;', 'public class UsersController : BaseController {', '  [HttpGet("users/" + Names.Path)] public IActionResult List() => Ok(); // @http', '  [HttpGet(ApiRoutes.Orders.One)] public IActionResult Order(int id) => Ok(); // @http', '  [HttpGet(Lost.Path)] public IActionResult Gone() => Ok(); // @http', '}', 'static class Names { internal const string Path = "all"; }'],
      'Program.cs': ['using App.Shared;', 'app.MapGroup(ApiRoutes.Orders.Lines).MapGet("open", () => 1); // @http'],
      'call.ts': ["export const users = () => fetch('/api/v2/users/all'); // @http", 'export const order = (id) => fetch(`/api/v2/orders/${id}`); // @http', "export const lines = () => fetch('/api/v2/lines/open'); // @http"],
    },
    links: ['call.ts:1 -> Users.cs:4 http GET /api/v2/users/all fact', 'call.ts:2 -> Users.cs:5 http GET /api/v2/orders/:param fact', 'call.ts:3 -> Program.cs:2 http GET /api/v2/lines/open fact'],
    unresolved: ['Users.cs:6 http dynamic-key'],
  },
  'minimal-group': {
    lib: 'ASP.NET Minimal API', form: 'routes on a group in one method',
    files: {
      'Program.cs': ['var users = app.MapGroup("api/users");', 'users.MapGet("{id}", (int id) => id); // @http'],
      'call.ts': ['export const one = (id) => fetch(`/api/users/${id}`); // @http'],
    },
    links: ['call.ts:1 -> Program.cs:2 http GET /api/users/:param fact'],
  },
  'minimal-group-passed': {
    lib: 'ASP.NET Minimal API', form: 'a group passed to an extension method',
    files: {
      'AuditsModule.cs': ['using App.Audits;', 'namespace App;', 'public static class AuditsModule {', '  public static void Map(IEndpointRouteBuilder app) {', '    var group = app.MapGroup("api/audits");', '    group.MapGetAuditsEndpoint();', '  }', '}'],
      'GetAudits.cs': ['namespace App.Audits;', 'public static class GetAudits {', '  public static void MapGetAuditsEndpoint(this IEndpointRouteBuilder endpoints) {', '    endpoints.MapGet("recent", () => 1); // @http', '  }', '}'],
      'call.ts': ["export const recent = () => fetch('/api/audits/recent'); // @http"],
    },
    links: ['call.ts:1 -> GetAudits.cs:4 http GET /api/audits/recent fact'],
  },
  'minimal-same-name': {
    lib: 'ASP.NET Minimal API', form: 'two extension methods of one name, one of them in a namespace the caller uses',
    files: {
      'Module.cs': ['using App.Users;', 'namespace App;', 'public static class Module {', '  public static void Map(IEndpointRouteBuilder app) {', '    var group = app.MapGroup("api/users");', '    group.MapEndpoints();', '  }', '}'],
      'Users.cs': ['namespace App.Users;', 'public static class UserEndpoints {', '  public static void MapEndpoints(this IEndpointRouteBuilder e) {', '    e.MapGet("list", () => 1); // @http', '  }', '}'],
      'Orders.cs': ['namespace App.Orders;', 'public static class OrderEndpoints {', '  public static void MapEndpoints(this IEndpointRouteBuilder e) {', '    e.MapGet("open", () => 1); // @http', '  }', '}'],
      'call.ts': ["export const list = () => fetch('/api/users/list'); // @http", "export const open = () => fetch('/api/users/open'); // @http"],
    },
    links: ['call.ts:1 -> Users.cs:4 http GET /api/users/list fact'],
    unresolved: ['Orders.cs:4 http base-unknown'],
    excluded: { 'call.ts:2 http': 'the method of that name the caller uses is the other one' },
  },
  'minimal-mixed-segment': {
    lib: 'ASP.NET Minimal API', form: 'text and a variable in one segment: v{version:apiVersion}',
    files: {
      'Program.cs': ['var users = app.MapGroup("api/v{version:apiVersion}/users");', 'users.MapGet("list", () => 1); // @http'],
      'call.ts': ["export const list = () => fetch('/api/v1/users/list'); // @http"],
    },
    links: ['call.ts:1 -> Program.cs:2 http GET /api/:param/users/list fact'],
  },
  'minimal-handler-first': {
    lib: 'ASP.NET Minimal API', form: 'the handler before the pattern, or alone',
    files: {
      'Items.cs': ['public class Items {', '  public void Map(WebApplication app) {', '    var items = app.MapGroup("api/items");', '    items.MapPut(UpdateItem, "{id}/name"); // @http', '    items.MapPost(CreateItem); // @http', '  }', '}'],
      'call.ts': ["export const rename = (id) => fetch(`/api/items/${id}/name`, { method: 'PUT' }); // @http", "export const create = () => fetch('/api/items', { method: 'POST' }); // @http"],
    },
    links: ['call.ts:1 -> Items.cs:4 http PUT /api/items/:param/name fact', 'call.ts:2 -> Items.cs:5 http POST /api/items fact'],
  },
  'minimal-pattern-name': {
    lib: 'ASP.NET Minimal API', form: 'the pattern in a name, before the handler or named',
    files: {
      'Extensions.cs': ['public static class Extensions {', '  public static void MapOne(this IEndpointRouteBuilder builder, string pattern, Delegate handler) {', '    builder.MapGet(pattern, handler); // @http', '    builder.MapPut(handler: handler, pattern: "/api/named"); // @http', '  }', '}'],
      'call.ts': ["export const put = () => fetch('/api/named', { method: 'PUT' }); // @http"],
    },
    links: ['call.ts:1 -> Extensions.cs:4 http PUT /api/named inferred'],
    unresolved: ['Extensions.cs:3 http dynamic-key'],
  },
  'minimal-group-chain': {
    lib: 'ASP.NET Minimal API', form: 'groups with more said of them, one name in two methods, a group of a group, one never named, and an extension method handing its builder on',
    files: {
      'Modules.cs': [
        'using App.Items;', 'namespace App;', 'public class ItemsModule : IModule {', '  public void MapEndpoints(IEndpointRouteBuilder endpoints) {',
        '    var group = endpoints', '      .MapGroup("api/v{version:apiVersion}/items")', '      .WithTags("Items").RequireAuthorization();', '    group.MapItemEndpoints().AllowAnonymous();', '  }', '}',
        'public class TagsModule : IModule {', '  public void MapEndpoints(IEndpointRouteBuilder endpoints) {', '    var group = endpoints.MapGroup("api/tags").WithTags("Tags");', '    group.MapGet("/all", () => 1); // @http',
        '    var old = group.MapGroup("old").MapGroup("er");', '    old.MapGet("/list", () => 1); // @http', '    endpoints.MapGroup("api/loose").WithTags("Loose").MapGet("/one", () => 1); // @http', '  }', '}',
      ],
      'Items.cs': [
        'namespace App.Items;', 'public static class ItemEndpoints {', '  internal static RouteGroupBuilder MapItemEndpoints(this RouteGroupBuilder items) {', '    items.MapGet("/{id:int}", (int id) => id); // @http',
        '    items.MapGroup("parts").MapPartEndpoints();', '    return items;', '  }', '  static void MapPartEndpoints(this IEndpointRouteBuilder e) => e.MapDelete("/{part}", (int id) => id); // @http', '}',
      ],
      'call.ts': ['export const one = (id) => fetch(`/api/v1/items/${id}`); // @http', "export const cut = (part) => fetch(`/api/v1/items/parts/${part}`, { method: 'DELETE' }); // @http", "export const all = () => fetch('/api/tags/all'); // @http", "export const old = () => fetch('/api/tags/old/er/list'); // @http", "export const loose = () => fetch('/api/loose/one'); // @http"],
    },
    links: [
      'call.ts:1 -> Items.cs:4 http GET /api/:param/items/:param fact', 'call.ts:2 -> Items.cs:8 http DELETE /api/:param/items/parts/:param fact', 'call.ts:3 -> Modules.cs:14 http GET /api/tags/all fact',
      'call.ts:4 -> Modules.cs:16 http GET /api/tags/old/er/list fact', 'call.ts:5 -> Modules.cs:17 http GET /api/loose/one fact',
    ],
  },
  'minimal-static-call': {
    lib: 'ASP.NET Minimal API', form: 'a group handed to a method by the name of its class, several of which have the same, and to one of the class itself',
    files: {
      'Module.cs': ['using App.Features;', 'namespace App;', 'public class TenantsModule {', '  public void MapEndpoints(IEndpointRouteBuilder endpoints) {', '    var group = endpoints.MapGroup("api/v{version:apiVersion}/tenants").WithTags("Tenants");', '    CreateTenant.Map(group);', '    ListTenants.Map(group);', '    MapOwn(group);', '    var dto = Mapper.Map(source);', '  }', '  private static void MapOwn(RouteGroupBuilder own) => own.MapGet("/own", () => 1); // @http', '}'],
      'Create.cs': ['namespace App.Features;', 'public static class CreateTenant {', '  public static RouteHandlerBuilder Map(this IEndpointRouteBuilder endpoints) {', '    return endpoints.MapPost("/", () => 1); // @http', '  }', '}'],
      'List.cs': ['namespace App.Features;', 'public static class ListTenants {', '  public static void Map(IEndpointRouteBuilder endpoints) {', '    endpoints.MapGet("/", () => 1); // @http', '  }', '}'],
      'call.ts': ["export const add = (body) => fetch('/api/v1/tenants', { method: 'POST', body }); // @http", "export const list = () => fetch('/api/v1/tenants'); // @http", "export const own = () => fetch('/api/v1/tenants/own'); // @http"],
    },
    links: ['call.ts:1 -> Create.cs:4 http POST /api/:param/tenants fact', 'call.ts:2 -> List.cs:4 http GET /api/:param/tenants fact', 'call.ts:3 -> Module.cs:11 http GET /api/:param/tenants/own fact'],
  },
  'route-literal-first': {
    lib: 'ASP.NET Minimal API', form: 'a segment one route writes out and another takes as a value, behind a value both take',
    files: {
      'Program.cs': ['var files = app.MapGroup("api/v{version:apiVersion}/files");', 'files.MapGet("/{id:guid}", (Guid id) => id); // @http', 'files.MapGet("/trash", () => 1); // @http'],
      'call.ts': ["export const trash = () => fetch('/api/v1/files/trash'); // @http", 'export const one = (id) => fetch(`/api/v1/files/${id}`); // @http'],
    },
    links: ['call.ts:1 -> Program.cs:3 http GET /api/:param/files/trash fact', 'call.ts:2 -> Program.cs:2 http GET /api/:param/files/:param fact'],
  },
  'minimal-ambiguous-name': {
    lib: 'ASP.NET Minimal API', form: 'two extension methods of one name, both in a namespace the caller uses; one of the application itself, and one in a namespace the web SDK uses by itself',
    files: {
      'Program.cs': ['using App.Users;', 'using App.Orders;', 'var app = builder.Build();', 'app.MapGroup("api").MapEndpoints();', 'app.MapHealth();', 'app.MapOpenApi();', 'app.MapGroup("sys").MapInfo();'],
      'Info.cs': ['namespace Microsoft.AspNetCore.Builder;', 'public static class InfoExtensions {', '  public static void MapInfo(this IEndpointRouteBuilder e) {', '    e.MapGet("info", () => 1); // @http', '  }', '}'],
      'Users.cs': ['namespace App.Users;', 'public static class UserEndpoints {', '  public static void MapEndpoints(this IEndpointRouteBuilder e) {', '    e.MapGet("users", () => 1); // @http', '  }', '}'],
      'Orders.cs': ['namespace App.Orders;', 'public static class OrderEndpoints {', '  public static void MapEndpoints(this RouteGroupBuilder e) {', '    e.MapGet("orders", () => 1); // @http', '  }', '}'],
      'Health.cs': ['public static class Health {', '  public static void MapHealth(this WebApplication app) {', '    app.MapGet("/alive", () => 1); // @http', '  }', '}'],
      'call.ts': ["export const users = () => fetch('/api/users'); // @http", "export const orders = () => fetch('/api/orders'); // @http", "export const alive = () => fetch('/alive'); // @http", "export const info = () => fetch('/sys/info'); // @http"],
    },
    links: ['call.ts:1 -> Users.cs:4 http GET /api/users fact ambiguous', 'call.ts:2 -> Orders.cs:4 http GET /api/orders fact ambiguous', 'call.ts:3 -> Health.cs:3 http GET /alive inferred', 'call.ts:4 -> Info.cs:4 http GET /sys/info fact'],
  },
  'minimal-group-parameter': {
    lib: 'ASP.NET Minimal API', form: 'routes on a group handed in, its prefix set by whoever finds the class',
    files: {
      'Items.cs': ['public class Items : IEndpointGroup {', '  public static void Map(RouteGroupBuilder group) {', '    group.MapPost(CreateItem); // @http', '    group.MapDelete(DeleteItem, "{id}"); // @http', '    group.MapGet("open", () => 1); // @http', '  }', '}'],
      'call.ts': ["export const open = () => fetch('/open'); // @http"],
    },
    unresolved: ['Items.cs:3 http base-unknown', 'Items.cs:4 http base-unknown', 'Items.cs:5 http base-unknown'],
    excluded: { 'call.ts:1 http': 'the only route has a prefix the repository does not say' },
  },
  'fast-endpoints': {
    lib: 'FastEndpoints', form: 'the verb and URL set in Configure',
    files: {
      'GetUser.cs': ['using FastEndpoints;', 'public class GetUser : Endpoint<UserRequest> {', '  public override void Configure() {', '    Get("/api/users/{id}"); // @http', '  }', '}'],
      'call.ts': ['export const one = (id) => fetch(`/api/users/${id}`); // @http'],
    },
    links: ['call.ts:1 -> GetUser.cs:4 http GET /api/users/:param fact'],
  },

  'fast-endpoints-verbs': {
    lib: 'FastEndpoints', form: 'several verbs and URLs, a constant of another file, a name of the program, and calls of the same names that set no route',
    files: {
      'Requests.cs': ['namespace App;', 'public class CreateUser { public const string Route = "/api/users"; }'],
      'Create.cs': ['namespace App;', 'public class Create : Endpoint<CreateUser> {', '  public override void Configure() {', '    Post(CreateUser.Route); // @http', '    AllowAnonymous();', '  }', '  void Load() { Get("/api/users/none"); }', '}'],
      'Save.cs': ['namespace App;', 'public class Save : Endpoint<CreateUser> {', '  public override void Configure() {', '    Verbs(Http.PUT, Http.PATCH);', '    Routes("/api/save", "/api/keep"); // @http x4', '  }', '}'],
      'List.cs': ['namespace App;', 'public class List : EndpointWithoutRequest {', '  public override void Configure() => Get($"/api/{nameof(CreateUser)}s"); // @http', '}'],
      'Other.cs': ['namespace App;', 'public class Other {', '  public void Configure(Store store) { Get("/api/other"); }', '}'],
      'call.ts': ["export const add = () => fetch('/api/users', { method: 'POST' }); // @http", "export const save = () => fetch('/api/save', { method: 'PUT' }); // @http", "export const keep = () => fetch('/api/keep', { method: 'PATCH' }); // @http", "export const list = () => fetch('/api/CreateUsers'); // @http", "export const other = () => fetch('/api/other'); // @http", "export const part = () => fetch('/api/save', { method: 'PATCH' }); // @http", "export const hold = () => fetch('/api/keep', { method: 'PUT' }); // @http"],
    },
    links: ['call.ts:1 -> Create.cs:4 http POST /api/users fact', 'call.ts:2 -> Save.cs:5 http PUT /api/save fact', 'call.ts:3 -> Save.cs:5 http PATCH /api/keep fact', 'call.ts:4 -> List.cs:3 http GET /api/CreateUsers fact', 'call.ts:6 -> Save.cs:5 http PATCH /api/save fact', 'call.ts:7 -> Save.cs:5 http PUT /api/keep fact'],
    excluded: { 'call.ts:5 http': 'a class that is no endpoint sets no route' },
  },
  'fast-endpoints-prefix': {
    lib: 'FastEndpoints', form: 'a prefix of the application, groups one in another, an endpoint with a prefix in its place, and one with a version, put where the settings say',
    files: {
      'Program.cs': ['app.UseFastEndpoints(c => {', '  c.Endpoints.RoutePrefix = "api";', '});'],
      'Groups.cs': ['namespace App;', 'public class Admin : Group {', '  public Admin() { Configure("admin", ep => ep.AllowAnonymous()); }', '}', 'public class Sales : SubGroup<Admin> {', '  public Sales() => Configure("sales", ep => { });', '}'],
      'Plain.cs': ['namespace App;', 'public class Plain : EndpointWithoutRequest {', '  public override void Configure() { Get("plain"); } // @http', '}'],
      'Invoice.cs': ['namespace App;', 'public class Invoice : EndpointWithoutRequest {', '  public override void Configure() {', '    Get("/invoice/{id}"); // @http', '    Group<Sales>();', '  }', '}'],
      'Own.cs': ['namespace App;', 'public class Own : EndpointWithoutRequest {', '  public override void Configure() { Get("own"); RoutePrefixOverride("mobile"); } // @http', '}'],
      'Root.cs': ['namespace App;', 'public class Root : EndpointWithoutRequest {', '  public override void Configure() { Get("root"); RoutePrefixOverride(string.Empty); } // @http', '}'],
      'Later.cs': ['namespace App;', 'public class Later : EndpointWithoutRequest {', '  public override void Configure() { Get("later"); Version(2); } // @http', '}'],
      'Lost.cs': ['namespace App;', 'public class Lost : EndpointWithoutRequest {', '  public override void Configure() { Get("lost"); Group<Vendor.Shared>(); } // @http', '}'],
      'call.ts': ["export const plain = () => fetch('/api/plain'); // @http", 'export const invoice = (id) => fetch(`/api/admin/sales/invoice/${id}`); // @http', "export const own = () => fetch('/mobile/own'); // @http", "export const root = () => fetch('/root'); // @http", "export const wrong = () => fetch('/plain'); // @http"],
    },
    links: ['call.ts:1 -> Plain.cs:3 http GET /api/plain fact', 'call.ts:2 -> Invoice.cs:4 http GET /api/admin/sales/invoice/:param fact', 'call.ts:3 -> Own.cs:3 http GET /mobile/own fact', 'call.ts:4 -> Root.cs:3 http GET /root fact'],
    unresolved: ['Later.cs:3 http base-unknown', 'Lost.cs:3 http base-unknown'],
    excluded: { 'call.ts:5 http': 'the application puts a prefix before it' },
  },

  // --- .NET: tables and hubs ---
  'ef-schema-written': {
    lib: 'EF Core', form: 'one table name in two schemas, and a schema only one side writes',
    files: {
      'Bills.cs': ['public class Bills : IEntityTypeConfiguration<Bill> {', '  public void Configure(EntityTypeBuilder<Bill> b) { b.ToTable("Entries", "billing"); } // @table', '}'],
      'Hook.cs': ['[Table("Entries", Schema = "hooks")] // @table', 'public class Hook { }'],
      'HookCopy.cs': ['public class HookCopy : IEntityTypeConfiguration<HookRow> {', '  public void Configure(EntityTypeBuilder<HookRow> b) { b.ToTable("Entries", schema: "Hooks"); } // @table', '}'],
      'Plain.cs': ['public class Plain : IEntityTypeConfiguration<Row> {', '  public void Configure(EntityTypeBuilder<Row> b) { b.ToTable("Entries", t => t.HasComment("x")); } // @table', '}'],
    },
    links: ['Bills.cs:2 -> Plain.cs:2 table entries inferred', 'Hook.cs:1 -> HookCopy.cs:2 table entries fact', 'Hook.cs:1 -> Plain.cs:2 table entries inferred', 'HookCopy.cs:2 -> Plain.cs:2 table entries inferred'],
  },
  'ef-schema-default': {
    lib: 'EF Core', form: 'the default schema of the only context of a project',
    files: {
      'Billing/Billing.csproj': ['<Project Sdk="Microsoft.NET.Sdk" />'],
      'Billing/BillingDb.cs': ['public class BillingDb : DbContext {', '  public const string Schema = "billing";', '  public DbSet<Bill> Entries { get; set; } // @table', '  protected override void OnModelCreating(ModelBuilder b) { b.HasDefaultSchema(Schema); }', '}'],
      'Billing/BillMap.cs': ['public class BillMap : IEntityTypeConfiguration<Bill> {', '  public void Configure(EntityTypeBuilder<Bill> b) { b.ToTable("Entries"); } // @table', '}'],
      'Hooks/Hooks.csproj': ['<Project Sdk="Microsoft.NET.Sdk" />'],
      'Hooks/HookMap.cs': ['public class HookMap : IEntityTypeConfiguration<Hook> {', '  public void Configure(EntityTypeBuilder<Hook> b) { b.ToTable("Entries", "hooks"); } // @table', '}'],
      'Hooks/HooksDb.cs': ['public class HooksDb : DbContext {', '  public DbSet<Hook> Entries { get; set; } // @table', '  protected override void OnModelCreating(ModelBuilder b) { b.HasDefaultSchema("hooks"); }', '}'],
    },
    links: ['Billing/BillMap.cs:2 -> Billing/BillingDb.cs:3 table entries inferred', 'Hooks/HookMap.cs:2 -> Hooks/HooksDb.cs:2 table entries inferred'],
  },
  'ef-tables': {
    lib: 'EF Core', form: '[Table], DbSet and ToTable for one entity',
    files: {
      'AppDb.cs': ['public class AppDb : DbContext {', '  public DbSet<User> Users { get; set; } // @table', '}'],
      'Config.cs': ['public class Config {', '  void Configure(ModelBuilder b) { b.Entity<User>().ToTable("app_users"); } // @table', '}'],
      'User.cs': ['[Table("app_users")] // @table', 'public class User { }'],
    },
    links: ['AppDb.cs:2 -> Config.cs:2 table app_users fact', 'AppDb.cs:2 -> User.cs:1 table app_users fact', 'Config.cs:2 -> User.cs:1 table app_users fact'],
  },
  ...Object.fromEntries(['Migrations', 'Persistence'].map((dir) => [`ef-snapshot-${dir.toLowerCase()}`, {
    lib: 'EF Core', form: `generated snapshots under ${dir}/`,
    files: {
      'AppDb.cs': ['public class AppDb : DbContext {', '  public DbSet<User> Users { get; set; } // @table', '}'],
      [`${dir}/1_Init.Designer.cs`]: ['partial class Init {', '  void Build(ModelBuilder m) { m.Entity("App.User", b => { b.ToTable("Users"); }); } // @table', '}'],
      [`${dir}/AppDbModelSnapshot.cs`]: ['partial class AppDbModelSnapshot {', '  void Build(ModelBuilder m) { m.Entity("App.User", b => { b.ToTable("Users"); }); } // @table', '}'],
    },
    excluded: {
      'AppDb.cs:2 table': 'no other source file maps the table',
      [`${dir}/1_Init.Designer.cs:2 table`]: 'generated history repeats every table',
      [`${dir}/AppDbModelSnapshot.cs:2 table`]: 'generated history repeats every table',
    },
  }])),
  signalr: {
    lib: 'SignalR', form: 'a hub method invoked, a client event sent, and a method of the same name outside a hub',
    files: {
      'ChatHub.cs': ['public class ChatHub : Hub {', '  public async Task SendMessage(string text) { // @rpc', '    await Clients.All.SendAsync("received", text); // @event', '  }', '}'],
      'ChatService.cs': ['public class ChatService {', '  public Task SendMessage(string text) => Task.CompletedTask; // @rpc', '}'],
      'chat.ts': ["export const send = (connection, text) => connection.invoke('SendMessage', text); // @rpc", "export const listen = (connection) => connection.on('received', show); // @event"],
    },
    links: ['ChatHub.cs:3 -> chat.ts:2 event received fact', 'chat.ts:1 -> ChatHub.cs:2 rpc SendMessage inferred'],
    excluded: { 'ChatService.cs:2 rpc': 'a client reaches hub methods only' },
  },
};

// --- Judging ---

// a definition names the points under it and an escape ends as a coverage gap: neither joins anything itself
const NOT_AN_END = new Set(['prefix', 'mount', 'schema', 'escape']);

/** The sites marked in a row's sources, one entry per site: `file:line kind`. */
export function markedSites(files) {
  return Object.entries(files).flatMap(([file, lines]) => lines.flatMap((text, i) => {
    const marks = /\/\/((?: @[a-z]+(?: x\d)?)+)$/.exec(text)?.[1] ?? '';
    return [...marks.matchAll(/@([a-z]+)(?: x(\d))?/g)].flatMap(([, kind, n]) => Array(Number(n ?? 1)).fill(`${file}:${i + 1} ${kind}`));
  }));
}

/** Whether a point is the write of a call that reads the same key: the two are one site. */
const isTwin = (p, points) => p.kind === 'state' && p.role === 'write'
  && points.some((q) => q.role === 'read' && q.line === p.line && q.rule === p.rule && JSON.stringify([q.parts, q.key]) === JSON.stringify([p.parts, p.key]));

/** The sites the extractor itself saw, one entry per point that is an end of a link. */
export function seenSites(facts) {
  return facts.flatMap((f) => (f.points ?? []).filter((p, _, all) => !NOT_AN_END.has(p.role) && !isTwin(p, all)).map((p) => `${f.path}:${p.line} ${p.kind}`));
}

/** A graph's links and unresolved points as a row writes them; injected classes are another table's. */
export function outcomeOf(graph) {
  return {
    links: graph.links.filter((l) => l.kind !== 'di').map((l) => `${l.from}:${l.lines[0]} -> ${l.to}:${l.lines[1]} ${l.kind} ${l.key} ${l.conf}${l.ambiguous ? ' ambiguous' : ''}`),
    unresolved: graph.unresolved.filter((u) => u.kind !== 'di').map((u) => `${u.file}:${u.line} ${u.kind} ${u.why}`),
    unsure: (graph.unsure ?? []).map((u) => `${u.file}:${u.line} ${u.kind} ${u.library} ${u.call} x${u.count}`),
  };
}

const count = (list) => list.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map());
const without = (list, other) => {
  const left = count(other);
  return list.filter((x) => { const n = left.get(x) ?? 0; left.set(x, n - 1); return n <= 0; });
};

/**
 * The sites that vanished: in no link, not unresolved, not the example of unsure calls and not excluded with a reason. A line with
 * several sites of a kind needs an outcome for each — a key of its own in a link, or an unresolved entry.
 * @param {string[][]} sites lists of sites, each complete by itself; a site counts as often as the fullest list has it
 * @returns {string[]}
 */
export function vanished(sites, { links, unresolved, unsure = [] }, excluded = {}) {
  const ends = links.flatMap((l) => {
    const [, from, to, kind, key] = /^(\S+) -> (\S+) (\S+) (.*) \w+$/.exec(l.replace(/ ambiguous$/, ''));
    return [[`${from} ${kind}`, key], [`${to} ${kind}`, key]];
  });
  const outcomes = (site) => new Set(ends.filter(([s]) => s === site).map(([, key]) => key)).size + [...unresolved, ...unsure].filter((u) => u.startsWith(`${site} `)).length;
  const need = new Map();
  for (const list of sites) for (const [site, n] of count(list)) need.set(site, Math.max(n, need.get(site) ?? 0));
  return [...need].filter(([site, n]) => !Object.hasOwn(excluded, site) && outcomes(site) < n).map(([site]) => site).sort();
}

/**
 * What a row's run got wrong, in the shape of a link-form-gaps.mjs entry; `{}` when it is right.
 * @returns {{missing?: string[], extra?: string[], vanished?: string[]}}
 */
export function wrongIn(row, facts, graph) {
  const got = outcomeOf(graph);
  const flat = ({ links = [], unresolved = [], unsure = [] }) => [...links, ...unresolved, ...unsure].sort();
  const all = {
    missing: without(flat(row), flat(got)),
    extra: without(flat(got), flat(row)),
    vanished: vanished([markedSites(row.files), seenSites(facts)], got, row.excluded),
  };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v.length));
}
