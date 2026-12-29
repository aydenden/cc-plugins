// What the rows of a pack come to in a repository: links, calls not read, and packs beside each other. The library is made up.
import assert from 'node:assert/strict';
import test from 'node:test';

import { extractFacts } from '../lib/facts.mjs';
import { openGrammars } from '../lib/grammars.mjs';
import { buildGraph, makeContext } from '../lib/graph.mjs';
import { BUILT_IN_PACKS } from '../lib/library-packs.mjs';
import { errorsOf } from '../lib/pack-schema.mjs';

const grammars = await openGrammars();
const needsInstall = grammars ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

const GLORP = {
  format: 1, name: 'glorp', packages: { '@wumpus/glorp': '*' }, local: true, optionsKey: 'tunnel',
  points: [
    { call: 'useBurrow', role: 'read', compare: 'cells', key: 'tunnel' },
    { method: 'stash', on: ['useDen', 'Den'], role: 'write', compare: 'cells', key: 0 },
    { method: 'flood', on: ['useDen', 'Den'], role: 'write', compare: 'cells', key: 'tunnel', optional: true, prefix: true },
  ],
};

/** The state links, and the state calls that were not read, of files over these packs. */
async function run(files, packs = [GLORP, ...BUILT_IN_PACKS], of = {}) {
  for (const { local, ...p } of packs) assert.deepEqual(errorsOf(p), []);
  const sources = Object.entries(files).map(([path, lines]) => ({ path, text: lines.join('\n'), ...(of[path] && { packs: of[path] }) }));
  const g = buildGraph(await extractFacts(sources, { grammars, forGraph: true, packs }), makeContext(sources.map((s) => s.path)), { packs });
  return {
    links: g.links.filter((l) => l.kind === 'state').map((l) => `${l.from}:${l.lines[0]} -> ${l.to}:${l.lines[1]} ${l.key}${l.by ? ` by ${l.by}` : ''}`).sort(),
    unresolved: g.unresolved.filter((u) => u.kind === 'state').map((u) => `${u.file}:${u.line} ${u.why}`),
  };
}
const withPoint = (point) => ({ ...GLORP, points: [...GLORP.points, point] });
const READER = ["import { useBurrow } from '@wumpus/glorp';", "useBurrow({ tunnel: ['roots', id] });", "useBurrow({ tunnel: ['moss'] });"];

test('a library no pack of code-map is about is read by a pack of this machine, and its links say so', needsInstall, async () => {
  const files = { 'read.ts': READER, 'write.ts': ["import { useDen } from '@wumpus/glorp';", 'const den = useDen();', "den.stash(['moss'], 1);"] };
  assert.deepEqual(await run(files), { links: ['write.ts:3 -> read.ts:3 glorp/moss by glorp'], unresolved: [] });
  assert.deepEqual(await run(files, BUILT_IN_PACKS), { links: [], unresolved: [] });
});

test('links by the packs of code-map do not say so', needsInstall, async () => {
  const got = await run({ 'a.ts': ["import { useQuery, useQueryClient } from '@tanstack/react-query';", "useQuery({ queryKey: ['a'] });", "useQueryClient().invalidateQueries({ queryKey: ['a'] });"] });
  assert.deepEqual(got.links, ['a.ts:3 -> a.ts:2 query/a']);
});

test('a pack that does not hold for a file makes no points there', needsInstall, async () => {
  const writer = ["import { Den } from '@wumpus/glorp';", "new Den().stash(['moss'], 1);"];
  const got = await run({ 'read.ts': READER, 'new.ts': writer, 'old/use.ts': writer }, undefined, { 'old/use.ts': ['query'] });
  assert.deepEqual(got.links, ['new.ts:2 -> read.ts:3 glorp/moss by glorp']);
});

test('options that do not name the key are not read, though the key may be left out', needsInstall, async () => {
  const den = ["import { Den } from '@wumpus/glorp';", 'const den = new Den();'];
  assert.deepEqual((await run({ 'read.ts': READER, 'all.ts': [...den, 'den.flood();'] })).links, ['all.ts:3 -> read.ts:2 glorp/roots/:param by glorp', 'all.ts:3 -> read.ts:3 glorp/moss by glorp']);
  for (const call of ['den.flood({ when: (t) => t.old });', 'den.flood(pick(1));', 'den.flood(options);']) {
    assert.deepEqual(await run({ 'read.ts': READER, 'some.ts': [...den, call] }), { links: [], unresolved: ['some.ts:3 dynamic-key'] }, call);
  }
});

test('`both` reads and writes, and does not reach itself', needsInstall, async () => {
  const both = { call: 'useNook', role: 'both', compare: 'cells', key: 0, prefix: true };
  const got = await run({ 'a.ts': ["import { useNook, useBurrow } from '@wumpus/glorp';", "useNook(['moss']);", "useNook(['moss', 'deep']);", "useBurrow({ tunnel: ['moss'] });"] }, [withPoint(both)]);
  // a read is of its own key alone
  assert.deepEqual(got.links, ['a.ts:2 -> a.ts:3 glorp/moss/deep by glorp', 'a.ts:2 -> a.ts:4 glorp/moss by glorp']);
});

test('`noted` makes no link and is reported as not read', needsInstall, async () => {
  const noted = { method: 'forEach', on: 'Den', role: 'noted' };
  const got = await run({ 'read.ts': READER, 'a.ts': ["import { Den } from '@wumpus/glorp';", 'new Den().forEach(drop);', '[1].forEach(drop);'] }, [withPoint(noted)]);
  assert.deepEqual(got, { links: [], unresolved: ['a.ts:2 noted'] });
});

test('what a function returns goes by the member taken out of it', needsInstall, async () => {
  const got = await run({ 'read.ts': READER, 'a.ts': ["import { useTools } from '@wumpus/glorp';", 'const { dig } = useTools();', "dig(['moss']);"] },
    [withPoint({ call: 'useTools().dig', role: 'write', compare: 'cells', key: 0 })]);
  assert.deepEqual(got.links, ['a.ts:3 -> read.ts:3 glorp/moss by glorp']);
});

test('a member of a default export is of the library under the name the pack gives that export', needsInstall, async () => {
  const pack = { ...GLORP, points: [{ call: 'Glorp.get', role: 'read', compare: 'whole', key: 0 }, { method: 'set', on: 'Glorp', role: 'write', compare: 'whole', key: 0 }] };
  const got = await run({
    'own.ts': ["import Glorp from '@wumpus/glorp';", "Glorp.get('moss');", "export const keep = Glorp;"], 'named.ts': ["import G from '@wumpus/glorp';", "G.set('moss', 1);", "G.get('moss');"],
  }, [pack]);
  assert.deepEqual(got.links, ['named.ts:2 -> named.ts:3 glorp/moss by glorp', 'named.ts:2 -> own.ts:2 glorp/moss by glorp']);
});

test('`on` may be reached through a default export, or be of one subpath', needsInstall, async () => {
  const pack = { ...GLORP, points: [{ method: 'get', on: 'Glorp.with', role: 'read', compare: 'whole', key: 0 }, { method: 'set', on: '@wumpus/glorp/deep#dens', role: 'write', compare: 'whole', key: 0 }] };
  const got = await run({
    'a.ts': ["import G from '@wumpus/glorp';", 'const mine = G.with({});', "mine.get('moss');"],
    'b.ts': ["import { dens } from '@wumpus/glorp/deep';", 'const d = dens();', "d.set('moss', 1);"], 'c.ts': ["import { dens } from '@wumpus/glorp';", 'const d = dens();', "d.set('moss', 1);"],
  }, [pack]);
  assert.deepEqual(got.links, ['b.ts:3 -> a.ts:3 glorp/moss by glorp']);
});

const GNARL = {
  format: 1, name: 'gnarl', packages: { '@wumpus/gnarl': '*' }, local: true,
  points: [
    { method: 'stash', on: 'Trunk', role: 'write', compare: 'whole', key: 0 }, { call: 'useBark', role: 'read', compare: 'whole', key: 0 },
    { call: 'onSign', role: 'read', compare: 'action', key: 0, named: true }, { method: 'sign', on: 'Trunk', role: 'write', compare: 'action', key: 0, named: true },
  ],
  values: [{ call: 'createAction', type: 'gnarl:$0' }],
};

test('one method name in two packs is of the one its object is of, though only another file says which', needsInstall, async () => {
  const files = (lib, cls) => ({
    'one.ts': [`import { ${cls} } from '${lib}';`, `export const it = new ${cls}();`], 'use.ts': ["import { it } from './one';", "it.stash('moss');"],
    'read.ts': READER, 'bark.ts': ["import { useBark } from '@wumpus/gnarl';", "useBark('moss');"],
  });
  assert.deepEqual((await run(files('@wumpus/glorp', 'Den'), [GLORP, GNARL])).links, ['use.ts:2 -> read.ts:3 glorp/moss by glorp']);
  assert.deepEqual((await run(files('@wumpus/gnarl', 'Trunk'), [GLORP, GNARL])).links, ['use.ts:2 -> bark.ts:2 gnarl/moss by gnarl']);
});

test('one function name in two packs makes what the library it is imported from makes', needsInstall, async () => {
  const got = await run({
    'a.ts': ["import { createAction, Trunk, onSign } from '@wumpus/gnarl';", "export const went = createAction('went');", 'new Trunk().sign(went());', 'onSign(went);'],
    'b.ts': ["import { createAction, on } from '@ngrx/store';", "export const came = createAction('came');", 'on(came, f);'],
    'c.ts': ["import { useStore } from 'react-redux';", "import { came } from './b';", 'useStore().dispatch(came());'],
  }, [GNARL, ...BUILT_IN_PACKS]);
  assert.deepEqual(got.links, ['a.ts:3 -> a.ts:4 action/gnarl:went by gnarl', 'c.ts:3 -> b.ts:3 action/came']);
});
