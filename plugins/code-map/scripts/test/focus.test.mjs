import assert from 'node:assert/strict';
import test from 'node:test';

import { declares, fileFocus, textSymbolFocus } from '../lib/focus.mjs';
import { renderFocus } from '../lib/render.mjs';

const graph = {
  edges: [
    { from: 'a.ts', to: 'core.ts' },
    { from: 'b.ts', to: 'a.ts' },
    { from: 'c.ts', to: 'b.ts' },
    { from: 'core.ts', to: 'util.ts' },
  ],
};

test('file focus walks importers up to the depth and adds what the file imports', () => {
  const { nodes } = fileFocus(graph, 'core.ts', 2);
  assert.deepEqual([...nodes], [['core.ts', 0], ['a.ts', 1], ['b.ts', 2], ['util.ts', -1]]);
  assert.ok(!nodes.has('c.ts'));
});

test('declarations are found per language', () => {
  assert.ok(declares('x.ts', 'export async function chargeCard(a) {}', 'chargeCard'));
  assert.ok(declares('x.ts', 'export const chargeCard = () => 1', 'chargeCard'));
  assert.ok(declares('x.py', 'class Charger:\n    pass', 'Charger'));
  assert.ok(declares('x.go', 'func (s *Svc) Charge(ctx context.Context) error {', 'Charge'));
  assert.ok(declares('x.rs', 'pub fn charge(&self) {}', 'charge'));
  assert.ok(!declares('x.ts', 'chargeCard(1)', 'chargeCard'));
});

test('symbol focus separates declaring files from whole-word users, busiest first', () => {
  const r = textSymbolFocus([
    { path: 'pay.ts', text: 'export function charge() {}' },
    { path: 'cart.ts', text: 'charge(); charge(); recharge();' },
    { path: 'admin.ts', text: 'charge()' },
    { path: 'notes.md', text: 'charge' },
  ], 'charge');
  assert.deepEqual(r.defs, ['pay.ts']);
  assert.deepEqual(r.users, [{ file: 'cart.ts', count: 2 }, { file: 'admin.ts', count: 1 }]);
});

test('🚨 a language without declaration patterns still counts mentions instead of failing', () => {
  const r = textSymbolFocus([{ path: 'Api.cs', text: 'var x = Charge(); Charge();' }], 'Charge');
  assert.deepEqual(r, { defs: [], users: [{ file: 'Api.cs', count: 2 }] });
});

test('🚨 a non-identifier symbol is rejected instead of becoming a regex', () => {
  assert.throws(() => textSymbolFocus([], 'a.*'), /not a symbol/);
});

test('focus renders files boxed by group and caps the file count', () => {
  const { text, dropped } = renderFocus(
    { nodes: [{ file: 'core.ts', role: 'focus' }, { file: 'a.ts', role: 'user' }, { file: 'z.ts', role: 'user' }], edges: [{ from: 'a.ts', to: 'core.ts' }] },
    (f) => (f === 'z.ts' ? null : 'Server'),
    { maxFiles: 2, title: 'Who uses core.ts' },
  );
  assert.equal(dropped, 1);
  assert.match(text, /subgraph grp0\["Server"\]/);
  assert.match(text, /f_a_ts --> f_core_ts/);
  assert.match(text, /class f_core_ts focus/);
  assert.doesNotMatch(text, /z\.ts/);
});
