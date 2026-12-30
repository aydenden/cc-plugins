/**
 * Explicit-state model checker. Pure: takes a model object, returns the explored graph, the shortest
 * path to every broken rule, and a chart projected through the model's view.
 *
 * Breadth-first search makes the first state found that breaks a rule the one with the fewest steps,
 * so each rule's path is a shortest counterexample — the same guarantee TLC and FizzBee's BFS give.
 * The search goes past a broken state, so one run reports every rule.
 *
 * Model shape — machine.mjs builds it from one statechart, channels.mjs from several that message
 * each other (references/states-model.md):
 *   { init: State|State[],
 *     actions: {name: (s) => State|State[]|null}   steps whose names are known up front,
 *     steps?: (s) => Array<{action, state}>          steps named from the state (a message in flight),
 *     invariants?: {name: (s) => boolean}, premises?: {rule: (s) => boolean},
 *     alwaysReachable?: {name: (s) => boolean}         a goal some path must still lead to, from every state,
 *     moves?: (s) => Array<{action, enabled, waits?}>  every way out the state defines, to tell why it is stuck,
 *     send?: (s, event) => State|null                  a recorded event with its own payload, for replay,
 *     timer?: (action) => string|null                  the wait a step stands for, when it is a timer firing,
 *     terminal?: (s) => boolean, view?: {title?, state?(s), step?(action, from, to), reads?(rule, s)},
 *     maxStates?, checkDeadlock? }
 */

export const DEFAULT_MAX_STATES = 50_000;
export const CHART_BUDGET = 500;

/** Canonical JSON: object keys sorted, so equal states hash equal whatever order they were built in. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export const DEFAULT_PER_RULE = 3;

const asList = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);

/** The words the view gives a state; without a view, its canonical JSON. */
export function stateLabel(model, s) {
  const v = model.view?.state ? model.view.state(s) : canonical(s);
  return Array.isArray(v) ? v.join(' / ') : typeof v === 'object' && v ? Object.entries(v).map(([k, x]) => `${k}: ${x}`).join(', ') : String(v);
}

/**
 * The goal rules a model declares. A shape that would be skipped, or a name whose verdict another
 * rule already holds, is refused: either would read as a pass.
 * @param {{alwaysReachable?: Record<string, (s: object) => boolean>, invariants?: object}} def
 * @returns {Record<string, (s: object) => boolean>}
 */
export function goalRules(def) {
  const goals = def.alwaysReachable ?? {};
  if (typeof goals !== 'object' || Array.isArray(goals)) throw new RangeError('alwaysReachable must be an object of named goals: { CanFinish: (s) => … }');
  for (const [rule, goal] of Object.entries(goals)) {
    if (typeof goal !== 'function') throw new RangeError(`alwaysReachable.${rule} must be a function of the state`);
    if (rule === 'NoDeadlock') throw new RangeError('NoDeadlock is the deadlock check\'s name; call the alwaysReachable goal something else');
    if (Object.hasOwn(def.invariants ?? {}, rule)) throw new RangeError(`${rule} is in both alwaysReachable and invariants; each rule needs its own name`);
  }
  return goals;
}

/**
 * Explore every reachable state.
 *
 * Every state that breaks a rule is counted; the first one found under each state label is kept as
 * a counterexample, up to `perRule` per rule. BFS order makes each kept one the shortest for its label.
 * @param {object} model
 * @param {{maxStates?: number, perRule?: number}} [opts]
 * @returns {{nodes: Array<{state: object, depth: number}>, edges: Array<{from: number, to: number, action: string}>,
 *           starts: number[], parent: Array<{from: number, action: string}|null>, broken: Map<string, number>,
 *           counterexamples: Map<string, {examples: Array<{id: number, label: string}>, total: number}>,
 *           trapped: Map<string, {ids: Set<number>, goalSeen: boolean}>, deadlocks: number[], limitReached: boolean}}
 *   `trapped` holds, for each goal rule, the states no path leads from to the goal
 */
export function explore(model, { maxStates = model.maxStates ?? DEFAULT_MAX_STATES, perRule = DEFAULT_PER_RULE } = {}) {
  if (!model || typeof model.actions !== 'object') throw new Error('model.actions must be an object of functions');
  const invariants = Object.entries(model.invariants ?? {});
  const goalsByRule = Object.entries(goalRules(model));
  const premises = Object.entries(model.premises ?? {});
  const vacuity = new Map(premises.map(([rule]) => [rule, { premiseSeen: false }]));
  const index = new Map();
  const nodes = [];
  const parent = [];
  const edges = [];
  const broken = new Map();
  const counterexamples = new Map();
  const deadlocks = [];
  const cut = [];
  const queue = [];
  let head = 0;
  let limitReached = false;

  const record = (rule, id) => {
    if (!broken.has(rule)) broken.set(rule, id);
    const ce = counterexamples.get(rule) ?? counterexamples.set(rule, { examples: [], total: 0, seen: new Set() }).get(rule);
    ce.total += 1;
    if (ce.examples.length >= perRule) return;
    // labels are computed only for breaking states, so a large clean space pays nothing for them
    const label = stateLabel(model, nodes[id].state);
    if (ce.seen.has(label)) return;
    ce.seen.add(label);
    ce.examples.push({ id, label });
  };

  const visit = (state, from, action) => {
    const key = canonical(state);
    let id = index.get(key);
    if (id === undefined) {
      if (nodes.length >= maxStates) { limitReached = true; return null; }
      id = nodes.length;
      index.set(key, id);
      nodes.push({ state, depth: from == null ? 0 : nodes[from].depth + 1 });
      parent.push(from == null ? null : { from, action });
      for (const [rule, holds] of invariants) if (!holds(state)) record(rule, id);
      for (const [rule, premise] of premises) {
        const v = vacuity.get(rule);
        if (!v.premiseSeen && premise(state)) v.premiseSeen = true;
      }
      queue.push(id);
    }
    return id;
  };

  const starts = asList(model.init).map((s) => visit(s, null, null)).filter((id) => id != null);
  if (!starts.length) throw new Error('model.init gave no state');
  while (head < queue.length) {
    const from = queue[head++];
    const s = nodes[from].state;
    let moved = false;
    for (const [action, step] of Object.entries(model.actions)) {
      for (const next of asList(step(s))) {
        moved = true;
        const to = visit(next, from, action);
        if (to == null) cut.push(from); else edges.push({ from, to, action });
      }
    }
    for (const { action, state: next } of model.steps?.(s) ?? []) {
      moved = true;
      const to = visit(next, from, action);
      if (to == null) cut.push(from); else edges.push({ from, to, action });
    }
    if (!moved && !model.terminal?.(s)) deadlocks.push(from);
  }
  // BFS takes states in depth order, so deadlocks are already shallowest first
  if (model.checkDeadlock !== false && !Object.hasOwn(model.invariants ?? {}, 'NoDeadlock')) for (const id of deadlocks) record('NoDeadlock', id);
  const trapped = new Map();
  // a step dropped at the limit may have led to the goal, so states that can get to one are left undecided
  const undecided = walk(cut, edges, 'to', 'from');
  for (const [rule, goal] of goalsByRule) {
    const goals = nodes.flatMap((n, id) => (goal(n.state) ? [id] : []));
    const canReach = walk(goals, edges, 'to', 'from');
    const ids = new Set(nodes.flatMap((_, id) => (canReach.has(id) || undecided.has(id) ? [] : [id])));
    trapped.set(rule, { ids, goalSeen: goals.length > 0 });
    for (const id of ids) record(rule, id);
  }
  for (const ce of counterexamples.values()) delete ce.seen;
  const deadlockKinds = new Map(deadlocks.map((id) => [id, deadlockKind(model, nodes[id].state)]));
  return { nodes, edges, starts, parent, broken, counterexamples, deadlocks, deadlockKinds, vacuity, trapped, limitReached };
}

/** Every node id met from `seeds` along the edges, forwards ('from', 'to') or backwards ('to', 'from'). */
function walk(seeds, edges, near, far) {
  const next = new Map();
  for (const e of edges) (next.get(e[near]) ?? next.set(e[near], []).get(e[near])).push(e[far]);
  const seen = new Set(seeds);
  // a Set visits what is added while it is being iterated
  for (const id of seen) for (const to of next.get(id) ?? []) seen.add(to);
  return seen;
}

/**
 * Why a state has no step out. `moves(s)` lists the transitions the state defines, guard or not:
 * none is a transition the model never wrote, all disabled is guards that block every way out, and a
 * move marked `waits` needs a message only another part of the model can send.
 * Anything else — no `moves`, or an enabled move that led nowhere — is not guessed at.
 * @returns {'undefined'|'guarded'|'waiting'|'waitingOrGuarded'|'unclassified'}
 */
function deadlockKind(model, s) {
  if (typeof model.moves !== 'function') return 'unclassified';
  const moves = model.moves(s) ?? [];
  if (!moves.length) return 'undefined';
  if (moves.some((m) => m.enabled)) return 'unclassified';
  const waiting = moves.filter((m) => m.waits).length;
  return waiting === 0 ? 'guarded' : waiting === moves.length ? 'waiting' : 'waitingOrGuarded';
}

const STUCK = {
  undefined: 'no transition is defined out of this state',
  guarded: 'every transition out of it is blocked by a guard',
  waiting: 'every way out waits for a message, and none is in flight',
  waitingOrGuarded: 'every way out waits for a message none in flight will bring, or is blocked by a guard',
  unclassified: 'the model gives no moves(), so a missing transition cannot be told from a blocked guard',
};

const stuckText = (model, kind) =>
  (kind === 'unclassified' && typeof model.moves === 'function' ? 'moves() calls a transition enabled here, yet no step left this state' : STUCK[kind]);

/**
 * The shortest path from a start state to `id`, as steps.
 * @returns {Array<{action: string|null, state: object}>}
 */
export function pathTo(result, id) {
  const steps = [];
  for (let cur = id; cur != null; cur = result.parent[cur]?.from ?? null) {
    steps.push({ action: result.parent[cur]?.action ?? null, state: result.nodes[cur].state });
    if (!result.parent[cur]) break;
  }
  return steps.reverse();
}

/**
 * Walk one recorded trace through the model — a counterexample re-run, or a sequence seen in the
 * real system — and say where each rule first broke. It never throws: a step the model cannot take
 * ends the replay with `diverged`, since a trace that leaves the model is itself the finding.
 * @param {object} model
 * @param {Array<{action: string, pick?: number}|{type: string}>} trace an event `{type, …payload}` goes
 *   through `model.send` when the model has one, else `type` names the action
 * @returns {{steps: Array<{action: string|null, state: object}>, broken: Array<{rule: string, at: number}>,
 *           diverged?: {at: number, reason: string}}}
 */
export function replay(model, trace) {
  const invariants = Object.entries(model.invariants ?? {});
  const broken = [];
  const steps = [];
  const check = (state, at) => {
    for (const [rule, holds] of invariants) if (!broken.some((b) => b.rule === rule) && !holds(state)) broken.push({ rule, at });
  };
  const first = asList(model.init)[0];
  steps.push({ action: null, state: first });
  check(first, 0);
  for (const [i, step] of trace.entries()) {
    const s = steps.at(-1).state;
    const name = step.action ?? step.type;
    let nexts;
    try {
      if (step.action === undefined && typeof model.send === 'function') nexts = asList(model.send(s, step));
      else if (typeof model.actions[name] === 'function') nexts = asList(model.actions[name](s));
      else if (typeof model.steps === 'function') nexts = model.steps(s).filter((x) => x.action === name).map((x) => x.state);
      else return { steps, broken, diverged: { at: i, reason: `no action "${name}" in the model` } };
    } catch (err) {
      return { steps, broken, diverged: { at: i, reason: `${name} threw: ${err.message}` } };
    }
    if (!nexts.length) return { steps, broken, diverged: { at: i, reason: `${name} gives no next state here` } };
    const pick = step.pick ?? 0;
    if (pick >= nexts.length) return { steps, broken, diverged: { at: i, reason: `${name}: pick ${pick} but only ${nexts.length} next state(s)` } };
    steps.push({ action: name, state: nexts[pick] });
    check(nexts[pick], steps.length - 1);
  }
  return { steps, broken };
}

/**
 * A path as a message sequence: one lane per part of the model, a note for what a part does on its
 * own, an arrow where a message lands, a crossed arrow where one is lost. A layer-crossing bug reads
 * as "who sent what and what came late" better than as a walk through states.
 *
 * The adapter says what each step was through `view.sequence(action, from, to)`:
 * `{lane, text, sends?: [{key, text?}], receive?: {key, from?, text}, lost?: {from, to, text}}`.
 * A receive that names no sender lands from the lane of the earliest send with its key that its own lane has not heard.
 * @param {object} model
 * @param {Array<{action: string|null, state: object}>} steps from pathTo or replay
 * @returns {{title?: string, lanes: string[], rows: Array<{kind: 'note', lane: string, text: string}
 *           |{kind: 'arrow', from: string, to: string, text: string, lost?: true}>}|null} null when the
 *   model has no lanes to draw
 */
export function sequenceOf(model, steps) {
  const view = model.view ?? {};
  if (typeof view.sequence !== 'function' || !view.lanes?.length) return null;
  const sent = new Map();
  const heard = new Map();
  const nextFor = (key, lane) => {
    const id = `${key}\0${lane}`;
    const n = heard.get(id) ?? 0;
    const from = sent.get(key)?.[n];
    if (from) heard.set(id, n + 1);
    return from;
  };
  const rows = [];
  steps.forEach((st, i) => {
    if (i === 0) return;
    const r = view.sequence(st.action, steps[i - 1].state, st.state);
    let row;
    if (r.lost) row = { kind: 'arrow', from: r.lost.from, to: r.lost.to, text: `${i}. ${r.lost.text} lost`, lost: true };
    else if (r.receive) {
      const from = r.receive.from ?? nextFor(r.receive.key, r.lane);
      row = from ? { kind: 'arrow', from, to: r.lane, text: `${i}. ${r.receive.text}` } : { kind: 'note', lane: r.lane, text: `${i}. ${r.receive.text} (no send on this path)` };
    } else row = { kind: 'note', lane: r.lane, text: `${i}. ${r.text}` };
    rows.push(row);
    const sends = r.sends ?? [];
    for (const s of sends) (sent.get(s.key) ?? sent.set(s.key, []).get(s.key)).push(r.lane);
    const said = sends.filter((s) => s.text).map((s) => s.text);
    if (!said.length) return;
    if (row.kind === 'note' && row.lane === r.lane) row.text += ` — sends ${said.join(', ')}`;
    else rows.push({ kind: 'note', lane: r.lane, text: `${i}. sends ${said.join(', ')}` });
  });
  return { title: view.title, lanes: view.lanes, rows };
}

/**
 * The model seen through one lane only — a parallel region, or one machine among channels — so its
 * chart has that part's states and the steps that move it. Exploring is unchanged; the same result
 * can be charted whole and projected.
 * @param {object} model with `view.lanes` and `view.laneState(lane, s)`
 * @param {string} lane
 * @returns {object} the model with its state labels narrowed to the lane
 */
export function projectOnto(model, lane) {
  const lanes = model.view?.lanes ?? [];
  if (!lanes.includes(lane) || typeof model.view.laneState !== 'function') {
    throw new Error(`"${lane}" is not a region of this model${lanes.length ? ` — it has ${lanes.join(', ')}` : ''}`);
  }
  return { ...model, view: { ...model.view, title: model.view.title ? `${model.view.title} — ${lane}` : lane, state: (s) => model.view.laneState(lane, s) } };
}

/**
 * Project the explored graph through the view into chart states and arrows.
 * Above CHART_BUDGET model states only the paths to broken rules are drawn.
 * @param {object} model
 * @param {ReturnType<typeof explore>} result
 */
export function chartOf(model, result) {
  const view = model.view ?? {};
  const onlyBugPaths = result.nodes.length > CHART_BUDGET;
  const keep = new Set();
  const bugPathIds = new Set();
  for (const id of result.broken.values()) {
    for (let cur = id; cur != null; cur = result.parent[cur]?.from ?? null) {
      bugPathIds.add(cur);
      if (!result.parent[cur]) break;
    }
  }
  if (onlyBugPaths) for (const id of bugPathIds) keep.add(id);
  else result.nodes.forEach((_, id) => keep.add(id));

  const labelOf = new Map();
  for (const id of keep) labelOf.set(id, stateLabel(model, result.nodes[id].state));
  const chartIds = new Map();
  const behind = new Map();
  for (const [id, l] of labelOf) {
    if (!chartIds.has(l)) chartIds.set(l, `s${chartIds.size}`);
    (behind.get(l) ?? behind.set(l, []).get(l)).push(id);
  }
  const brokenAt = new Map();
  const deadlocked = new Set(result.deadlocks);
  for (const [rule, id] of result.broken) {
    // a rule breaks at every model state that fails it, not only the first one found
    const holds = model.invariants?.[rule];
    for (const mid of keep) {
      const fails = rule === 'NoDeadlock' ? deadlocked.has(mid) : result.trapped.has(rule) ? result.trapped.get(rule).ids.has(mid) : holds && !holds(result.nodes[mid].state);
      if (fails || mid === id) (brokenAt.get(mid) ?? brokenAt.set(mid, new Set()).get(mid)).add(rule);
    }
  }
  const states = [...behind].map(([l, ids]) => {
    const failing = ids.filter((i) => brokenAt.has(i)).length;
    const mark = failing === 0 ? undefined : failing === ids.length ? 'breaks' : 'mayBreak';
    const rules = [...new Set(ids.flatMap((i) => [...(brokenAt.get(i) ?? [])]))];
    return { id: chartIds.get(l), label: l, mark, rules, bugPath: ids.some((i) => bugPathIds.has(i)), modelStates: ids.length };
  });
  const arrows = new Map();
  for (const e of result.edges) {
    if (!keep.has(e.from) || !keep.has(e.to)) continue;
    if (onlyBugPaths && result.parent[e.to]?.from !== e.from) continue;
    const from = chartIds.get(labelOf.get(e.from));
    const to = chartIds.get(labelOf.get(e.to));
    if (from === to) continue;
    const text = view.step ? view.step(e.action, result.nodes[e.from].state, result.nodes[e.to].state) : e.action;
    if (text === null) continue;
    const k = `${from}\0${to}\0${text}`;
    if (!arrows.has(k)) arrows.set(k, { from, to, label: text });
  }
  const starts = [...new Set(result.starts.filter((id) => keep.has(id)).map((id) => chartIds.get(labelOf.get(id))))];
  return { title: view.title, states, starts, arrows: [...arrows.values()], onlyBugPaths };
}

/**
 * A plain-language report: state count, every rule with its verdict, and each broken rule's path.
 * @param {object} model
 * @param {ReturnType<typeof explore>} result
 * @returns {string}
 */
export function report(model, result) {
  const lines = [`Explored ${result.nodes.length} state(s)${result.limitReached ? ` — stopped at the limit; rules below hold only for the states explored` : ''}.`];
  const rules = [...Object.keys(model.invariants ?? {}), ...Object.keys(model.alwaysReachable ?? {}), ...(result.broken.has('NoDeadlock') ? ['NoDeadlock'] : [])];
  for (const rule of rules) {
    const id = result.broken.get(rule);
    const trap = result.trapped.get(rule);
    const noGoal = trap && !trap.goalSeen ? ['  goal: no state explored meets it — check the goal before the model'] : [];
    if (id === undefined) {
      const verdict = result.limitReached ? `not broken in the ${result.nodes.length} state(s) explored — not proven` : 'holds';
      const vacuous = result.vacuity?.get(rule)?.premiseSeen === false ? ' — vacuously: its premise never held in any state explored' : '';
      lines.push(`- ${rule}: ${verdict}${vacuous}`, ...noGoal);
      continue;
    }
    const ce = result.counterexamples?.get(rule);
    lines.push(`- ${rule}: BREAKS in ${result.nodes[id].depth} step(s)`);
    const steps = pathTo(result, id);
    steps.forEach((st, i) => {
      lines.push(`  ${i}. ${stepText(model, st.action, steps[i - 1]?.state, st.state)} → ${stateLabel(model, st.state)}${shownReads(model, [rule], st.state)}`);
    });
    // a timer may fire at any point of the search; the system's real timing may never allow that order
    const timers = [...new Set(steps.map((st) => (st.action == null ? null : model.timer?.(st.action))).filter(Boolean))];
    if (timers.length) lines.push(`  timer: this path needs ${timers.join(', ')} to fire — if real timing rules that order out, write the timing as a guard`);
    const stuck = (sid) => ((rule === 'NoDeadlock' || trap) && result.deadlockKinds?.has(sid) ? stuckText(model, result.deadlockKinds.get(sid)) : null);
    if (stuck(id)) lines.push(`  stuck: ${stuck(id)}`);
    else if (trap) lines.push(`  trapped: ${walk([id], result.edges, 'from', 'to').size} state(s) can still be reached from here, and none meets the goal`);
    lines.push(...noGoal);
    for (const e of ce?.examples ?? []) {
      if (e.id !== id) lines.push(`  also: ${e.label} in ${result.nodes[e.id].depth} step(s)${stuck(e.id) ? ` — ${stuck(e.id)}` : ''}`);
    }
    if (ce && ce.total > 1) lines.push(`  ${ce.total} breaking state(s) in all`);
  }
  return lines.join('\n');
}

/**
 * Compare each rule's verdict with what the model's author wrote down, so a model can stand as a
 * regression test. A rule unbroken at the state limit is `unproven`, which never matches `holds`.
 * @param {object} model
 * @param {ReturnType<typeof explore>} result
 * @param {Record<string, 'holds'|'breaks'>} expected
 * @returns {{total: number, mismatches: string[]}} one sentence per verdict that differs
 */
export function compareExpect(model, result, expected) {
  const rules = new Set([...Object.keys(model.invariants ?? {}), ...Object.keys(model.alwaysReachable ?? {}), ...(model.checkDeadlock === false ? [] : ['NoDeadlock'])]);
  const mismatches = [];
  for (const [rule, want] of Object.entries(expected)) {
    if (!rules.has(rule)) { mismatches.push(`${rule} is not a rule of this model`); continue; }
    const got = result.broken.has(rule) ? 'breaks' : result.limitReached ? 'unproven' : 'holds';
    if (got === want) continue;
    mismatches.push(got === 'unproven'
      ? `${rule} should ${want === 'holds' ? 'hold' : 'break'} but the search stopped at the limit without deciding`
      : `${rule} should ${want === 'holds' ? 'hold' : 'break'} but ${got}`);
  }
  return { total: Object.keys(expected).length, mismatches };
}

/**
 * What the rule read of a state, as ` {key: value, …}`, so a path line shows the cause and not the
 * whole state. A model whose rules read something other than the state's own keys (the xstate
 * adapter reads the snapshot's context) supplies `view.reads(rule, s)`.
 */
function shownReads(model, rules, s) {
  const read = {};
  for (const rule of rules) {
    const holds = model.invariants?.[rule] ?? model.alwaysReachable?.[rule];
    if (!holds) continue;
    if (model.view?.reads) Object.assign(read, model.view.reads(rule, s));
    else if (s && typeof s === 'object') {
      const keys = new Set();
      holds(new Proxy(s, { get: (t, k) => { if (typeof k === 'string' && Object.hasOwn(t, k)) keys.add(k); return t[k]; } }));
      for (const k of keys) read[k] = s[k];
    }
  }
  const entries = Object.entries(read);
  if (!entries.length) return '';
  return ` {${entries.map(([k, v]) => `${k}: ${v !== null && typeof v === 'object' ? canonical(v) : String(v)}`).join(', ')}}`;
}

const stepText = (model, action, from, to) => (action == null ? 'start' : model.view?.step ? model.view.step(action, from, to) ?? action : action);

/**
 * A plain-language account of a replay: each step taken, where it left the model, and every rule's
 * verdict along the trace.
 * @param {object} model
 * @param {ReturnType<typeof replay>} result
 * @param {number} length how many steps the trace asked for
 * @returns {string}
 */
export function replayReport(model, result, length) {
  const rules = Object.keys(model.invariants ?? {});
  const taken = result.steps.length - 1;
  const off = result.diverged ? ` — step ${result.diverged.at + 1} left the model: ${result.diverged.reason}` : '';
  const lines = [`Replayed ${taken} of ${length} step(s)${off}.`];
  result.steps.forEach((st, i) => {
    lines.push(`  ${i}. ${stepText(model, st.action, result.steps[i - 1]?.state, st.state)} → ${stateLabel(model, st.state)}${shownReads(model, rules, st.state)}`);
  });
  for (const rule of rules) {
    const b = result.broken.find((x) => x.rule === rule);
    lines.push(b ? `- ${rule}: BREAKS at step ${b.at}` : `- ${rule}: holds along the trace`);
  }
  for (const rule of Object.keys(model.alwaysReachable ?? {})) lines.push(`- ${rule}: not judged — one trace cannot show whether a way to the goal remains`);
  return lines.join('\n');
}
