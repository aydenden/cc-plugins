import assert from 'node:assert/strict';
import test from 'node:test';

import { canonical, chartOf, explore, pathTo, report } from '../lib/check.mjs';

// A checkout with a retry that can charge twice: pay → paying → paid, and a retry from paying that charges again.
const checkout = {
  init: { phase: 'idle', charges: 0 },
  actions: {
    pay: (s) => (s.phase === 'idle' ? { phase: 'paying', charges: s.charges + 1 } : null),
    confirm: (s) => (s.phase === 'paying' ? { ...s, phase: 'paid' } : null),
    retry: (s) => (s.phase === 'paying' && s.charges < 2 ? { ...s, charges: s.charges + 1 } : null),
  },
  invariants: { ChargedOnce: (s) => s.charges <= 1 },
  terminal: (s) => s.phase === 'paid',
  view: {
    title: 'Checkout',
    state: (s) => ({ idle: 'Cart', paying: 'Paying', paid: 'Paid' })[s.phase],
    step: (a) => ({ pay: 'you press pay', confirm: 'the bank confirms', retry: 'the request retries' })[a],
  },
};

test('canonical JSON ignores key order', () => {
  assert.equal(canonical({ b: 1, a: [2, { d: 1, c: 2 }] }), canonical({ a: [2, { c: 2, d: 1 }], b: 1 }));
});

test('BFS finds every state and the shortest path to a broken rule', () => {
  const r = explore(checkout);
  assert.equal(r.nodes.length, 5);
  assert.equal(r.limitReached, false);
  const path = pathTo(r, r.broken.get('ChargedOnce'));
  assert.deepEqual(path.map((s) => s.action), [null, 'pay', 'retry']);
  assert.deepEqual(path.at(-1).state, { phase: 'paying', charges: 2 });
});

test('🚨 a state with no step out is a deadlock unless the model calls it terminal', () => {
  const stuck = { init: { n: 0 }, actions: { inc: (s) => (s.n < 2 ? { n: s.n + 1 } : null) } };
  const r = explore(stuck);
  assert.deepEqual(pathTo(r, r.broken.get('NoDeadlock')).map((s) => s.state.n), [0, 1, 2]);
  assert.equal(explore({ ...stuck, terminal: (s) => s.n === 2 }).broken.has('NoDeadlock'), false);
  assert.equal(explore({ ...stuck, checkDeadlock: false }).broken.has('NoDeadlock'), false);
});

test('🚨 the state limit stops the search and says so', () => {
  const counter = { init: { n: 0 }, actions: { inc: (s) => ({ n: s.n + 1 }) } };
  const r = explore(counter, { maxStates: 100 });
  assert.equal(r.nodes.length, 100);
  assert.equal(r.limitReached, true);
  assert.match(report(counter, r), /stopped at the limit/);
});

test('an action may return several next states (nondeterminism)', () => {
  const coin = { init: { side: null }, actions: { flip: (s) => (s.side ? null : [{ side: 'H' }, { side: 'T' }]) }, checkDeadlock: false };
  assert.equal(explore(coin).nodes.length, 3);
});

test('the chart merges model states by label, drops same-label steps, and marks broken states', () => {
  const r = explore(checkout);
  const c = chartOf(checkout, r);
  assert.deepEqual(c.states.map((s) => s.label), ['Cart', 'Paying', 'Paid']);
  const paying = c.states.find((s) => s.label === 'Paying');
  assert.equal(paying.mark, 'mayBreak');
  assert.deepEqual(paying.rules, ['ChargedOnce']);
  assert.ok(c.arrows.every((a) => a.from !== a.to));
  assert.deepEqual(c.arrows.map((a) => a.label).sort(), ['the bank confirms', 'you press pay']);
});

test('a step label of null hides that arrow', () => {
  const m = { ...checkout, view: { ...checkout.view, step: (a) => (a === 'confirm' ? null : a) } };
  assert.ok(!chartOf(m, explore(m)).arrows.some((a) => a.label === 'confirm'));
});

test('the report names each rule, its verdict and the numbered path in the reader\'s words', () => {
  const text = report(checkout, explore(checkout));
  assert.match(text, /- ChargedOnce: BREAKS in 2 step\(s\)/);
  assert.match(text, /1\. you press pay/);
  assert.match(text, /2\. the request retries/);
});

test('🚨 a model without actions or initial state is rejected', () => {
  assert.throws(() => explore({ init: {} }), /actions/);
  assert.throws(() => explore({ init: [], actions: {} }), /init/);
});
