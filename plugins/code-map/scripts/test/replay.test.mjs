import assert from 'node:assert/strict';
import test from 'node:test';

import { replay } from '../lib/check.mjs';

const checkout = {
  init: { phase: 'idle', charges: 0 },
  actions: {
    pay: (s) => (s.phase === 'idle' ? { phase: 'paying', charges: s.charges + 1 } : null),
    confirm: (s) => (s.phase === 'paying' ? { ...s, phase: 'paid' } : null),
    retry: (s) => (s.phase === 'paying' && s.charges < 2 ? { ...s, charges: s.charges + 1 } : null),
  },
  invariants: { ChargedOnce: (s) => s.charges <= 1 },
};

test('a replayed trace walks the model step by step and names where each rule first broke', () => {
  const r = replay(checkout, [{ action: 'pay' }, { action: 'retry' }, { action: 'confirm' }]);
  assert.deepEqual(r.steps.map((s) => s.state.phase), ['idle', 'paying', 'paying', 'paid']);
  assert.deepEqual(r.broken, [{ rule: 'ChargedOnce', at: 2 }]);
  assert.equal(r.diverged, undefined);
});

test('🚨 a step the model cannot take ends the replay as diverged instead of throwing', () => {
  const r = replay(checkout, [{ action: 'pay' }, { action: 'pay' }, { action: 'confirm' }]);
  assert.equal(r.steps.length, 2);
  assert.equal(r.diverged.at, 1);
  assert.match(r.diverged.reason, /pay.*no next state/);
  assert.match(replay(checkout, [{ action: 'refund' }]).diverged.reason, /no action "refund"/);
});

test('a step with several next states takes the one picked, and an out-of-range pick diverges', () => {
  const coin = { init: { side: null }, actions: { flip: (s) => (s.side ? null : [{ side: 'H' }, { side: 'T' }]) } };
  assert.equal(replay(coin, [{ action: 'flip', pick: 1 }]).steps.at(-1).state.side, 'T');
  assert.match(replay(coin, [{ action: 'flip', pick: 2 }]).diverged.reason, /pick 2.*2 next state/);
});
