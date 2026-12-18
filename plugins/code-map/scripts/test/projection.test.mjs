import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { chartOf, explore, projectOnto } from '../lib/check.mjs';
import { fromChannels } from '../lib/channels.mjs';
import { fromMachine, loadXstate } from '../lib/machine.mjs';

const installed = fileURLToPath(new URL('../../node_modules', import.meta.url));
const needsInstall = fs.existsSync(`${installed}/xstate`) ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

const summary = (chart) => ({
  states: chart.states.map((s) => s.label).sort(),
  arrows: chart.arrows.map((a) => `${chart.states.find((s) => s.id === a.from).label} -${a.label}-> ${chart.states.find((s) => s.id === a.to).label}`).sort(),
});

const twoRegions = {
  machine: {
    type: 'parallel',
    states: {
      player: { initial: 'stopped', states: { stopped: { on: { PLAY: 'playing' } }, playing: { on: { STOP: 'stopped' } } } },
      volume: { initial: 'low', states: { low: { on: { UP: 'mid' } }, mid: { on: { UP: 'high' } }, high: {} } },
    },
  },
  checkDeadlock: false,
};

test('a parallel chart projected onto one region shows only that region\'s states and the steps that move it', needsInstall, async () => {
  const model = fromMachine(await loadXstate(installed), twoRegions);
  const result = explore(model);
  assert.equal(chartOf(model, result).states.length, 6);
  assert.deepEqual(summary(chartOf(projectOnto(model, 'volume'), result)), {
    states: ['high', 'low', 'mid'],
    arrows: ['low -UP-> mid', 'mid -UP-> high'],
  });
});

test('a channel chart projects onto one machine', needsInstall, async () => {
  const ping = ({ sendTo }) => ({
    machines: {
      client: { outside: ['GO'], machine: { initial: 'idle', states: { idle: { on: { GO: { target: 'waiting', actions: sendTo('server', { type: 'PING' }) } } }, waiting: { on: { PONG: 'done' } }, done: {} } } },
      server: { machine: { on: { PING: { actions: sendTo('client', { type: 'PONG' }) } } } },
    },
    checkDeadlock: false,
  });
  const model = fromChannels(await loadXstate(installed), ping);
  assert.deepEqual(summary(chartOf(projectOnto(model, 'client'), explore(model))), {
    states: ['done', 'idle', 'waiting'],
    arrows: ['idle -client: GO-> waiting', 'waiting -server→client PONG-> done'],
  });
});

test('🚨 projecting onto a name that is no region says which ones there are', needsInstall, async () => {
  const model = fromMachine(await loadXstate(installed), twoRegions);
  assert.throws(() => projectOnto(model, 'speaker'), /speaker.*player, volume/);
});
