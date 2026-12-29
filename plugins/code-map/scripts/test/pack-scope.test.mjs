// Which packs hold where: versions, a local pack over one that comes with code-map, and files that need reading again.
import assert from 'node:assert/strict';
import test from 'node:test';

import { choosePacks, hashOfPack } from '../lib/pack-scope.mjs';
import { meets, rangeOf } from '../lib/versions.mjs';

test('two ranges meet when some version is in both', () => {
  for (const [a, b, want] of [
    ['^5.0.0', '>=4 <6', true], ['^3.39.1', '>=4 <6', false], ['~4.2', '4.x', true], ['5', '>=4 <6', true], ['4.36.1', '>=4 <6', true],
    ['^0.3.1', '0.4', false], ['^0.0.3', '<=0.0.3', true], ['^0.0.3', '>0.0.3', false], ['*', '>=9', true], ['^3 || ^4', '>=4 <6', true],
    ['1.2 - 1.4', '1.4.9', true], ['1.2 - 1.4', '1.5', false], ['>= 4.0 < 5', '4.9.9', true], ['v5.0.0-beta.1', '>=5', true], ['>5', '5.9', false], ['<4', '4', false],
  ]) assert.equal(meets(rangeOf(a), rangeOf(b)), want, `${a} and ${b}`);
});

test('what is no range of versions is said to be none', () => {
  for (const text of ['latest', 'workspace:*', 'catalog:', 'git+https://example.com/x.git', 'file:../x', '>5 <4']) assert.equal(rangeOf(text), null, text);
});

const pack = (name, packages, more = {}) => ({ format: 1, name, packages, points: [{ call: `use${name}`, role: 'read', compare: 'whole', key: 0 }], ...more });
const manifest = (dependencies, more = {}) => JSON.stringify({ dependencies, ...more });

test('a pack holds in a folder unless the nearest package.json that names its package has a version out of its range', () => {
  const { packs, namesFor, skipped } = choosePacks({
    builtIn: [pack('burrow', { '@wumpus/burrow': '*' })],
    local: [pack('glorp', { '@wumpus/glorp': '>=4 <6' })],
    manifests: {
      'package.json': manifest({ '@wumpus/glorp': '^5.1.0' }), 'apps/old/package.json': manifest({ '@wumpus/glorp': '^3.0.0' }),
      'apps/peer/package.json': manifest({}, { peerDependencies: { '@wumpus/glorp': 'workspace:*' } }), 'apps/none/package.json': manifest({}),
    },
  });
  assert.deepEqual(packs.map((p) => p.name), ['glorp', 'burrow']);
  for (const file of ['src/a.ts', 'apps/none/a.ts', 'apps/peer/a.ts']) assert.equal(namesFor(file), undefined, `${file}: every pack holds`);
  assert.deepEqual(namesFor('apps/old/src/a.ts'), ['burrow']);
  assert.deepEqual(skipped, [{ name: 'glorp', package: '@wumpus/glorp', range: '>=4 <6', declared: '^3.0.0', at: 'apps/old/package.json' }]);
});

test('a pack out of its range wherever its package is used is left out altogether', () => {
  const { packs } = choosePacks({ builtIn: [], local: [pack('glorp', { '@wumpus/glorp': '4' })], manifests: { 'package.json': manifest({ '@wumpus/glorp': '^3.0.0' }) } });
  assert.deepEqual(packs, []);
});

test('a local pack comes before one of code-map, and takes its place by name or package by package', () => {
  const builtIn = [pack('burrow', { '@wumpus/burrow': '*', '@wumpus/tunnel': '*' }), pack('glorp', { '@wumpus/glorp': '*' })];
  const manifests = { 'package.json': manifest({ '@wumpus/burrow': '1', '@wumpus/tunnel': '1' }) };
  const choose = (local, from = manifests) => choosePacks({ builtIn, local, manifests: from });

  const shared = choose([pack('den', { '@wumpus/tunnel': '*' })]);
  assert.deepEqual(shared.packs.map((p) => [p.name, Object.keys(p.packages), Boolean(p.local)]), [['den', ['@wumpus/tunnel'], true], ['burrow', ['@wumpus/burrow'], false], ['glorp', ['@wumpus/glorp'], false]]);
  assert.deepEqual(shared.replaced, [{ name: 'burrow', by: 'den', packages: ['@wumpus/tunnel'] }]);

  // what is left of it is about packages nothing here uses
  assert.deepEqual(choose([pack('den', { '@wumpus/tunnel': '*' })], {}).packs.map((p) => p.name), ['den', 'glorp']);
  assert.deepEqual(choose([pack('burrow', { '@wumpus/other': '*' })]).packs.map((p) => [p.name, Boolean(p.local)]), [['burrow', true], ['glorp', false]]);
});

test('the hash of a pack says what it is, and whose', () => {
  const one = pack('glorp', { '@wumpus/glorp': '*' });
  assert.match(hashOfPack(one), /^[\da-f]{8}$/);
  assert.equal(hashOfPack(one), hashOfPack(structuredClone(one)));
  assert.notEqual(hashOfPack(one), hashOfPack({ ...one, local: true }));
});
