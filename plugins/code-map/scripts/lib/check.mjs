/**
 * Explicit-state model checker. Pure: takes a model object, returns the explored graph, the shortest
 * path to every broken rule, and a chart projected through the model's view.
 *
 * Breadth-first search makes the first state found that breaks a rule the one with the fewest steps,
 * so each rule's path is a shortest counterexample — the same guarantee TLC and FizzBee's BFS give.
 * The search goes past a broken state, so one run reports every rule.
 *
 * Model shape — machine.mjs builds it from a statechart (references/states-model.md):
 *   { init: State|State[], actions: {name: (s) => State|State[]|null}, invariants?: {name: (s) => boolean},
 *     terminal?: (s) => boolean, view?: {title?, state?(s), step?(action, from, to)}, maxStates?, checkDeadlock? }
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

const asList = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);

/**
 * Explore every reachable state.
 * @param {object} model
 * @param {{maxStates?: number}} [opts]
 * @returns {{nodes: Array<{state: object, depth: number}>, edges: Array<{from: number, to: number, action: string}>,
 *           starts: number[], parent: Array<{from: number, action: string}|null>, broken: Map<string, number>,
 *           deadlocks: number[], limitReached: boolean}}
 */
export function explore(model, { maxStates = model.maxStates ?? DEFAULT_MAX_STATES } = {}) {
  if (!model || typeof model.actions !== 'object') throw new Error('model.actions must be an object of functions');
  const invariants = Object.entries(model.invariants ?? {});
  const index = new Map();
  const nodes = [];
  const parent = [];
  const edges = [];
  const broken = new Map();
  const deadlocks = [];
  const queue = [];
  let head = 0;
  let limitReached = false;

  const visit = (state, from, action) => {
    const key = canonical(state);
    let id = index.get(key);
    if (id === undefined) {
      if (nodes.length >= maxStates) { limitReached = true; return null; }
      id = nodes.length;
      index.set(key, id);
      nodes.push({ state, depth: from == null ? 0 : nodes[from].depth + 1 });
      parent.push(from == null ? null : { from, action });
      for (const [rule, holds] of invariants) if (!broken.has(rule) && !holds(state)) broken.set(rule, id);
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
        if (to != null) edges.push({ from, to, action });
      }
    }
    if (!moved && !model.terminal?.(s)) deadlocks.push(from);
  }
  if (model.checkDeadlock !== false && deadlocks.length && !broken.has('NoDeadlock')) {
    broken.set('NoDeadlock', deadlocks.reduce((best, id) => (nodes[id].depth < nodes[best].depth ? id : best)));
  }
  return { nodes, edges, starts, parent, broken, deadlocks, limitReached };
}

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
 * Project the explored graph through the view into chart states and arrows.
 * Above CHART_BUDGET model states only the paths to broken rules are drawn.
 * @param {object} model
 * @param {ReturnType<typeof explore>} result
 */
export function chartOf(model, result) {
  const view = model.view ?? {};
  const stateLabel = (s) => {
    const v = view.state ? view.state(s) : canonical(s);
    return Array.isArray(v) ? v.join(' / ') : typeof v === 'object' && v ? Object.entries(v).map(([k, x]) => `${k}: ${x}`).join(', ') : String(v);
  };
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
  for (const id of keep) labelOf.set(id, stateLabel(result.nodes[id].state));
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
      const fails = rule === 'NoDeadlock' ? deadlocked.has(mid) : holds && !holds(result.nodes[mid].state);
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
  const view = model.view ?? {};
  const lines = [`Explored ${result.nodes.length} state(s)${result.limitReached ? ` — stopped at the limit; rules below hold only for the states explored` : ''}.`];
  const rules = [...Object.keys(model.invariants ?? {}), ...(result.broken.has('NoDeadlock') ? ['NoDeadlock'] : [])];
  for (const rule of rules) {
    const id = result.broken.get(rule);
    if (id === undefined) { lines.push(`- ${rule}: holds`); continue; }
    lines.push(`- ${rule}: BREAKS in ${result.nodes[id].depth} step(s)`);
    const steps = pathTo(result, id);
    steps.forEach((st, i) => {
      const what = st.action == null ? 'start' : view.step ? view.step(st.action, steps[i - 1].state, st.state) ?? st.action : st.action;
      lines.push(`  ${i}. ${what} → ${canonical(st.state)}`);
    });
  }
  return lines.join('\n');
}
