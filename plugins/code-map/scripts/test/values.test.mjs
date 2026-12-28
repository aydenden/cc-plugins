// What key an expression comes to, followed through the constants and functions of the files it names.
import assert from 'node:assert/strict';
import test from 'node:test';

import { keyReader } from '../lib/values.mjs';

const text = (s) => ({ text: s });
const ref = (s) => ({ ref: s });
const list = (...cells) => ({ list: cells });
const param = (i) => ({ param: i });
const call = (name, ...args) => ({ call: name, ...(args.length && { args }) });

/** `keyOf` of one file declaring these values; `lib.*` comes from a package, any other name from nowhere. */
function reader(values) {
  const names = new Set(Object.keys(values).map((n) => n.split('.')[0]));
  const { keyOf } = keyReader(new Map([['a.ts', values]]), (file, name) => (name.startsWith('lib') ? { outside: true } : names.has(name.split('.')[0]) ? { file: 'a.ts', name } : null));
  return (e) => keyOf('a.ts', e);
}
const UNKNOWN = { why: 'dynamic-key' };

test('a cell not known is a parameter, and the rest of the key stays', () => {
  const key = reader({ ROOT: text('todo') });
  assert.deepEqual(key(list(ref('ROOT'), text('list'), null)), { keys: [['todo', 'list', null]] });
  assert.deepEqual(key(list(ref('ROOT'), ref('id'), ref('lib.x'), { obj: { page: text('1') } })), { keys: [['todo', null, null, null]] });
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
