import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';

import { stateSites } from '../import-accuracy/state-oracle.mjs';
import { scoreState } from '../import-accuracy/state-score.mjs';

const RQ = "import { useQuery, queryOptions, infiniteQueryOptions } from '@tanstack/react-query';\n";
const NGRX = "import { createAction, createReducer, on } from '@ngrx/store'; import { ofType } from '@ngrx/effects';\n";

/** The oracle's sites over a repo written to a temporary folder. */
function sitesOf(t, sources) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'state-oracle-')));
  t.after(() => fs.rmSync(root, { recursive: true }));
  for (const [f, text] of Object.entries(sources)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), text);
  }
  const files = Object.keys(sources);
  return stateSites(root, files, files.filter((f) => /\.tsx?$/.test(f)));
}
/** The pairs the oracle wants, as `write file:line → read file`. */
const wanted = (sites) => scoreState(sites, [], [], () => false).wanted.map((p) => `${p.from}:${p.line} → ${p.to}`).sort();
const reasons = (sites) => sites.filter((s) => s.why.length).map((s) => `${s.file}:${s.line} ${s.why.join(', ')}`);

describe('actions', () => {
  const defs = `${NGRX}export const load = createAction('[W] Load'); export const drop = createAction('[W] Drop');`;

  test('a dispatch reaches the reducers and effects naming the same creator, however it is imported', (t) => {
    const sites = sitesOf(t, {
      'defs.ts': defs,
      'index.ts': "export * from './defs'; export * as Acts from './defs';",
      'r1.ts': `${NGRX}import { load as l, drop } from './index';\nexport const r = createReducer(0, on(drop, l, (s) => s));`,
      'r2.ts': `${NGRX}import * as A from './defs';\nexport const e = (a) => a.pipe(ofType(A.load));`,
      'w1.ts': "import * as A from './index';\nexport const w = (store) => store.dispatch(A.load());",
      'w2.ts': "import { Acts } from './index';\nexport const w = (store) => store.dispatch(Acts.drop());",
    });
    assert.deepEqual(wanted(sites), ['w1.ts:2 → r1.ts', 'w1.ts:2 → r2.ts', 'w2.ts:2 → r1.ts']);
    assert.deepEqual(reasons(sites), []);
  });

  test('a wrapper, a condition, a constant and a spread list are followed', (t) => {
    const sites = sitesOf(t, {
      'defs.ts': `${defs}\nexport const both = [load, drop]; export const wrapped = () => load();`,
      'r.ts': `${NGRX}import { both } from './defs';\nexport const e = (a) => a.pipe(ofType(...both));`,
      'w.ts': "import { load, drop, wrapped } from './defs';\nexport const a = (s) => s.dispatch(wrapped());\nexport const b = (s, c) => s.dispatch(c ? load() : drop());\nexport function c(s) { const it = drop(); s.dispatch(it); }",
    });
    assert.deepEqual(wanted(sites), ['w.ts:2 → r.ts', 'w.ts:3 → r.ts', 'w.ts:4 → r.ts']);
  });

  test('what only a type or a caller could tell is left out, with its reason', (t) => {
    const sites = sitesOf(t, {
      'defs.ts': `${NGRX}import { createActionGroup } from '@ngrx/store';\nexport const G = createActionGroup({ source: 'W', events: {} });`,
      'w.ts': "import { G } from './defs';\nexport const a = (s, action) => s.dispatch(action);\nexport const b = (s) => s.dispatch(G.load());\nexport function c(s) { let x = null; x = s.next(); s.dispatch(x); }",
    });
    assert.deepEqual(wanted(sites), []);
    assert.deepEqual(reasons(sites), ['w.ts:2 parameter', 'w.ts:3 made by a library', 'w.ts:4 reassigned']);
  });

  test('`on` of another library reads no action', (t) => {
    assert.deepEqual(sitesOf(t, { 'a.ts': "import { on } from './dom'; on('click', () => 0); const x: any = 0; x.on('end', null);", 'dom.ts': 'export const on = (...a: any[]) => a;' }), []);
  });
});

describe('modules', () => {
  const two = {
    'tsconfig.json': JSON.stringify({ compilerOptions: { moduleResolution: 'bundler', module: 'esnext', paths: { '#defs': ['./one.ts'] } }, files: ['a.ts'] }),
    'tsconfig.web.json': JSON.stringify({ compilerOptions: { moduleResolution: 'bundler', module: 'esnext', paths: { '#defs': ['./two.ts'] } }, files: ['b.ts'] }),
    'one.ts': `${NGRX}export const load = createAction('[W] One');`, 'two.ts': `${NGRX}export const load = createAction('[W] Two');`,
    'r.ts': `${NGRX}import { load } from './one';\nexport const e = (a) => a.pipe(ofType(load));`,
    'a.ts': "import { load } from '#defs';\nexport const w = (s) => s.dispatch(load());",
  };

  test('a name two files of one folder mean differently is an error where a key depends on it, and none elsewhere', (t) => {
    assert.throws(() => sitesOf(t, { ...two, 'b.ts': "import { load } from '#defs';\nexport const w = (s) => s.dispatch(load());" }), /b\.ts.*#defs/);
    assert.throws(() => sitesOf(t, { ...two, 'b.ts': "export * from '#defs';" }), /b\.ts.*#defs/);
    assert.deepEqual(wanted(sitesOf(t, { ...two, 'b.ts': "import { load } from '#defs';\nexport const w = () => load();" })), ['a.ts:2 → r.ts']);
  });

  test('a repo of no source has no site', (t) => assert.deepEqual(sitesOf(t, { 'package.json': '{}' }), []));
});

describe('query keys', () => {
  const get = `${RQ}export const getUser = (id: string) => { return queryOptions({ queryKey: ['users', id] }); };\nexport const useUser = (id, config) => useQuery({ ...getUser(id), ...config });`;

  test('a key read off returned options is the array written there', (t) => {
    const sites = sitesOf(t, {
      'get.ts': get,
      'inv.ts': "import { getUser } from './get';\nexport const f = (qc, id) => qc.invalidateQueries({ queryKey: getUser(id).queryKey });\nexport const g = (qc, id) => qc.prefetchQuery(getUser(id));",
      'page.ts': "import { getUser } from './get';\nexport const p = async (qc, id) => {\n  const q = getUser(id);\n  return qc.getQueryData(q.queryKey) ?? (await qc.fetchQuery(q));\n};",
    });
    assert.deepEqual(wanted(sites), ['inv.ts:2 → get.ts', 'inv.ts:2 → page.ts', 'inv.ts:3 → get.ts', 'inv.ts:3 → page.ts', 'page.ts:4 → get.ts']);
  });

  test('keys built on one constant meet only where the write covers the read', (t) => {
    const sites = sitesOf(t, {
      'keys.ts': "export const ROOT = 'todo'; export const keys = { all: [ROOT] as const, list: (f) => [...keys.all, 'list', f] as const, one: (id) => [ROOT, 'one', id] };",
      'read.ts': `${RQ}import { keys } from './keys';\nexport const a = (f) => useQuery({ queryKey: keys.list(f) });`,
      'w.ts': "import { keys } from './keys';\nexport const a = (qc) => qc.invalidateQueries({ queryKey: keys.all });\nexport const b = (qc, i) => qc.invalidateQueries({ queryKey: keys.one(i) });\nexport const c = (qc) => qc.setQueryData(keys.all, 1);\nexport const d = (qc) => qc.invalidateQueries({ queryKey: keys.all, exact: true });",
    });
    assert.deepEqual(wanted(sites), ['w.ts:2 → read.ts']);
  });

  test('keys of one general function are told apart by what each caller gives it', (t) => {
    const sites = sitesOf(t, {
      'util.ts': 'export function makeKey(root: string, args: object) { return [root, args]; }',
      'keys.ts': "import { makeKey } from './util'; export const USERS = 'users'; export const user = (id) => makeKey(USERS, { id }); export const post = (id) => makeKey('posts', { id });",
      'read.ts': `${RQ}import { user } from './keys';\nexport const a = (id) => useQuery({ queryKey: user(id) });`,
      'w.ts': "import { user, post, USERS } from './keys';\nexport const a = (qc, i) => qc.invalidateQueries({ queryKey: user(i) });\nexport const b = (qc, i) => qc.invalidateQueries({ queryKey: post(i) });\nexport const c = (qc) => qc.invalidateQueries({ queryKey: [USERS] });",
      'posts.ts': `${RQ}import { post } from './keys';\nexport const a = (id) => useQuery({ queryKey: post(id) });`,
    });
    assert.deepEqual(wanted(sites), ['w.ts:2 → read.ts', 'w.ts:3 → posts.ts', 'w.ts:4 → read.ts']);
    assert.deepEqual(reasons(sites), []);
  });

  test('a key whose first part only a caller could tell is left out', (t) => {
    const sites = sitesOf(t, {
      'util.ts': 'export const makeKey = (root: string, id: string) => [root, id];',
      'w.ts': "import { makeKey } from './util';\nexport const a = (qc, root, i) => qc.invalidateQueries({ queryKey: makeKey(root, i) });\nexport const b = (qc, scope) => qc.invalidateQueries({ queryKey: [scope] });",
    });
    assert.deepEqual(reasons(sites), ['w.ts:2 first part not known', 'w.ts:3 first part not known']);
  });

  test('a key that changes after it is made, or is not written, is left out', (t) => {
    const sites = sitesOf(t, {
      'w.ts': "export function a(qc, id) { const key = ['a']; if (id) key.push(id); qc.invalidateQueries({ queryKey: key }); }\nexport const b = (qc) => qc.invalidateQueries();\nexport const c = (qc, queryKey) => qc.removeQueries({ queryKey });",
    });
    assert.deepEqual(reasons(sites), ['w.ts:1 reassigned', 'w.ts:2 no key', 'w.ts:3 parameter']);
  });

  test('useQuery of another library reads no key', (t) => {
    assert.deepEqual(sitesOf(t, { 'a.ts': "import { useQuery } from '@apollo/client'; useQuery({ queryKey: ['a'] });" }), []);
  });
});

describe('score', () => {
  const site = (file, role, ids, segments, more = {}) => ({ file, line: 1, kind: 'query', role, match: 'prefix', keys: [{ ids, segments }], why: [], home: '', ...more });
  const link = (from, to, more = {}) => ({ from, to, kind: 'state', key: 'query/a', conf: 'fact', lines: [1, 1], ...more });
  const none = () => false;

  test('a missed pair is blocked when code-map said so, and silent when it did not', () => {
    const sites = [site('w', 'write', ['d'], ['a']), site('r', 'read', ['d'], ['a']), site('s', 'read', ['d'], ['a']), site('v', 'write', ['d'], ['a'])];
    const got = scoreState(sites, [link('w', 'r')], [{ file: 'v', line: 1, kind: 'state', why: 'dynamic-key' }], none);
    assert.deepEqual(got.missed.map((m) => [m.from, m.to, m.how]), [['w', 's', 'silent'], ['v', 'r', 'dynamic-key'], ['v', 's', 'dynamic-key']]);
    assert.deepEqual([got.summary.pairs, got.summary.recall, got.summary.silent], [4, 25, 1]);
  });

  test('a link is wrong between other keys and between packages, right by an equal key, unjudged where an end is not known', () => {
    const sites = [site('w', 'write', ['d1'], ['a']), site('same', 'read', ['d2'], ['a', null]), site('other', 'read', ['d3'], ['b']),
      site('far', 'read', ['d4'], ['a'], { home: 'apps/x' }), site('dim', 'read', [], [], { keys: [], why: ['parameter'] })];
    const got = scoreState(sites, ['same', 'other', 'far', 'dim', 'gone'].map((to) => link('w', to)), [], none);
    assert.deepEqual(got.wrong.map((w) => [w.to, w.how]), [['other', 'another key'], ['far', 'another package']]);
    assert.deepEqual([got.summary.links, got.summary['same key'], got.summary.wrong, got.summary.unjudged], [5, 1, 2, 2]);
  });

  test('a key written two ways and read in one place is one pair', () => {
    const keys = [{ ids: ['d1'], segments: ['a', null] }, { ids: ['d2'], segments: ['a'] }];
    const both = (file, role) => site(file, role, [], [], { keys });
    assert.equal(scoreState([both('w', 'write'), both('r', 'read')], [], [], none).summary.pairs, 1);
  });

  test('tests, links inside one file and store paths are not scored', () => {
    const sites = [site('w', 'write', ['d'], ['a']), site('w', 'read', ['d'], ['a']), site('r_test', 'read', ['d'], ['a'])];
    const got = scoreState(sites, [link('w', 'w'), link('w', 'r_test'), link('w', 'r', { key: 'store/a' })], [], (f) => f.endsWith('_test'));
    assert.deepEqual([got.summary.pairs, got.summary.links], [0, 0]);
  });
});
