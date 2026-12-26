/**
 * Channel adapter for the states lens: several statecharts that message each other with `sendTo`,
 * turned into one model check.mjs explores.
 *
 * A send only puts the message on the network; delivering it, and losing it when the network is
 * lossy, are steps of their own. So everything that can happen between a request going out and its
 * reply coming back is explored without the model writer splitting those steps by hand — the
 * Stateright `Network` design. xstate still decides what one event does to one machine.
 */

import { canonical, goalRules } from './check.mjs';
import { eventLabel, isTimer, machineOf, needXstate, valueLabel, watchContext } from './machine.mjs';

const NET = 'net';
const ORDERINGS = ['ordered', 'unordered'];

/**
 * @typedef {{from: string, to: string, event: {type: string}, id?: string, delayed?: true}} Message
 * A message in flight. `id` and `delayed` are kept for a delayed send only, the one `cancel` can take back.
 */

/**
 * Build the explorable model of machines that message each other.
 * @param {object|null} xstate from loadXstate
 * @param {object|((helpers: object) => object)} spec the model file's default export:
 *   `{machines: {name: {machine, implementations?, events?, outside?: string[]}}, ordering?, lossy?,
 *     invariants?, alwaysReachable?, premises?, view?, maxStates?, checkDeadlock?}`. A rule gets `{<name>: snapshot, net}`.
 * @returns {object} a model for check.mjs explore()
 */
export function fromChannels(xstate, spec) {
  needXstate(xstate);
  const def = typeof spec === 'function' ? spec(xstate) : spec;
  const names = Object.keys(def.machines ?? {});
  if (!names.length) throw new Error('machines must name at least one machine');
  if (names.includes(NET)) throw new Error(`"${NET}" is the network's name in a state; call the machine something else`);
  const ordering = def.ordering ?? 'unordered';
  if (!ORDERINGS.includes(ordering)) throw new Error(`ordering must be ${ORDERINGS.join(' or ')}, not ${JSON.stringify(ordering)}`);
  const machines = Object.fromEntries(names.map((n) => [n, machineOf(xstate, def.machines[n], names.filter((m) => m !== n))]));
  const outside = Object.fromEntries(names.map((n) => [n, new Set(def.machines[n].outside ?? [])]));

  const settle = (net) => normalize(net, ordering);

  /** Run one event on machine `name`; its sends join the network, its cancels leave it. */
  const fire = (s, name, event) => {
    const { state: next, actions } = machines[name].fire(s[name], event);
    let net = s[NET];
    for (const a of actions) {
      if (a.type === 'xstate.sendTo') {
        // xstate itself throws for a target that is not one of the stand-in peers
        const { targetId, event: msg, id, delay } = a.params;
        const m = { from: name, to: targetId, event: msg };
        net = [...net, delay === undefined ? m : { ...m, ...(id === undefined ? {} : { id }), delayed: true }];
      } else if (a.type === 'xstate.cancel') {
        net = net.filter((m) => !(m.delayed && m.from === name && m.id === a.params.sendId));
      }
    }
    if (!next && net === s[NET]) return null;
    return { ...s, [name]: next ?? s[name], [NET]: settle(net) };
  };

  const steps = (s) => {
    const out = [];
    for (const name of names) {
      for (const type of machines[name].events) {
        if (!outside[name].has(type) && !isTimer(type)) continue;
        for (const p of machines[name].variants(type)) {
          const next = fire(s, name, { ...p, type });
          if (next) out.push({ action: `${name}: ${type}`, state: next });
        }
      }
    }
    const net = s[NET];
    for (const i of deliverable(net, ordering)) {
      const rest = { ...s, [NET]: net.filter((_, j) => j !== i) };
      // a message the receiver does not handle is still taken off the network
      out.push({ action: messageName(net[i]), state: fire(rest, net[i].to, net[i].event) ?? rest });
    }
    if (def.lossy) {
      for (const [i, m] of net.entries()) out.push({ action: `lost ${messageName(m)}`, state: { ...s, [NET]: net.filter((_, j) => j !== i) } });
    }
    return out;
  };

  // an event that only arrives as a message cannot be taken from outside, so a state left needing one waits
  const moves = (s) => names.flatMap((name) => machines[name].moves(s[name]).map((m) => (
    outside[name].has(m.action) || isTimer(m.action)
      ? { ...m, action: `${name}: ${m.action}` }
      : { action: `${name}: ${m.action}`, enabled: false, waits: true })));

  const views = new WeakMap();
  /** What a rule sees: each machine's snapshot by name, and the messages in flight. */
  const seen = (s) => {
    if (!views.has(s)) views.set(s, { ...Object.fromEntries(names.map((n) => [n, machines[n].snapshotOf(s[n])])), [NET]: s[NET].map(({ from, to, event }) => ({ from, to, event })) });
    return views.get(s);
  };
  const onSeen = (fns) => Object.fromEntries(Object.entries(fns ?? {}).map(([rule, fn]) => [rule, (s) => fn(seen(s))]));
  const reads = (rule, s) => {
    const holds = def.invariants?.[rule] ?? def.alwaysReachable?.[rule];
    if (!holds) return {};
    const read = {};
    const all = seen(s);
    holds({ ...Object.fromEntries(names.map((n) => [n, watchContext(all[n], (k, v) => { read[`${n}.${k}`] = v; })])), [NET]: all[NET] });
    return read;
  };
  const view = def.view ?? {};
  const sequence = (action, from, to) => {
    const e = eventOf(names, action);
    const lost = action.startsWith('lost ');
    const taken = e ? null : from[NET].find((m) => messageName(m) === (lost ? action.slice(5) : action));
    const before = taken ? from[NET].filter((m) => m !== taken) : from[NET];
    const sends = without(to[NET], before).map((m) => ({ key: canonical(m), text: `${payloadText(m.event)} to ${m.to}` }));
    if (e) {
      const text = view.step?.(action, seen(from), seen(to));
      return { lane: e.machine, text: text ?? eventLabel(e.type), sends };
    }
    const text = payloadText(taken.event);
    if (lost) return { lane: taken.to, text, lost: { from: taken.from, to: taken.to, text } };
    return { lane: taken.to, text, receive: { key: canonical(taken), from: taken.from, text }, sends };
  };
  const init ={ ...Object.fromEntries(names.map((n) => [n, machines[n].init()])), [NET]: [] };
  return {
    init,
    actions: {},
    steps,
    moves,
    timer: (action) => {
      const e = eventOf(names, action);
      return e && isTimer(e.type) ? eventLabel(e.type) : null;
    },
    invariants: onSeen(def.invariants),
    alwaysReachable: onSeen(goalRules(def)),
    premises: onSeen(def.premises),
    view: {
      title: view.title,
      state: (s) => (view.state ? view.state(seen(s)) : defaultLabel(names, s)),
      reads,
      step: (action, from, to) => {
        const text = view.step?.(action, seen(from), seen(to));
        return text === undefined ? actionLabel(names, action) : text;
      },
      lanes: names,
      laneState: (lane, s) => valueLabel(s[lane].value),
      sequence,
    },
    terminal: (s) => names.every((n) => machines[n].snapshotOf(s[n]).status === 'done') && !s[NET].length,
    checkDeadlock: def.checkDeadlock,
    maxStates: def.maxStates,
  };
}

const payloadText = (event) => {
  const { type, ...rest } = event;
  return Object.keys(rest).length ? `${type} ${canonical(rest)}` : type;
};

const messageName = (m) => `${m.from}→${m.to} ${payloadText(m.event)}`;

/** The machine and event of a `<machine>: <event>` step; null for a delivery or a loss. */
function eventOf(names, action) {
  const at = action.indexOf(': ');
  if (at < 0 || !names.includes(action.slice(0, at))) return null;
  return { machine: action.slice(0, at), type: action.slice(at + 2) };
}

/** A timer step reads as the wait it stands for: `client: after 30000ms`. */
function actionLabel(names, action) {
  const e = eventOf(names, action);
  return e ? `${e.machine}: ${eventLabel(e.type)}` : action;
}

/** The messages of `after` left once each one in `before` is matched off — a multiset difference. */
function without(after, before) {
  const left = new Map();
  for (const m of before) left.set(canonical(m), (left.get(canonical(m)) ?? 0) + 1);
  return after.filter((m) => {
    const n = left.get(canonical(m)) ?? 0;
    if (n) left.set(canonical(m), n - 1);
    return !n;
  });
}

function defaultLabel(names, s) {
  const parts = names.map((n) => `${n}.${valueLabel(s[n].value)}`);
  return s[NET].length ? `${parts.join(' / ')} | in flight: ${s[NET].map(messageName).join(', ')}` : parts.join(' / ');
}

/**
 * One order for the same messages, so states that differ only in how the network list was built
 * compare equal. Ordered channels keep each sender→receiver pair in the order sent; delayed sends
 * and unordered channels have no order to keep.
 */
function normalize(net, ordering) {
  const byText = (a, b) => (canonical(a) < canonical(b) ? -1 : canonical(a) > canonical(b) ? 1 : 0);
  if (ordering === 'unordered') return [...net].sort(byText);
  const pair = (m) => `${m.from}\0${m.to}`;
  const queued = net.filter((m) => !m.delayed).sort((a, b) => (pair(a) < pair(b) ? -1 : pair(a) > pair(b) ? 1 : 0));
  return [...queued, ...net.filter((m) => m.delayed).sort(byText)];
}

/** Indexes of the messages that may arrive next: the head of each pair's queue when ordered, any otherwise. */
function deliverable(net, ordering) {
  const heads = new Set();
  return net.flatMap((m, i) => {
    if (ordering === 'unordered' || m.delayed) return [i];
    const pair = `${m.from}\0${m.to}`;
    if (heads.has(pair)) return [];
    heads.add(pair);
    return [i];
  });
}
