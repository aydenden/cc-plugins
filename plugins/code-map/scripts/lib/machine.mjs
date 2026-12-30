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

import { goalRules } from './check.mjs';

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
export function eventLabel(type) {
  const delay = /^xstate\.after\.([^.]+)\./.exec(type)?.[1];
  if (delay === undefined) return type;
  return /^\d+$/.test(delay) ? `after ${delay}ms` : `after ${delay}`;
}

/** A state value as the leaf states it is in: `a2`, `A.a2 / B.b4`. */
export function valueLabel(value, prefix = '') {
  if (typeof value === 'string') return prefix + value;
  return Object.entries(value).map(([k, v]) => valueLabel(v, `${prefix}${k}.`)).join(' / ');
}

/**
 * The snapshot as a rule sees it, reporting each of its own context keys the rule reads.
 * @param {object} snap
 * @param {(key: string, value: unknown) => void} seen
 */
export function watchContext(snap, seen) {
  const ctx = snap.context;
  if (!ctx || typeof ctx !== 'object') return snap;
  const context = new Proxy(ctx, { get: (t, k) => { if (typeof k === 'string' && Object.hasOwn(t, k)) seen(k, t[k]); return t[k]; } });
  return Object.create(snap, { context: { value: context } });
}

export const isTimer =(type) => type.startsWith('xstate.after.');

/** The xstate module, or the error that says how to get it. */
export function needXstate(xstate) {
  if (!xstate) {
    throw new Error('xstate is not installed — reinstall or update the code-map plugin, or run `npm ci --ignore-scripts` in its folder');
  }
  return xstate;
}

/**
 * One statechart as plain `{value, context}` states — the part a lone machine and a machine among
 * channels share.
 * @param {object} xstate
 * @param {{machine: object, implementations?: object, events?: Record<string, object[]>}} def
 * @param {string[]} [peers] names `sendTo` may target; each becomes a stand-in child so xstate hands
 *   the send back as an action instead of throwing for a missing actor
 */
export function machineOf(xstate, def, peers = []) {
  const { createMachine, initialTransition, transition } = xstate;
  const machine = createMachine(def.machine, def.implementations);
  const children = Object.fromEntries(peers.map((id) => [id, { id, sessionId: `peer:${id}`, send() {}, getSnapshot() {} }]));
  const withPeers = (snap) => (peers.length ? Object.assign(Object.create(Object.getPrototypeOf(snap)), snap, { children }) : snap);
  const snapshots = new WeakMap();
  const plain = (snap) => {
    const s = { value: snap.value, context: snap.context };
    snapshots.set(s, withPeers(snap));
    return s;
  };
  const snapshotOf = (s) => {
    if (!snapshots.has(s)) snapshots.set(s, withPeers(machine.resolveState(s)));
    return snapshots.get(s);
  };
  const payloads = def.events ?? {};
  const variants = (type) => (Object.hasOwn(payloads, type) ? payloads[type] : [{}]);
  const regions = machine.root.type === 'parallel' ? Object.keys(machine.root.states) : [];
  return {
    events: [...machine.root.events],
    /** Top-level parallel regions, in the order the config writes them; none for a machine that is not parallel. */
    regions,
    /** The top-level region whose states define `type` here, if the machine is parallel. */
    regionOf: (s, type) => {
      if (!regions.length) return null;
      const t = xstate.getNextTransitions(snapshotOf(s)).find((x) => x.eventType === type);
      return t?.source.path[0] ?? null;
    },
    init: () => plain(initialTransition(machine)[0]),
    snapshotOf,
    variants,
    /** The next state and the actions xstate left to run; `state` is null when the event changes nothing. */
    fire: (s, event) => {
      const snap = snapshotOf(s);
      if (snap.status === 'done') return { state: null, actions: [] };
      const [next, actions] = transition(machine, snap, event);
      // an event the state does not handle comes back as the same snapshot
      return { state: next === snap ? null : plain(next), actions };
    },
    // getNextTransitions lists what the state defines without running guards; can() runs them
    moves: (s) => {
      const snap = snapshotOf(s);
      const types = [...new Set(xstate.getNextTransitions(snap).map((t) => t.eventType))];
      return types.map((type) => ({ action: type, enabled: variants(type).some((p) => snap.can({ ...p, type })) }));
    },
  };
}

/**
 * Build the explorable model of a statechart.
 * @param {object|null} xstate from loadXstate
 * @param {object|((helpers: object) => object)} spec the model file's default export; a function
 *   receives xstate's action helpers (assign, raise, …) so the file need not import xstate
 * @returns {object} a model for check.mjs explore()
 */
export function fromMachine(xstate, spec) {
  needXstate(xstate);
  const def = typeof spec === 'function' ? spec(xstate) : spec;
  const one = machineOf(xstate, def);
  const { snapshotOf } = one;
  const actions = {};
  for (const type of one.events) {
    actions[type] = (s) => one.variants(type).map((p) => one.fire(s, { ...p, type }).state).filter(Boolean);
  }
  const onSnapshot = (fns) => Object.fromEntries(Object.entries(fns ?? {}).map(([rule, fn]) => [rule, (s) => fn(snapshotOf(s))]));
  const invariants = onSnapshot(def.invariants);
  const alwaysReachable = onSnapshot(goalRules(def));
  const premises = onSnapshot(def.premises);
  // a rule reads the snapshot, so the keys it read are found on the snapshot's context, not on the plain state
  const reads = (rule, s) => {
    const holds = def.invariants?.[rule] ?? def.alwaysReachable?.[rule];
    if (!holds) return {};
    const snap = snapshotOf(s);
    const read = {};
    holds(watchContext(snap, (k, v) => { read[k] = v; }));
    return read;
  };
  const view = def.view ?? {};
  const words = (event, from, to) => {
    const text = view.step?.(event, snapshotOf(from), snapshotOf(to));
    return text === undefined ? eventLabel(event) : text;
  };
  const lanes = one.regions.length ? one.regions : [def.machine.id ?? 'machine'];
  // a skeleton's SEND_<key> and RECEIVE_<key> are the two ends of one crossing, `__<region>` after a key aside
  const sequence = (event, from, to) => {
    const lane = one.regionOf(from, event) ?? lanes[0];
    const text = words(event, from, to) ?? eventLabel(event);
    const send = /^SEND_(.+?)(?:__.*)?$/.exec(event)?.[1];
    const receive = /^RECEIVE_(.+?)(?:__.*)?$/.exec(event)?.[1];
    if (receive) return { lane, text, receive: { key: receive, text } };
    return { lane, text, sends: send ? [{ key: send }] : [] };
  };
  return {
    init: one.init(),
    actions,
    // a replayed event keeps the payload it was recorded with, not the variants listed for exploring
    send: (s, event) => one.fire(s, event).state,
    moves: one.moves,
    timer: (action) => (isTimer(action) ? eventLabel(action) : null),
    invariants,
    alwaysReachable,
    premises,
    view: {
      title: view.title,
      state: (s) => (view.state ? view.state(snapshotOf(s)) : valueLabel(s.value)),
      reads,
      // null hides the arrow; undefined means the view has no words for this event
      step: words,
      lanes,
      laneState: (lane, s) => valueLabel(one.regions.length ? s.value[lane] : s.value),
      sequence,
    },
    terminal: (s) => snapshotOf(s).status === 'done',
    checkDeadlock: def.checkDeadlock,
    maxStates: def.maxStates,
  };
}
