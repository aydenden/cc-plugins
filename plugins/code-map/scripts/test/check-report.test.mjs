import assert from 'node:assert/strict';
import test from 'node:test';

import { explore, report } from '../lib/check.mjs';

// A checkout whose retry can charge twice; the double charge survives into the paid state.
const checkout = {
  init: { phase: 'idle', charges: 0 },
  actions: {
    pay: (s) => (s.phase === 'idle' ? { phase: 'paying', charges: s.charges + 1 } : null),
    confirm: (s) => (s.phase === 'paying' ? { ...s, phase: 'paid' } : null),
    retry: (s) => (s.phase === 'paying' && s.charges < 2 ? { ...s, charges: s.charges + 1 } : null),
  },
  invariants: { ChargedOnce: (s) => s.charges <= 1 },
  terminal: (s) => s.phase === 'paid',
  view: { state: (s) => ({ idle: 'Cart', paying: 'Paying', paid: 'Paid' })[s.phase] },
};

test('a broken rule keeps the shortest counterexample for each state label it breaks in', () => {
  const r = explore(checkout);
  const ce = r.counterexamples.get('ChargedOnce');
  assert.deepEqual(ce.examples.map((e) => e.label), ['Paying', 'Paid']);
  assert.deepEqual(ce.examples.map((e) => r.nodes[e.id].depth), [2, 3]);
  assert.equal(ce.total, 2);
});

test('🚨 perRule caps the counterexamples kept but the search still counts every breaking state', () => {
  const r = explore(checkout, { perRule: 1 });
  const ce = r.counterexamples.get('ChargedOnce');
  assert.deepEqual(ce.examples.map((e) => e.label), ['Paying']);
  assert.equal(ce.total, 2);
  assert.equal(r.nodes.length, 5);
});

test('the report walks the first counterexample in full and gives each other one a line', () => {
  const lines = report(checkout, explore(checkout)).split('\n');
  const at = lines.indexOf('- ChargedOnce: BREAKS in 2 step(s)');
  assert.notEqual(at, -1);
  assert.deepEqual(lines.slice(at + 1, at + 6).map((l) => l.trim().split(' → ')[0]), ['0. start', '1. pay', '2. retry', 'also: Paid in 3 step(s)', '2 breaking state(s) in all']);
});

test('a path line names the state by its label and shows only what the rule read', () => {
  const text = report(checkout, explore(checkout));
  assert.match(text, /2\. retry → Paying \{charges: 2\}/);
  assert.doesNotMatch(text, /"phase"/);
});
