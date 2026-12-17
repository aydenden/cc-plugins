import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { explore, replay, report } from '../lib/check.mjs';
import { fromMachine, loadXstate } from '../lib/machine.mjs';

const installed = fileURLToPath(new URL('../../node_modules', import.meta.url));
const needsInstall = fs.existsSync(`${installed}/xstate`) ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

// a counter whose guard lets it pass the limit its rule sets; `label` is context the rule never reads
const counter = ({ assign }) => ({
  machine: {
    initial: 'idle',
    context: { n: 0, label: 'unused' },
    states: {
      idle: { on: { START: 'counting' } },
      counting: { on: { INC: { guard: ({ context }) => context.n < 2, actions: assign({ n: ({ context }) => context.n + 1 }) } } },
    },
  },
  invariants: { AtMostOne: (s) => s.context.n <= 1 },
  checkDeadlock: false,
});

test('a statechart deadlock is told apart: no transition written, or every one blocked by its guard', needsInstall, async () => {
  const job = {
    machine: {
      initial: 'idle',
      context: { ready: false },
      states: {
        idle: { on: { START: 'waiting', JAM: 'jammed' } },
        waiting: { on: { DONE: { guard: ({ context }) => context.ready, target: 'done' } } },
        jammed: {},
        done: { type: 'final' },
      },
    },
  };
  const model = fromMachine(await loadXstate(installed), job);
  const r = explore(model);
  const kindAt = Object.fromEntries([...r.deadlockKinds].map(([id, kind]) => [r.nodes[id].state.value, kind]));
  assert.deepEqual(kindAt, { waiting: 'guarded', jammed: 'undefined' });
});

test('premises read the snapshot like rules do, so a statechart rule can be flagged vacuous', needsInstall, async () => {
  const spec = (h) => ({ ...counter(h), premises: { AtMostOne: (s) => s.matches('counting') && s.context.n > 5 } });
  const model = fromMachine(await loadXstate(installed), spec);
  const r = explore(model);
  assert.equal(r.vacuity.get('AtMostOne').premiseSeen, false);
});

test('a replayed event carries its own payload, and an event the state ignores diverges', needsInstall, async () => {
  const wallet = ({ assign }) => ({
    machine: {
      initial: 'open',
      context: { spent: 0 },
      states: {
        open: { on: { PAY: { actions: assign({ spent: ({ context, event }) => context.spent + event.amount }) }, CLOSE: 'closed' } },
        closed: { type: 'final' },
      },
    },
    events: { PAY: [{ amount: 1 }] },
    invariants: { Budget: (s) => s.context.spent <= 5 },
  });
  const model = fromMachine(await loadXstate(installed), wallet);
  const r = replay(model, [{ type: 'PAY', amount: 4 }, { type: 'PAY', amount: 4 }, { type: 'CLOSE' }, { type: 'PAY', amount: 1 }]);
  assert.deepEqual(r.steps.map((s) => s.state.context.spent), [0, 4, 8, 8]);
  assert.deepEqual(r.broken, [{ rule: 'Budget', at: 2 }]);
  assert.equal(r.diverged.at, 3);
});

test('a path line shows the leaf state and only the context keys the rule read', needsInstall, async () => {
  const model = fromMachine(await loadXstate(installed), counter);
  const text = report(model, explore(model));
  assert.match(text, /3\. INC → counting \{n: 2\}/);
  assert.doesNotMatch(text, /"context"|label/);
});
