import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { explore, pathTo, report } from '../lib/check.mjs';
import { fromChannels } from '../lib/channels.mjs';
import { loadXstate } from '../lib/machine.mjs';

const installed = fileURLToPath(new URL('../../node_modules', import.meta.url));
const needsInstall = fs.existsSync(`${installed}/xstate`) ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

// the client writes 1 then 2; the server keeps the last value it received
const twoWrites = (ordering) => ({ assign, sendTo }) => ({
  machines: {
    client: {
      outside: ['GO'],
      machine: {
        initial: 'idle',
        states: {
          idle: { on: { GO: { target: 'done', actions: [sendTo('server', { type: 'SET', v: 1 }), sendTo('server', { type: 'SET', v: 2 })] } } },
          done: { type: 'final' },
        },
      },
    },
    server: {
      machine: { context: { v: 0 }, on: { SET: { actions: assign({ v: ({ event }) => event.v }) } } },
    },
  },
  ordering,
  checkDeadlock: false,
  invariants: { LastWriteWins: (s) => !(s.client.status === 'done' && s.net.length === 0) || s.server.context.v === 2 },
});

// a request and its reply; the client has no timer, so a lost message leaves it waiting for good
const ping = (lossy) => ({ sendTo }) => ({
  machines: {
    client: {
      outside: ['GO'],
      machine: {
        initial: 'idle',
        states: {
          idle: { on: { GO: { target: 'waiting', actions: sendTo('server', { type: 'PING' }) } } },
          waiting: { on: { PONG: 'done' } },
          done: { type: 'final' },
        },
      },
    },
    server: {
      machine: { initial: 'up', states: { up: { on: { PING: { target: 'served', actions: sendTo('client', { type: 'PONG' }) } } }, served: { type: 'final' } } },
    },
  },
  lossy,
});

test('a lossy network may drop any message in flight, as a step of its own', needsInstall, async () => {
  const xstate = await loadXstate(installed);
  const reliable = explore(fromChannels(xstate, ping(false)));
  assert.equal(reliable.broken.size, 0);

  const model = fromChannels(xstate, ping(true));
  const lossy = explore(model);
  const at = lossy.broken.get('NoDeadlock');
  assert.deepEqual(pathTo(lossy, at).map((st) => st.action), [null, 'client: GO', 'lost client→server PING']);
  assert.match(report(model, lossy), /stuck: every way out waits for a message, and none is in flight/);
});

// a delayed write of 1, then an immediate write of 2; STOP may take the delayed one back
const delayed = (cancels) => ({ assign, sendTo, cancel }) => ({
  machines: {
    client: {
      outside: ['GO', 'STOP'],
      machine: {
        initial: 'idle',
        states: {
          idle: { on: { GO: { target: 'sending', actions: [sendTo('server', { type: 'SET', v: 1 }, { delay: 100, id: 'late' }), sendTo('server', { type: 'SET', v: 2 })] } } },
          sending: { on: { STOP: { target: 'done', actions: cancels ? cancel('late') : [] } } },
          done: { type: 'final' },
        },
      },
    },
    server: { machine: { context: { v: 0 }, on: { SET: { actions: assign({ v: ({ event }) => event.v }) } } } },
  },
  ordering: 'ordered',
  checkDeadlock: false,
  invariants: {
    LastWriteWins: (s) => !(s.client.status === 'done' && s.net.length === 0) || s.server.context.v === 2,
    NoWriteAfterStop: (s) => !(s.client.status === 'done' && s.net.some((m) => m.event.v === 1)),
  },
});

test('a delayed send may overtake on an ordered channel, and cancel takes it off the network', needsInstall, async () => {
  const xstate = await loadXstate(installed);
  const kept = explore(fromChannels(xstate, delayed(false)));
  assert.ok(kept.broken.has('LastWriteWins'));
  assert.ok(kept.broken.has('NoWriteAfterStop'));

  const cancelled = explore(fromChannels(xstate, delayed(true)));
  assert.ok(cancelled.broken.has('LastWriteWins'), 'a write already delivered cannot be taken back');
  assert.ok(!cancelled.broken.has('NoWriteAfterStop'));
});

test('only outside events and timers come from outside; the rest arrive as messages, even to a machine that ignores them', needsInstall, async () => {
  const timed = ({ sendTo }) => ({
    machines: {
      client: {
        outside: ['GO'],
        machine: {
          id: 'c',
          initial: 'idle',
          states: {
            idle: { on: { GO: { target: 'waiting', actions: sendTo('server', { type: 'PING' }) } } },
            waiting: { after: { 1000: 'gaveUp' }, on: { PONG: 'done' } },
            gaveUp: { type: 'final' },
            done: { type: 'final' },
          },
        },
      },
      server: { machine: { initial: 'up', states: { up: { on: { PING: { target: 'served', actions: sendTo('client', { type: 'PONG' }) } } }, served: { type: 'final' } } } },
    },
  });
  const model = fromChannels(await loadXstate(installed), timed);
  const result = explore(model);
  assert.deepEqual([...new Set(result.edges.map((e) => e.action))].sort(), ['client: GO', 'client: xstate.after.1000.c.waiting', 'client→server PING', 'server→client PONG']);
  // the reply reaching a client that gave up is taken off the network, so nothing is left stuck
  assert.deepEqual(result.deadlocks, []);
  assert.ok(result.nodes.some((n) => n.state.client.value === 'gaveUp' && n.state.server.value === 'served' && n.state.net.length === 0));
  assert.equal(model.view.step('client: xstate.after.1000.c.waiting'), 'client: after 1000ms');
});

test('🚨 a send to a name that is no machine of the model is an error, not a silent drop', needsInstall, async () => {
  const typo = ({ sendTo }) => ({
    machines: {
      client: { outside: ['GO'], machine: { on: { GO: { actions: sendTo('sever', { type: 'PING' }) } } } },
      server: { machine: {} },
    },
  });
  const model = fromChannels(await loadXstate(installed), typo);
  assert.throws(() => explore(model), /sever/);
});

test('per-pair ordering keeps two writes in the order sent; without it the first can land last', needsInstall, async () => {
  const xstate = await loadXstate(installed);
  const ordered = fromChannels(xstate, twoWrites('ordered'));
  assert.equal(explore(ordered).broken.size, 0);

  const unordered = fromChannels(xstate, twoWrites('unordered'));
  const result = explore(unordered);
  const at = result.broken.get('LastWriteWins');
  assert.ok(at !== undefined);
  assert.deepEqual(pathTo(result, at).map((st) => st.action), [null, 'client: GO', 'client→server SET {"v":2}', 'client→server SET {"v":1}']);
  assert.match(report(unordered, result), /LastWriteWins: BREAKS in 3 step\(s\)/);
});
