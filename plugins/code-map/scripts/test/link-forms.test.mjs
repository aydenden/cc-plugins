// Each way a library writes a key, from source to link, against what a reader of the source would say.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { extractFacts } from '../lib/facts.mjs';
import { openGrammars } from '../lib/grammars.mjs';
import { buildGraph, isManifest, makeContext } from '../lib/graph.mjs';
import { FORM_GAPS, TICKETS } from './link-form-gaps.mjs';
import { FORMS, markedSites, vanished, wrongIn } from './link-forms.mjs';

const installed = fileURLToPath(new URL('../../node_modules', import.meta.url));
const needsInstall = fs.existsSync(`${installed}/web-tree-sitter`) ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

async function run(row) {
  const sources = Object.entries(row.files).map(([path, lines]) => ({ path, text: lines.join('\n') }));
  const extracted = await extractFacts(sources, { grammars: await openGrammars(), forGraph: true });
  return wrongIn(row, extracted.facts, buildGraph(extracted, makeContext(sources.map((s) => s.path), Object.fromEntries(sources.filter((s) => isManifest(s.path)).map((s) => [s.path, s.text])))));
}

for (const [id, row] of Object.entries(FORMS)) {
  test(`${row.lib}: ${row.form} [${id}]`, needsInstall, async () => {
    const { why, ticket, ...known } = FORM_GAPS[id] ?? {};
    assert.deepEqual(await run(row), known, why && `differs from its entry in link-form-gaps.mjs (${ticket ?? 'no ticket'}): when it is fixed, shorten or remove the entry`);
  });
}

test('a gap names a row, what is wrong, why, and the ticket that fixes it, or null for none', () => {
  for (const [id, gap] of Object.entries(FORM_GAPS)) {
    assert.ok(FORMS[id], `${id} is no row`);
    assert.ok(gap.why, `${id} has no reason`);
    assert.ok(gap.ticket === null || Object.values(TICKETS).includes(gap.ticket), `${id} names no known ticket`);
    assert.ok(gap.missing || gap.extra || gap.vanished, `${id} says nothing is wrong`);
  }
});

test('every end a row expects, and every site it excludes, is marked in its sources', () => {
  for (const [id, row] of Object.entries(FORMS)) {
    const sites = [...new Set(markedSites(row.files))];
    const expected = { links: row.links ?? [], unresolved: row.unresolved ?? [], unsure: row.unsure ?? [] };
    assert.deepEqual(vanished([markedSites(row.files)], expected, row.excluded), [], `${id}: a marked site has no expected outcome`);
    const named = [
      ...expected.links.flatMap((l) => { const [, from, to, kind] = /^(\S+) -> (\S+) (\S+) /.exec(l); return [`${from} ${kind}`, `${to} ${kind}`]; }),
      ...expected.unresolved.map((u) => u.slice(0, u.lastIndexOf(' '))),
      ...expected.unsure.map((u) => u.split(' ').slice(0, 2).join(' ')),
      ...Object.keys(row.excluded ?? {}),
    ];
    assert.deepEqual(named.filter((s) => !sites.includes(s)), [], `${id}: an expected outcome is at no marked site`);
    assert.ok(Object.values(row.excluded ?? {}).every(Boolean), `${id}: an exclusion has no reason`);
  }
});

test('a site ends in a link, as unresolved or excluded; anything else has vanished', () => {
  const sites = markedSites({ 'a.ts': ['f(); // @http', 'g(); // @http @state', 'on(a, b); // @state x2', 'h();'] });
  assert.deepEqual(sites, ['a.ts:1 http', 'a.ts:2 http', 'a.ts:2 state', 'a.ts:3 state', 'a.ts:3 state']);
  const got = { links: ['a.ts:1 -> b.ts:1 http GET /x y fact', 'c.ts:1 -> a.ts:3 state action/a fact'], unresolved: ['a.ts:2 state dynamic-key'] };
  assert.deepEqual(vanished([sites], got), ['a.ts:2 http', 'a.ts:3 state'], 'one of two actions on a line is not enough');
  assert.deepEqual(vanished([sites], got, { 'a.ts:2 http': 'no client', 'a.ts:3 state': 'one is ours' }), []);
  assert.deepEqual(vanished([sites, ['d.ts:1 event']], got), ['a.ts:2 http', 'a.ts:3 state', 'd.ts:1 event'], 'a point only the extractor saw counts too');
});

/** The links and unresolved points of files given as path → lines, one line each. */
async function joined(files) {
  const { missing, extra = [] } = await run({ files, links: [], unresolved: [] });
  assert.equal(missing, undefined);
  return extra;
}
const DEFS = { 'def.ts': ["export const load = createAction('[T] Load');", "export const drop = createAction('[T] Drop');"], 'w.ts': ["import * as A from './def';", 'export const w = (s) => { s.dispatch(A.load()); s.dispatch(A.drop()); };'] };

test('each action handed to `ofType` is read, a written type among them; the reducer after them in `on` is none, though it has a name', needsInstall, async () => {
  assert.deepEqual(await joined({ ...DEFS, 'r.ts': ["import { load } from './def';", "export const e = (a) => a.pipe(ofType(load, '[T] Drop'));"] }),
    ['w.ts:2 -> r.ts:2 state action/[T] Drop fact', 'w.ts:2 -> r.ts:2 state action/[T] Load fact']);
  assert.deepEqual(await joined({ ...DEFS, 'r.ts': ["import { load, drop } from './def';", 'export const r = createReducer(0, on(load, drop));'] }),
    ['w.ts:2 -> r.ts:2 state action/[T] Load fact']);
});

test('a name declared as something else is not joined to the only action of that name', needsInstall, async () => {
  assert.deepEqual(await joined({ ...DEFS, 'thunks.ts': ['export const load = () => (dispatch) => {};'], 'r.ts': ["import { load } from './def';", 'export const r = createReducer(0, on(load, f));'],
    'x.ts': ["import { load } from './thunks';", 'export const x = (s) => s.dispatch(load());'] }), ['w.ts:2 -> r.ts:2 state action/[T] Load fact']);
});

test('an HTTP client is found through a renamed import and a namespace, and a member of it is no client', needsInstall, async () => {
  const server = ["import express from 'express';", 'const app = express();', "app.get('/api/users', f);"];
  const client = ["import axios from 'axios';", "export const api = axios.create({ baseURL: '/api' });"];
  const call = (line, use) => ({ 'server.ts': server, 'client.ts': client, 'call.ts': [line, `export const go = () => ${use}('/users');`] });
  for (const [line, use] of [["import { api as http } from './client';", 'http.get'], ["import * as C from './client';", 'C.api.get']]) {
    assert.deepEqual(await joined(call(line, use)), ['call.ts:2 -> server.ts:3 http GET /api/users fact'], use);
  }
  assert.deepEqual(await joined(call("import { api } from './client';", 'api.v2.get')), []);
});
