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

// a door that jams for good, or locks with the key inside; moves() lists the transitions each state defines
const door = {
  init: { at: 'closed', key: false },
  actions: {
    open: (s) => (s.at === 'closed' && s.key ? { ...s, at: 'open' } : null),
    jam: (s) => (s.at === 'closed' ? { ...s, at: 'jammed' } : null),
    lock: (s) => (s.at === 'closed' ? { ...s, at: 'locked' } : null),
  },
  moves: (s) => ({
    closed: [{ action: 'open', enabled: s.key }, { action: 'jam', enabled: true }, { action: 'lock', enabled: true }],
    jammed: [],
    locked: [{ action: 'unlock', enabled: s.key }],
  })[s.at],
};

test('a deadlock is classed as no transition defined, or every transition blocked by its guard', () => {
  const r = explore(door);
  const kindAt = Object.fromEntries([...r.deadlockKinds].map(([id, kind]) => [r.nodes[id].state.at, kind]));
  assert.deepEqual(kindAt, { jammed: 'undefined', locked: 'guarded' });
  const text = report(door, r);
  assert.match(text, /- NoDeadlock: BREAKS in 1 step\(s\)\n(?: {2}\d\..*\n)+ {2}stuck: no transition is defined out of this state/);
  assert.match(text, /also: .* in 1 step\(s\) — every transition out of it is blocked by a guard/);
});

test('🚨 without moves() a deadlock is reported as unclassified, not guessed', () => {
  const { moves, ...bare } = door;
  const r = explore(bare);
  assert.deepEqual([...new Set(r.deadlockKinds.values())], ['unclassified']);
  assert.match(report(bare, r), /stuck: the model gives no moves\(\), so a missing transition cannot be told from a blocked guard/);
});

test('🚨 a rule unbroken when the search hit its limit is reported as not proven, never as holding', () => {
  const counter = { init: { n: 0 }, actions: { inc: (s) => ({ n: s.n + 1 }) }, invariants: { Small: (s) => s.n < 1000 } };
  const text = report(counter, explore(counter, { maxStates: 100 }));
  assert.match(text, /- Small: not broken in the 100 state\(s\) explored — not proven/);
  assert.doesNotMatch(text, /Small: holds/);
});

test('🚨 a rule that holds only because its premise never happened is flagged vacuous', () => {
  // the refund rule speaks about refunded orders, but no action ever refunds
  const shop = {
    init: { paid: false, refunded: false, charges: 0 },
    actions: { pay: (s) => (s.paid ? null : { ...s, paid: true, charges: 1 }) },
    invariants: {
      RefundReturnsCharge: (s) => !s.refunded || s.charges === 0,
      PaidOnce: (s) => !s.paid || s.charges === 1,
    },
    premises: { RefundReturnsCharge: (s) => s.refunded, PaidOnce: (s) => s.paid },
    checkDeadlock: false,
  };
  const r = explore(shop);
  assert.deepEqual(Object.fromEntries([...r.vacuity].map(([rule, v]) => [rule, v.premiseSeen])), { RefundReturnsCharge: false, PaidOnce: true });
  const text = report(shop, r);
  assert.match(text, /- RefundReturnsCharge: holds — vacuously: its premise never held in any state explored/);
  assert.match(text, /- PaidOnce: holds$/m);
});

test('a path line names the state by its label and shows only what the rule read', () => {
  const text = report(checkout, explore(checkout));
  assert.match(text, /2\. retry → Paying \{charges: 2\}/);
  assert.doesNotMatch(text, /"phase"/);
});
