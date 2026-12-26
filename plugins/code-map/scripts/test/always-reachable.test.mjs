import assert from 'node:assert/strict';
import test from 'node:test';

import { chartOf, compareExpect, explore, pathTo, replay, replayReport, report } from '../lib/check.mjs';

// A job that runs out of retries has no way on, while the clock beside it never stops ticking.
const job = {
  init: { job: 'idle', clock: 'fresh', tries: 0 },
  actions: {
    start: (s) => (s.job === 'idle' ? { ...s, job: 'running' } : null),
    ok: (s) => (s.job === 'running' ? { ...s, job: 'done' } : null),
    fail: (s) => (s.job === 'running' ? { ...s, job: 'retrying' } : null),
    retry: (s) => (s.job === 'retrying' && s.tries < 2 ? { ...s, job: 'running', tries: s.tries + 1 } : null),
    reset: (s) => (s.job === 'done' ? { ...s, job: 'idle', tries: 0 } : null),
    tick: (s) => ({ ...s, clock: s.clock === 'fresh' ? 'old' : 'fresh' }),
  },
  alwaysReachable: { CanFinish: (s) => s.job === 'done' },
  view: { state: (s) => `${s.job}/${s.clock}` },
};

test('🚨 a trap NoDeadlock passes, because something else keeps moving, is found by its shortest path', () => {
  const r = explore(job);
  assert.equal(r.broken.has('NoDeadlock'), false);
  const path = pathTo(r, r.broken.get('CanFinish'));
  assert.deepEqual(path.map((s) => s.action), [null, 'start', 'fail', 'retry', 'fail', 'retry', 'fail']);
  assert.equal(r.counterexamples.get('CanFinish').total, 2);
});

test('🚨 a search cut short never says a goal rule holds, and never calls trapped a state whose way out it dropped', () => {
  // the only goal lies at 5; the search stops before it, so nothing seen so far is a trap
  const next = (s) => (s.n < 5 ? { n: s.n + 1 } : null);
  const goal = { alwaysReachable: { GetsToFive: (s) => s.n === 5 }, checkDeadlock: false };
  const byAction = { init: { n: 0 }, actions: { inc: next }, ...goal };
  const byStep = { init: { n: 0 }, actions: {}, steps: (s) => (next(s) ? [{ action: 'inc', state: next(s) }] : []), ...goal };
  for (const model of [byAction, byStep]) {
    assert.match(report(model, explore(model)), /- GetsToFive: holds$/m);
    const cut = explore(model, { maxStates: 3 });
    assert.equal(cut.broken.has('GetsToFive'), false);
    assert.match(report(model, cut), /- GetsToFive: not broken in the 3 state\(s\) explored — not proven/);
  }
});

test('a search cut short still reports a trap it explored to the end', () => {
  // from 0 one step falls into a pit, the other climbs past the limit
  const model = {
    init: { n: 0 },
    actions: { fall: (s) => (s.n === 0 ? { n: -1 } : null), climb: (s) => (s.n >= 0 ? { n: s.n + 1 } : null) },
    alwaysReachable: { GetsToNine: (s) => s.n === 9 },
    checkDeadlock: false,
  };
  const r = explore(model, { maxStates: 5 });
  assert.equal(r.limitReached, true);
  assert.deepEqual([...r.trapped.get('GetsToNine').ids].map((id) => r.nodes[id].state.n), [-1]);
  assert.match(report(model, r), /- GetsToNine: BREAKS in 1 step\(s\)/);
});

test('the report walks to the first trap, says how much can still be reached from it, and shows what the goal read', () => {
  assert.equal(report(job, explore(job)), [
    'Explored 20 state(s).',
    '- CanFinish: BREAKS in 6 step(s)',
    '  0. start → idle/fresh {job: idle}',
    '  1. start → running/fresh {job: running}',
    '  2. fail → retrying/fresh {job: retrying}',
    '  3. retry → running/fresh {job: running}',
    '  4. fail → retrying/fresh {job: retrying}',
    '  5. retry → running/fresh {job: running}',
    '  6. fail → retrying/fresh {job: retrying}',
    '  trapped: 2 state(s) can still be reached from here, and none meets the goal',
    '  also: retrying/old in 7 step(s)',
    '  2 breaking state(s) in all',
  ].join('\n'));
});

test('a goal every state can still get to holds, and a model that declares none reports as before', () => {
  const freed = { ...job, actions: { ...job.actions, giveUp: (s) => (s.job === 'retrying' ? { ...s, job: 'idle', tries: 0 } : null) } };
  assert.match(report(freed, explore(freed)), /- CanFinish: holds$/m);
  const { alwaysReachable, ...bare } = job;
  assert.equal(report(bare, explore(bare)), 'Explored 20 state(s).');
});

test('🚨 a goal no explored state meets is called out, since the goal itself may be mistyped', () => {
  const typo = { ...job, alwaysReachable: { CanFinish: (s) => s.job === 'finished' } };
  const line = /^ {2}goal: no state explored meets it — check the goal before the model$/m;
  assert.match(report(typo, explore(typo)), line);
  const cut = report(typo, explore(typo, { maxStates: 3 }));
  assert.match(cut, /- CanFinish: not broken in the 3 state\(s\) explored — not proven/);
  assert.match(cut, line);
  assert.doesNotMatch(report(job, explore(job)), line);
});

test('a trap with no step out gives the reason it is stuck, even when deadlocks are not checked', () => {
  const door = {
    init: { at: 'closed' },
    actions: { open: (s) => (s.at === 'closed' ? { at: 'open' } : null), jam: (s) => (s.at === 'closed' ? { at: 'jammed' } : null) },
    moves: (s) => (s.at === 'closed' ? [{ action: 'open', enabled: true }] : []),
    alwaysReachable: { CanOpen: (s) => s.at === 'open' },
    checkDeadlock: false,
  };
  const text = report(door, explore(door));
  assert.match(text, /- CanOpen: BREAKS in 1 step\(s\)\n(?: {2}\d\..*\n)+ {2}stuck: no transition is defined out of this state/);
  assert.doesNotMatch(text, /trapped:/);
});

test('🚨 a goal rule that could not be judged by its name is refused, not skipped', () => {
  const goal = (s) => s.job === 'done';
  for (const [alwaysReachable, why] of [
    [goal, /alwaysReachable must be an object/],
    [[goal], /alwaysReachable must be an object/],
    [{ CanFinish: true }, /alwaysReachable\.CanFinish must be a function/],
    [{ NoDeadlock: goal }, /NoDeadlock/],
    [{ Tries: goal }, /Tries.*invariants/],
  ]) {
    assert.throws(() => explore({ ...job, invariants: { Tries: (s) => s.tries < 3 }, alwaysReachable }), why);
  }
});

test('the chart marks trapped states, wholly or in part', () => {
  const byJob = { ...job, view: { state: (s) => s.job } };
  const marks = (model) => Object.fromEntries(chartOf(model, explore(model)).states.map((s) => [s.label, s.mark]));
  assert.deepEqual(marks(byJob), { idle: undefined, running: undefined, retrying: 'mayBreak', done: undefined });
  const byTries = { ...job, view: { state: (s) => `${s.job} ${s.tries}` } };
  assert.equal(marks(byTries)['retrying 2'], 'breaks');
  assert.equal(marks(byTries)['retrying 1'], undefined);
});

test('an expected verdict may name a goal rule; at the limit it is undecided', () => {
  assert.deepEqual(compareExpect(job, explore(job), { CanFinish: 'breaks' }).mismatches, []);
  assert.deepEqual(compareExpect(job, explore(job), { CanFinish: 'holds' }).mismatches, ['CanFinish should hold but breaks']);
  assert.match(compareExpect(job, explore(job, { maxStates: 3 }), { CanFinish: 'holds' }).mismatches[0], /without deciding/);
});

test('🚨 a replay says it did not judge a goal rule instead of leaving it out', () => {
  const text = replayReport(job, replay(job, [{ action: 'start' }]), 1);
  assert.match(text, /^- CanFinish: not judged — one trace cannot show whether a way to the goal remains$/m);
});
