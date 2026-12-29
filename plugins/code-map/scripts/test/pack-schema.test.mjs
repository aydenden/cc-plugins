// The format of a pack: what is refused and why, and what the rows of one come to.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { verdictOf } from '../lib/origins.mjs';
import { BUILT_IN_PACKS } from '../lib/library-packs.mjs';
import { pointRows, rulesFor } from '../lib/pack-rows.mjs';
import { errorsOf } from '../lib/pack-schema.mjs';

const READ = { call: 'useBurrow', role: 'read', compare: 'cells', key: 'tunnel' };
const pack = (more = {}) => ({ format: 1, name: 'glorp', packages: { '@wumpus/glorp': '>=3 <4' }, points: [READ], ...more });
const withPoint = (more) => pack({ points: [{ ...READ, ...more }] });

test('a pack with every field in its place is taken', () => {
  assert.deepEqual(errorsOf(pack()), []);
  assert.deepEqual(errorsOf(pack({
    optionsKey: 'tunnel',
    points: [
      READ,
      { method: ['stash', 'evict'], on: ['useDen', 'createDen.typed()', 'Den'], role: 'write', compare: 'cells', key: 0, prefix: 'only', optional: true },
      { call: ['useBlow()', 'Blow#', 'Kennel#.next', '@wumpus/glorp/extra#blow'], role: 'write', compare: 'action', key: 0, named: true },
      { call: 'use*Bone', distinct: true, role: 'read', compare: 'path', key: 0, selector: true },
      { property: 'gives', role: 'read', compare: 'cells', key: 0, each: ['type', 'id'] },
      { variable: 'pick*', role: 'read', compare: 'path', key: 0, selector: true },
      { method: 'forEach', on: 'Den', role: 'noted' },
    ],
    values: [{ call: 'whistle', type: '$0', members: ['done'] }, { call: 'whistle.typed', gives: 'whistle' }, { call: 'burrow', is: 'argument' }],
    ignores: { useDen: 'gives the den, reads nothing' }, gaps: ['a key made in a loop'], sources: ['docs/keys.md'],
  })), []);
});

test('a field or a value the format does not have is refused, by the place it is at', () => {
  for (const [given, want] of [
    [[], /^a pack is an object$/],
    [pack({ format: 2 }), /^pack: "format" must be 1/],
    [pack({ scope: 'x' }), /^pack: no field is called "scope"/],
    [pack({ name: 'Glorp Den' }), /^pack: "name" must be/],
    [pack({ packages: {} }), /^pack: "packages" must be/],
    [pack({ packages: { glorp: 'latest' } }), /^pack: "packages" must be .*range of versions/],
    [{ format: 1, name: 'glorp', packages: { glorp: '*' } }, /^pack: "points" is missing$/],
    [withPoint({ options: true }), /^points\[0\]: no field is called "options"/],
    [withPoint({ role: 'reads' }), /^points\[0\]: "role" must be "read", "write", "both", "noted"$/],
    [withPoint({ compare: 'prefix' }), /^points\[0\]: "compare" must be/],
    [withPoint({ call: '^useBurrow$' }), /^points\[0\]: "call" must be a name/],
    [withPoint({ key: -1 }), /^points\[0\]: "key" must be/],
    [withPoint({ optional: false }), /^points\[0\]: "optional" must be true, or left out$/],
    [withPoint({ property: 'gives' }), /^points\[0\]: needs exactly one of/],
    [withPoint({ call: undefined, method: 'stash' }), /^points\[0\]: "method" and "on" go together$/],
    [withPoint({ call: 'use*Bone' }), /needs "distinct"/],
    [withPoint({ named: true }), /"named" is for/],
    [withPoint({ selector: true }), /"selector" is for/],
    [withPoint({ prefix: 'partial' }), /"partial" is for/],
    [withPoint({ follow: true }), /"follow" goes beside/],
    [pack({ values: [{ call: 'whistle' }] }), /^values\[0\]: needs exactly one of type, gives, is$/],
    [pack({ values: [{ call: 'whistle', gives: 'howl' }] }), /^values\[0\]: "gives" names howl/],
    [pack({ values: [{ call: 'whistle', type: '$0' }, { call: 'whistle', is: 'argument' }] }), /^values: whistle has two rows$/],
  ]) {
    const errors = errorsOf(given);
    assert.equal(errors.length, 1, `${JSON.stringify(given)}: ${errors.join(' / ')}`);
    assert.match(errors[0], want);
  }
});

const libraryOf = (...points) => pointRows(pack({ points: points.map(({ call, method, on }) => ({ role: 'write', compare: 'whole', key: 0, ...(call && { call }), ...(method && { method, on }) })) }))[0].library;

test('a call is of a row by the way to it, of something else, or not known: what another package hands back may be anything', () => {
  const of = libraryOf({ call: ['stash', 'useStash()', 'Blow#', '@wumpus/glorp/extra#bury', 'StoreModule.add'] }, { method: 'stash', on: ['useDen', 'Den', 'Dens'] });
  const mine = (path, spec = '@wumpus/glorp') => ({ spec, path });
  for (const [got, want, called] of [
    [null, 'unknown'], [{ here: true }, 'no'],
    [mine('stash'), 'yes'], [mine('stash', '@wumpus/glorp/deep'), 'yes'], [mine('useStash()'), 'yes'], [mine('useStash'), 'no'], [mine('Blow#'), 'yes'], [mine('StoreModule.add'), 'yes'],
    [mine('useDen().stash'), 'yes'], [mine('Den#.stash'), 'yes'], [mine('Dens.stash'), 'yes'], [mine('useOther().stash'), 'no'], [mine('useDen().keep'), 'no'],
    [mine('bury', '@wumpus/glorp/extra'), 'yes'], [mine('bury'), 'no'],
    [mine('default'), 'yes', 'stash'], [mine('default'), 'no', 'other'], [mine('default().stash'), 'no', 'stash'],
    [mine('stash', 'made-up-editor'), 'no'], [mine('View#.stash', 'made-up-editor'), 'no'], [mine('client.stash', 'made-up-client'), 'unknown'],
    [mine('useContext().stash', 'react'), 'unknown'], [mine('useReducer().1', 'react'), 'no'], [mine('useMutation().stash', '@tanstack/react-query'), 'no'],
  ]) assert.equal(verdictOf(of, got, called, rulesFor(BUILT_IN_PACKS)), want, `${JSON.stringify(got)} ${called ?? ''}`);
});

test('rows that differ only in what they are about are one, and a row between them keeps them apart', () => {
  const stash = { method: 'stash', on: 'Den', role: 'write', compare: 'whole', key: 0 };
  const call = { call: 'stash', role: 'write', compare: 'whole', key: 0 };
  assert.deepEqual(pointRows(pack({ points: [call, stash] })).map((r) => r.match.callee), ['^(stash)$|(^|\\.)(stash)$']);
  assert.equal(pointRows(pack({ points: [call, READ, stash] })).length, 3);
});

test('code-map itself names no state library: what it knows of one is in a pack', () => {
  const lib = new URL('../lib/', import.meta.url);
  const LIBRARY = /tanstack|swr|ngrx|reduxjs|react-redux|react-query|jotai|zustand/i;
  // a function a state library exports may send a request, which is a rule of HTTP
  const lines = fs.readdirSync(lib).flatMap((f) => fs.readFileSync(new URL(f, lib), 'utf8').split('\n').map((l) => `${f}: ${l.trim()}`));
  assert.deepEqual(lines.filter((l) => LIBRARY.test(l) && !/^(point-packs\.mjs: \{ rule: '[\w-]+', langs: JS, kind: 'http'|urls\.mjs: const READ_ELSEWHERE = )/.test(l)), []);
});
