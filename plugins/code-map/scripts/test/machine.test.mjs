import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { explore, report } from '../lib/check.mjs';
import { fromMachine, loadXstate } from '../lib/machine.mjs';

const installed = fileURLToPath(new URL('../../node_modules', import.meta.url));
const needsInstall = fs.existsSync(`${installed}/xstate`) ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

// parallel regions; B's eventless step and A's raised MSG settle inside the GO step
const regions = ({ assign, raise }) => ({
  machine: {
    id: 'm',
    type: 'parallel',
    context: { n: 0 },
    states: {
      A: {
        initial: 'a1',
        states: {
          a1: { on: { GO: 'a2' } },
          a2: { entry: raise({ type: 'MSG' }), after: { 1000: 'a3' } },
          a3: { on: { INC: { guard: ({ context }) => context.n < 2, actions: assign({ n: ({ context }) => context.n + 1 }) } } },
        },
      },
      B: {
        initial: 'b1',
        states: { b1: { on: { GO: 'b2' } }, b2: { always: 'b3' }, b3: { on: { MSG: 'b4' } }, b4: { type: 'final' } },
      },
    },
  },
  invariants: { CountedOnce: (s) => s.context.n <= 1 },
  checkDeadlock: false,
});

test('one event moves every parallel region and settles eventless steps and raised events', needsInstall, async () => {
  const model = fromMachine(await loadXstate(installed), regions);
  const result = explore(model);
  const after = result.nodes.filter((n) => n.depth === 1).map((n) => n.state.value);
  assert.deepEqual(after, [{ A: 'a2', B: 'b4' }]);
});

test('a final state is an end, a state with no way out is a deadlock, and named guards come from implementations', needsInstall, async () => {
  const door = {
    machine: {
      initial: 'closed',
      context: { locked: true },
      states: {
        closed: { on: { OPEN: { guard: 'unlocked', target: 'open' }, KICK: 'broken' } },
        open: { on: { LEAVE: 'gone' } },
        gone: { type: 'final' },
        broken: {},
      },
    },
    implementations: { guards: { unlocked: ({ context }) => !context.locked } },
  };
  const model = fromMachine(await loadXstate(installed), door);
  const result = explore(model);
  assert.deepEqual(result.nodes.map((n) => n.state.value).sort(), ['broken', 'closed']);
  assert.deepEqual(result.deadlocks.map((id) => result.nodes[id].state.value), ['broken']);

  const unlocked = fromMachine(await loadXstate(installed), { ...door, machine: { ...door.machine, context: { locked: false } } });
  const open = explore(unlocked);
  assert.deepEqual(open.deadlocks.map((id) => open.nodes[id].state.value), ['broken']);
  assert.ok(open.nodes.some((n) => n.state.value === 'gone'));
});

test('an event that carries data is tried with each payload the model lists', needsInstall, async () => {
  const wallet = ({ assign }) => ({
    machine: {
      initial: 'idle',
      context: { spent: 0 },
      states: {
        idle: {
          on: { PAY: { guard: ({ context, event }) => context.spent + event.amount <= 5, actions: assign({ spent: ({ context, event }) => context.spent + event.amount }) } },
        },
      },
    },
    events: { PAY: [{ amount: 2 }, { amount: 3 }] },
    checkDeadlock: false,
  });
  const result = explore(fromMachine(await loadXstate(installed), wallet));
  assert.deepEqual(result.nodes.map((n) => n.state.context.spent).sort(), [0, 2, 3, 4, 5]);
});

test('the view reads snapshots; a step it leaves undefined keeps the default label and null hides it', needsInstall, async () => {
  const spec = (h) => ({
    ...regions(h),
    view: {
      state: (s) => (s.matches({ A: 'a3' }) ? 'Counting' : 'Waiting'),
      step: (event) => ({ GO: 'you press go', INC: null })[event],
    },
  });
  const model = fromMachine(await loadXstate(installed), spec);
  const result = explore(model);
  const labels = result.edges.map((e) => model.view.step(e.action, result.nodes[e.from].state, result.nodes[e.to].state));
  assert.deepEqual([...new Set(labels)].sort((a, b) => String(a).localeCompare(String(b))), ['after 1000ms', null, 'you press go']);
  assert.deepEqual([...new Set(result.nodes.map((n) => model.view.state(n.state)))].sort(), ['Counting', 'Waiting']);
});

test('🚨 without xstate installed the check stops and says how to install it', () => {
  assert.throws(() => fromMachine(null, regions), /xstate is not installed.*npm ci --ignore-scripts/s);
});

test('a delay may end at any time, guards read the context, and a broken rule shows its shortest path', needsInstall, async () => {
  const model = fromMachine(await loadXstate(installed), regions);
  const text = report(model, explore(model));
  assert.match(text, /- CountedOnce: BREAKS in 4 step\(s\)/);
  const steps = text.split('\n').filter((l) => /^ {2}\d+\./.test(l)).map((l) => l.trim().split(' → ')[0]);
  assert.deepEqual(steps, ['0. start', '1. GO', '2. after 1000ms', '3. INC', '4. INC']);
});
