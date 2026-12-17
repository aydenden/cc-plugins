/**
 * xstate adapter for the states lens: turns a statechart into the model check.mjs explores.
 *
 * xstate decides what one event does — nested and parallel states, eventless and raised steps,
 * guards, context; check.mjs decides which states exist, which rules break and the shortest way
 * there. A state is `{value, context}`, plain JSON, so check.mjs can compare states; rules and
 * the view see the xstate snapshot rebuilt from it. xstate arrives through Claude Code's automatic
 * install and may be absent, so it is imported here only, by path.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PLUGIN_NODE_MODULES = fileURLToPath(new URL('../../node_modules', import.meta.url));

/**
 * Load xstate from an install.
 * @param {string} [nodeModules] defaults to the plugin's own node_modules
 * @returns {Promise<object|null>} the module, or null when it is not installed
 */
export async function loadXstate(nodeModules = PLUGIN_NODE_MODULES) {
  const entry = path.join(nodeModules, 'xstate', 'dist', 'xstate.cjs.mjs');
  return fs.existsSync(entry) ? import(pathToFileURL(entry).href) : null;
}

/** `xstate.after.<delay>.<state id>` reads as the wait it stands for. */
function eventLabel(type) {
  const delay = /^xstate\.after\.([^.]+)\./.exec(type)?.[1];
  if (delay === undefined) return type;
  return /^\d+$/.test(delay) ? `after ${delay}ms` : `after ${delay}`;
}

/** A state value as the leaf states it is in: `a2`, `A.a2 / B.b4`. */
function stateLabel(value, prefix = '') {
  if (typeof value === 'string') return prefix + value;
  return Object.entries(value).map(([k, v]) => stateLabel(v, `${prefix}${k}.`)).join(' / ');
}

/**
 * Build the explorable model of a statechart.
 * @param {object|null} xstate from loadXstate
 * @param {object|((helpers: object) => object)} spec the model file's default export; a function
 *   receives xstate's action helpers (assign, raise, …) so the file need not import xstate
 * @returns {object} a model for check.mjs explore()
 */
export function fromMachine(xstate, spec) {
  if (!xstate) {
    throw new Error('xstate is not installed — reinstall or update the code-map plugin, or run `npm ci --ignore-scripts` in its folder');
  }
  const { createMachine, initialTransition, transition } = xstate;
  const def = typeof spec === 'function' ? spec(xstate) : spec;
  const machine = createMachine(def.machine, def.implementations);
  const snapshots = new WeakMap();
  const plain = (snap) => {
    const s = { value: snap.value, context: snap.context };
    snapshots.set(s, snap);
    return s;
  };
  const snapshotOf = (s) => {
    if (!snapshots.has(s)) snapshots.set(s, machine.resolveState(s));
    return snapshots.get(s);
  };
  const payloads = def.events ?? {};
  const actions = {};
  for (const type of machine.root.events) {
    const variants = Object.hasOwn(payloads, type) ? payloads[type] : [{}];
    actions[type] = (s) => {
      const snap = snapshotOf(s);
      if (snap.status === 'done') return null;
      // an event the state does not handle comes back as the same snapshot
      return variants.map((p) => transition(machine, snap, { ...p, type })[0]).filter((next) => next !== snap).map(plain);
    };
  }
  const onSnapshot = (fns) => Object.fromEntries(Object.entries(fns ?? {}).map(([rule, fn]) => [rule, (s) => fn(snapshotOf(s))]));
  const invariants = onSnapshot(def.invariants);
  const premises = onSnapshot(def.premises);
  // a rule reads the snapshot, so the keys it read are found on the snapshot's context, not on the plain state
  const reads = (rule, s) => {
    const holds = def.invariants?.[rule];
    const snap = snapshotOf(s);
    if (!holds || !snap.context || typeof snap.context !== 'object') return {};
    const keys = new Set();
    const context = new Proxy(snap.context, { get: (t, k) => { if (typeof k === 'string' && Object.hasOwn(t, k)) keys.add(k); return t[k]; } });
    holds(Object.create(snap, { context: { value: context } }));
    return Object.fromEntries([...keys].map((k) => [k, snap.context[k]]));
  };
  // a replayed event keeps the payload it was recorded with, not the variants listed for exploring
  const send = (s, event) => {
    const snap = snapshotOf(s);
    if (snap.status === 'done') return null;
    const next = transition(machine, snap, event)[0];
    return next === snap ? null : plain(next);
  };
  // getNextTransitions lists what the state defines without running guards; can() runs them
  const moves = (s) => {
    const snap = snapshotOf(s);
    const types = [...new Set(xstate.getNextTransitions(snap).map((t) => t.eventType))];
    return types.map((type) => {
      const variants = Object.hasOwn(payloads, type) ? payloads[type] : [{}];
      return { action: type, enabled: variants.some((p) => snap.can({ ...p, type })) };
    });
  };
  const view = def.view ?? {};
  return {
    init: plain(initialTransition(machine)[0]),
    actions,
    send,
    moves,
    invariants,
    premises,
    view: {
      title: view.title,
      state: (s) => (view.state ? view.state(snapshotOf(s)) : stateLabel(s.value)),
      reads,
      // null hides the arrow; undefined means the view has no words for this event
      step: (event, from, to) => {
        const text = view.step?.(event, snapshotOf(from), snapshotOf(to));
        return text === undefined ? eventLabel(event) : text;
      },
    },
    terminal: (s) => snapshotOf(s).status === 'done',
    checkDeadlock: def.checkDeadlock,
    maxStates: def.maxStates,
  };
}
