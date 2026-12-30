import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { explore, pathTo, sequenceOf } from '../lib/check.mjs';
import { fromChannels } from '../lib/channels.mjs';
import { fromMachine, loadXstate } from '../lib/machine.mjs';
import { renderSequence } from '../lib/render.mjs';

const installed = fileURLToPath(new URL('../../node_modules', import.meta.url));
const needsInstall = fs.existsSync(`${installed}/xstate`) ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

const counterexample = (model, rule) => {
  const result = explore(model);
  return renderSequence(sequenceOf(model, pathTo(result, result.broken.get(rule))));
};

test('a channel counterexample draws a lane per machine, a note where a send is made and an arrow where it lands', needsInstall, async () => {
  const twoWrites = ({ assign, sendTo }) => ({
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
      server: { machine: { context: { v: 0 }, on: { SET: { actions: assign({ v: ({ event }) => event.v }) } } } },
    },
    checkDeadlock: false,
    invariants: { LastWriteWins: (s) => !(s.client.status === 'done' && s.net.length === 0) || s.server.context.v === 2 },
  });
  assert.equal(counterexample(fromChannels(await loadXstate(installed), twoWrites), 'LastWriteWins'), [
    'sequenceDiagram',
    '  participant L0 as client',
    '  participant L1 as server',
    '  Note over L0: 1. GO — sends SET {#quot;v#quot;:1} to server, SET {#quot;v#quot;:2} to server',
    '  L0->>L1: 2. SET {#quot;v#quot;:2}',
    '  L0->>L1: 3. SET {#quot;v#quot;:1}',
  ].join('\n'));
});

test('a lost message is a crossed arrow, and a reply sent on arrival is noted on the receiver', needsInstall, async () => {
  const ping = ({ assign, sendTo }) => ({
    machines: {
      client: {
        outside: ['GO'],
        machine: { initial: 'idle', states: { idle: { on: { GO: { target: 'waiting', actions: sendTo('server', { type: 'PING' }) } } }, waiting: { on: { PONG: 'done' } }, done: {} } },
      },
      server: { machine: { context: { got: 0 }, on: { PING: { actions: [assign({ got: 1 }), sendTo('client', { type: 'PONG' })] } } } },
    },
    lossy: true,
    checkDeadlock: false,
    view: { step: (action) => (action === 'client: GO' ? 'you press go' : undefined) },
    invariants: { NoLostReply: (s) => !(s.server.context.got === 1 && s.client.matches('waiting') && s.net.length === 0) },
  });
  assert.equal(counterexample(fromChannels(await loadXstate(installed), ping), 'NoLostReply'), [
    'sequenceDiagram',
    '  participant L0 as client',
    '  participant L1 as server',
    '  Note over L0: 1. you press go — sends PING to server',
    '  L0->>L1: 2. PING',
    '  Note over L1: 2. sends PONG to client',
    '  L1-xL0: 3. PONG lost',
  ].join('\n'));
});

test('a parallel statechart draws a lane per region and pairs each RECEIVE_ with the SEND_ before it', needsInstall, async () => {
  const flow = ({ assign }) => ({
    machine: {
      type: 'parallel',
      context: { sent: 0 },
      states: {
        web: { initial: 'idle', states: { idle: { on: { SEND_HTTP_USERS: { target: 'waiting', actions: assign({ sent: 1 }) } } }, waiting: { on: { CLICK: 'idle' } } } },
        api: { initial: 'idle', states: { idle: { on: { RECEIVE_HTTP_USERS: { guard: ({ context }) => context.sent === 1, target: 'done' } } }, done: {} } },
      },
    },
    checkDeadlock: false,
    invariants: { NeverServed: (s) => !s.matches({ api: 'done' }) },
  });
  assert.equal(counterexample(fromMachine(await loadXstate(installed), flow), 'NeverServed'), [
    'sequenceDiagram',
    '  participant L0 as web',
    '  participant L1 as api',
    '  Note over L0: 1. SEND_HTTP_USERS',
    '  L0->>L1: 2. RECEIVE_HTTP_USERS',
  ].join('\n'));
});

test('one send of a key is heard by each region that listens, whichever region its event is named for', needsInstall, async () => {
  const hears = (event) => ({ initial: 'idle', states: { idle: { on: { [event]: { guard: ({ context }) => context.sent === 1, target: 'done' } } }, done: {} } });
  const flow = ({ assign }) => ({
    machine: {
      type: 'parallel',
      context: { sent: 0 },
      states: {
        web: { initial: 'idle', states: { idle: { on: { SEND_STATE_TODOS: { target: 'sent', actions: assign({ sent: 1 }) } } }, sent: {} } },
        list: hears('RECEIVE_STATE_TODOS__LIST'),
        badge: hears('RECEIVE_STATE_TODOS__BADGE'),
      },
    },
    checkDeadlock: false,
    invariants: { NotBoth: (s) => !(s.matches({ list: 'done' }) && s.matches({ badge: 'done' })) },
  });
  assert.equal(counterexample(fromMachine(await loadXstate(installed), flow), 'NotBoth'), [
    'sequenceDiagram',
    '  participant L0 as web',
    '  participant L1 as list',
    '  participant L2 as badge',
    '  Note over L0: 1. SEND_STATE_TODOS',
    '  L0->>L1: 2. RECEIVE_STATE_TODOS__LIST',
    '  L0->>L2: 3. RECEIVE_STATE_TODOS__BADGE',
  ].join('\n'));
});

test('🚨 a RECEIVE_ with no SEND_ before it on the path is a note, not an arrow from nowhere', needsInstall, async () => {
  const orphan = {
    machine: { type: 'parallel', states: { api: { initial: 'idle', states: { idle: { on: { RECEIVE_HTTP_USERS: 'done' } }, done: {} } } } },
    checkDeadlock: false,
    invariants: { NeverServed: (s) => !s.matches({ api: 'done' }) },
  };
  assert.equal(counterexample(fromMachine(await loadXstate(installed), orphan), 'NeverServed'), [
    'sequenceDiagram',
    '  participant L0 as api',
    '  Note over L0: 1. RECEIVE_HTTP_USERS (no send on this path)',
  ].join('\n'));
});
