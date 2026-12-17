import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { explore, report } from '../lib/check.mjs';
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

test('a path line shows the leaf state and only the context keys the rule read', needsInstall, async () => {
  const model = fromMachine(await loadXstate(installed), counter);
  const text = report(model, explore(model));
  assert.match(text, /3\. INC → counting \{n: 2\}/);
  assert.doesNotMatch(text, /"context"|label/);
});
