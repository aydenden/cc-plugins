// The contract check.mjs holds every adapter to: the same statechart, written for a lone machine or as
// the only machine among channels, must get the same verdicts, deadlock reasons and replays.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { explore, pathTo, replay, report } from '../lib/check.mjs';
import { fromChannels } from '../lib/channels.mjs';
import { fromMachine, loadXstate } from '../lib/machine.mjs';

const installed = fileURLToPath(new URL('../../node_modules', import.meta.url));
const needsInstall = fs.existsSync(`${installed}/xstate`) ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

const mapRules = (rules, see) => rules && Object.fromEntries(Object.entries(rules).map(([k, fn]) => [k, (s) => fn(see(s))]));

/** Each adapter, given a lone statechart whose rules read its snapshot. */
const ADAPTERS = {
  machine: (xstate, def) => fromMachine(xstate, def),
  channels: (xstate, { machine, implementations, events, invariants, alwaysReachable, premises, ...rest }) => fromChannels(xstate, {
    ...rest,
    machines: { m: { machine, implementations, events, outside: [...new Set(Object.values(machine.states ?? {}).flatMap((st) => Object.keys(st.on ?? {})))] } },
    invariants: mapRules(invariants, (s) => s.m),
    // a goal written in the wrong shape is handed over as it is, for the adapter to refuse
    alwaysReachable: typeof alwaysReachable === 'function' ? alwaysReachable : mapRules(alwaysReachable, (s) => s.m),
    premises: mapRules(premises, (s) => s.m),
  }),
};

const counter = ({ assign }) => ({
  machine: {
    initial: 'open',
    context: { n: 0 },
    states: {
      open: { on: { INC: { guard: ({ context }) => context.n < 3, actions: assign({ n: ({ context }) => context.n + 1 }) }, CLOSE: 'closed', JAM: 'jammed' } },
      closed: { type: 'final' },
      jammed: {},
    },
  },
  invariants: { AtMostTwo: (s) => s.context.n <= 2 },
  premises: { AtMostTwo: (s) => s.context.n > 0 },
});

const gated = {
  machine: { initial: 'a', context: { ok: false }, states: { a: { on: { GO: 'b' } }, b: { on: { NEXT: { guard: ({ context }) => context.ok, target: 'a' } } } } },
};

const idle = { machine: { initial: 'a', states: { a: { on: { GO: 'b' } }, b: { type: 'final' } } }, invariants: { Never: (s) => s.context?.n !== 1 }, premises: { Never: () => false } };

const late = {
  machine: { initial: 'waiting', states: { waiting: { after: { 30000: 'gaveUp' }, on: { REPLY: 'shown' } }, gaveUp: { type: 'final' }, shown: { type: 'final' } } },
  invariants: { NeverGivesUp: (s) => !s.matches('gaveUp') },
};

// gives up for good after one retry
const retrying = ({ assign }) => ({
  machine: {
    initial: 'running',
    context: { tries: 0 },
    states: {
      running: { on: { OK: 'done', FAIL: 'failed' } },
      failed: { on: { RETRY: { guard: ({ context }) => context.tries < 1, target: 'running', actions: assign({ tries: ({ context }) => context.tries + 1 }) } } },
      done: { type: 'final' },
    },
  },
  checkDeadlock: false,
  alwaysReachable: { CanFinish: (s) => s.context.tries >= 0 && s.matches('done') },
});

for (const [name, adapt] of Object.entries(ADAPTERS)) {
  test(`[${name}] a counterexample that needs a timer to fire says so, since real timing may rule that order out`, needsInstall, async () => {
    const xstate = await loadXstate(installed);
    const model = adapt(xstate, late);
    assert.match(report(model, explore(model)), /NeverGivesUp: BREAKS[^]*timer: this path needs after 30000ms to fire/);

    const plain = adapt(xstate, counter(xstate));
    assert.doesNotMatch(report(plain, explore(plain)), /timer:/);
  });

  test(`[${name}] a broken rule's shortest path, replayed by its step names, breaks the rule at the same step`, needsInstall, async () => {
    const xstate = await loadXstate(installed);
    const model = adapt(xstate, counter(xstate));
    const result = explore(model);
    const at = result.broken.get('AtMostTwo');
    const steps = pathTo(result, at);
    assert.equal(steps.length - 1, 3);
    const again = replay(model, steps.slice(1).map((st) => ({ action: st.action })));
    assert.deepEqual(again.broken, [{ rule: 'AtMostTwo', at: 3 }]);
    assert.equal(again.diverged, undefined);
  });

  test(`[${name}] a final state is an end; a state with nothing written out of it is stuck for that reason`, needsInstall, async () => {
    const xstate = await loadXstate(installed);
    const model = adapt(xstate, counter(xstate));
    const text = report(model, explore(model));
    assert.match(text, /NoDeadlock: BREAKS in 1 step\(s\)/);
    assert.match(text, /stuck: no transition is defined out of this state/);
  });

  test(`[${name}] a state whose every way out is guarded shut is stuck for that reason`, needsInstall, async () => {
    const xstate = await loadXstate(installed);
    const model = adapt(xstate, gated);
    assert.match(report(model, explore(model)), /stuck: every transition out of it is blocked by a guard/);
  });

  test(`[${name}] a rule whose premise never held is reported as holding vacuously`, needsInstall, async () => {
    const xstate = await loadXstate(installed);
    const model = adapt(xstate, idle);
    assert.match(report(model, explore(model)), /Never: holds — vacuously/);
  });

  test(`[${name}] a goal rule reads the snapshot, and its path shows the context it read`, needsInstall, async () => {
    const xstate = await loadXstate(installed);
    const model = adapt(xstate, retrying(xstate));
    assert.match(report(model, explore(model)), /CanFinish: BREAKS in 3 step\(s\)\n(?: {2}\d\..*\n)* {2}3\. .*FAIL → .*failed \{(?:m\.)?tries: 1\}\n {2}stuck: every transition out of it is blocked by a guard/);
  });

  test(`[${name}] 🚨 a goal given as a bare function is refused, not read as no rules`, needsInstall, async () => {
    const xstate = await loadXstate(installed);
    assert.throws(() => adapt(xstate, { ...retrying(xstate), alwaysReachable: (s) => s.matches('done') }), /alwaysReachable must be an object/);
  });
}
