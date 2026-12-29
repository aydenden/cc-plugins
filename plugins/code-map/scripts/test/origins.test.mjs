// Where a called function, or what it is called on, comes from, over files given as source.
import assert from 'node:assert/strict';
import test from 'node:test';

import { extractFacts } from '../lib/facts.mjs';
import { openGrammars } from '../lib/grammars.mjs';
import { declarationFinder } from '../lib/names.mjs';
import { isLibrary, originFinder, originOf, settledInFile, verdictOf } from '../lib/origins.mjs';

const grammars = await openGrammars();
const needsInstall = grammars ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

const shown = (got) => (got === undefined ? 'other files' : got === null ? 'unknown' : got.spec ? `${got.spec} ${got.path}` : got.builtin ? 'language' : 'own');

/** What the last call of a file is of, by the file alone. */
async function inFile(text) {
  const tree = await grammars.parse('typescript', text);
  const got = shown(settledInFile(originOf(tree.rootNode.descendantsOfType('call_expression').at(-1).childForFieldName('function'))));
  tree.delete();
  return got;
}

/** The same of the last call of `use.ts`, with `./x` for x.ts beside it. */
async function across(files, libraryOf = () => null) {
  const { facts } = await extractFacts(Object.entries(files).map(([path, text]) => ({ path, text })), { grammars, forGraph: true });
  const filesOf = (_, spec) => (!isLibrary(spec) && files[`${spec.slice(2)}.ts`] !== undefined ? [`${spec.slice(2)}.ts`] : []);
  const origins = originFinder(facts, declarationFinder(facts, filesOf), libraryOf);
  const tree = await grammars.parse('typescript', files['use.ts']);
  const got = shown(origins.of('use.ts', originOf(tree.rootNode.descendantsOfType('call_expression').at(-1).childForFieldName('function'))));
  tree.delete();
  return got;
}

test('a file says where a call comes from: its import, what made the object, the type written for it, a field of the class', needsInstall, async () => {
  const query = "import { useQueryClient as uqc, QueryClient } from '@tanstack/react-query';\n";
  const store = "import { Store } from '@ngrx/store';\n";
  for (const [text, want] of [
    [`${query}uqc();`, '@tanstack/react-query useQueryClient'],
    [`${query}function f() { const c = uqc(); return () => c.clear(); }`, '@tanstack/react-query useQueryClient().clear'],
    [`${query}const f = (c: QueryClient | null) => c?.clear();`, '@tanstack/react-query QueryClient#.clear'],
    [`${query}let c; beforeEach(() => { c = new QueryClient(); }); test('x', () => c.clear());`, '@tanstack/react-query QueryClient#.clear'],
    ["import useSWR, { useSWRConfig } from 'swr';\nfunction f() { const { mutate: again } = useSWRConfig(); again('x'); }", 'swr useSWRConfig().mutate'],
    ["import * as R from 'react-redux';\nconst send = R.useDispatch();\nsend(x);", 'react-redux useDispatch()'],
    [`${store}class A { private store = inject(Store); run() { this.store.dispatch(x); } }`, '@ngrx/store Store#.dispatch'],
    [`${store}class A { constructor(private readonly s: Store<State>) {} run() { this.s.dispatch(x); } }`, '@ngrx/store Store#.dispatch'],
    [`${store}class Mine extends Store {} new Mine().dispatch(x);`, '@ngrx/store Store#.dispatch'],
    ["import type { Dispatch } from 'redux';\nconst f = (dispatch: Dispatch) => dispatch(x);", 'redux Dispatch#'],
  ]) assert.equal(await inFile(text), want, text);
});

test('what the repository or the language makes is told apart from what no file says', needsInstall, async () => {
  for (const [text, want] of [
    ['function dispatch(x) { log(x); }\ndispatch(1);', 'own'],
    ['class A { get(x) { return x; } run() { this.get(1); } }', 'own'],
    ["const seen = new Map();\nseen.get('x');", 'language'],
    ["class A { private seen = new Map<string, number>(); run() { this.seen.get('x'); } }", 'language'],
    ["class Map {}\nnew Map().get('x');", 'unknown'],
    ['const f = (dispatch) => dispatch(1);', 'unknown'],
    ['const f = ({ store }) => store.dispatch(1);', 'unknown'],
    ['nowhere(1);', 'unknown'],
    ['const a = b; const b = a; a();', 'unknown'],
    ["import { store } from './store';\nstore.dispatch(1);", 'other files'],
  ]) assert.equal(await inFile(text), want, text);
});

test('a function that only hands on what it is given is what it hands it to', needsInstall, async () => {
  const text = "import { useDispatch } from 'react-redux';\nfunction f() { const send = useDispatch(); const dispatch = (action) => { send(action); }; dispatch(x); }";
  assert.equal(await inFile(text), 'react-redux useDispatch()');
  assert.equal(await inFile(text.replace('send(action)', 'send(other)')), 'own');
});

test('other files are followed: a value, a hook, a type, a class of the language, through a file that passes them on', needsInstall, async () => {
  const files = {
    'store.ts': "import { configureStore } from '@reduxjs/toolkit';\nimport { useDispatch } from 'react-redux';\nexport const store = configureStore({ reducer });\nexport const useAppDispatch = () => useDispatch();\nexport type AppDispatch = typeof store.dispatch;\nexport const seen = new Map();\nexport function dispatch(x) { log(x); }",
    'all.ts': "export * from './store';\nexport { useSelector as pick } from 'react-redux';",
  };
  for (const [use, want] of [
    ["import { store } from './store';\nstore.dispatch(1);", '@reduxjs/toolkit configureStore().dispatch'],
    ["import * as S from './all';\nS.store.dispatch(1);", '@reduxjs/toolkit configureStore().dispatch'],
    ["import { useAppDispatch } from './all';\nfunction f() { const send = useAppDispatch(); send(1); }", 'react-redux useDispatch()'],
    ["import type { AppDispatch } from './store';\nconst f = (send: AppDispatch) => send(1);", '@reduxjs/toolkit configureStore().dispatch'],
    ["import { pick } from './all';\npick(1);", 'react-redux useSelector'],
    ["import { seen } from './store';\nseen.get('x');", 'language'],
    ["import { dispatch } from './store';\ndispatch(1);", 'own'],
    ["import { gone } from './store';\ngone(1);", 'unknown'],
    ["import { http } from 'msw';\nhttp.get('/x');", 'msw http.get'],
  ]) assert.equal(await across({ ...files, 'use.ts': use }), want, use);
});

test('the own source of a library in a repository counts as the library', needsInstall, async () => {
  const files = { 'store.ts': 'export class Store { dispatch() {} }', 'use.ts': "import { Store } from './store';\nconst f = (s: Store) => s.dispatch(1);" };
  assert.equal(await across(files, (file) => (file === 'store.ts' ? '@ngrx/store' : null)), '@ngrx/store Store#.dispatch');
});

test('a call is of the library, of something else, or not known: what another package hands back may be anything', () => {
  const swr = { packages: ['swr'], only: ['mutate', 'useSWRConfig().mutate'] };
  for (const [got, want] of [
    [null, 'unknown'], [{ here: true }, 'no'], [{ spec: 'swr', path: 'useSWRConfig().mutate' }, 'yes'], [{ spec: 'swr/_internal', path: 'mutate' }, 'yes'],
    [{ spec: 'swr', path: 'default().mutate' }, 'no'], [{ spec: 'made-up-editor', path: 'mutate' }, 'no'], [{ spec: 'made-up-editor', path: 'View#.mutate' }, 'no'],
    [{ spec: 'made-up-client', path: 'client.mutate' }, 'unknown'], [{ spec: 'react', path: 'useContext().mutate' }, 'unknown'], [{ spec: 'react', path: 'useReducer().1' }, 'no'],
    [{ spec: '@tanstack/react-query', path: 'useMutation().mutate' }, 'no'],
  ]) assert.equal(verdictOf(swr, got), want, JSON.stringify(got));
});
