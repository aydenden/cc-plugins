#!/usr/bin/env node
/**
 * States a model can enter but never leave for its goal: what a backward search over the explored
 * graph costs, what it finds that NoDeadlock does not, and what a search cut short at the state
 * limit may still say.
 *
 *   node shared/import-accuracy/always-reachable.mjs
 *
 * The models are the ones the plugin has: every model its tests hand to explore(), and the js blocks
 * of states-model.md. Larger ones are the document's models with their constants raised. Models the
 * CLI tests write to files are left out.
 */
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import { performance } from 'node:perf_hooks';

const PLUGIN = new URL('../../plugins/code-map/', import.meta.url);
const CHECK = new URL('scripts/lib/check.mjs', PLUGIN).href;
const TESTS = new URL('scripts/test/', PLUGIN);
const DOC = new URL('skills/code-map/references/states-model.md', PLUGIN);
const LIMIT = 50_000;

const { canonical, explore, pathTo, stateLabel } = await import(CHECK);
const { fromMachine, loadXstate } = await import(new URL('scripts/lib/machine.mjs', PLUGIN).href);
const { fromChannels } = await import(new URL('scripts/lib/channels.mjs', PLUGIN).href);
const xstate = await loadXstate();
if (!xstate) throw new Error('run `npm ci --ignore-scripts` in plugins/code-map first');

const build = (spec) => {
  const def = typeof spec === 'function' ? spec(xstate) : spec;
  return def.machines ? fromChannels(xstate, def) : fromMachine(xstate, def);
};

// --- backward search ---

/** Marks every node that can reach one of `targets`, as a Uint8Array over node ids. */
function reaching(result, targets) {
  const n = result.nodes.length;
  const start = new Uint32Array(n + 1);
  for (const e of result.edges) start[e.to + 1] += 1;
  for (let i = 0; i < n; i += 1) start[i + 1] += start[i];
  const at = start.slice(0, n);
  const from = new Uint32Array(result.edges.length);
  for (const e of result.edges) from[at[e.to]++] = e.from;
  const seen = new Uint8Array(n);
  const queue = [];
  for (const t of targets) if (!seen[t]) { seen[t] = 1; queue.push(t); }
  for (let head = 0; head < queue.length; head += 1) {
    const node = queue[head];
    for (let i = start[node]; i < start[node + 1]; i += 1) if (!seen[from[i]]) { seen[from[i]] = 1; queue.push(from[i]); }
  }
  return seen;
}

const idsWhere = (result, holds) => result.nodes.flatMap((n, id) => (holds(n.state) ? [id] : []));
const unmarked = (seen) => [...seen.keys()].filter((id) => !seen[id]);

/** Nodes with a step to a state the limit left out; explore() drops those steps without a trace. */
function cutNodes(model, result) {
  if (!result.limitReached) return [];
  const known = new Set(result.nodes.map((n) => canonical(n.state)));
  const list = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);
  const nexts = (s) => [...Object.values(model.actions).flatMap((step) => list(step(s))), ...(model.steps?.(s) ?? []).map((x) => x.state)];
  return idsWhere(result, (s) => nexts(s).some((next) => !known.has(canonical(next))));
}

/** The states that cannot reach the goal; `looping` ones can never come to a stop either. */
function trapsOf(result, goal) {
  const goals = idsWhere(result, goal);
  const trapped = unmarked(reaching(result, goals));
  const moves = new Uint8Array(result.nodes.length);
  for (const e of result.edges) moves[e.from] = 1;
  const stops = reaching(result, unmarked(moves));
  return { goals: goals.length, trapped, looping: trapped.filter((id) => !stops[id]) };
}

// --- the models there are ---

/** Every model the tests explore, caught by standing in for check.mjs and node:test. */
async function testModels() {
  const caught = [];
  const tests = [];
  let file;
  globalThis.__reach = { catch: (model) => caught.push({ file, model }), test: (...a) => tests.push(a) };
  const stand = (source) => ({ url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true });
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier === 'node:test') return stand('export default (...a) => globalThis.__reach.test(...a);');
      if (specifier === '../lib/check.mjs' && context.parentURL?.startsWith(TESTS.href)) {
        return stand(`import * as real from ${JSON.stringify(CHECK)}; export * from ${JSON.stringify(CHECK)};
          export const explore = (m, o) => { globalThis.__reach.catch(m); return real.explore(m, o); };`);
      }
      return next(specifier, context);
    },
  });
  const files = fs.readdirSync(TESTS).filter((f) => f.endsWith('.test.mjs') && f !== 'cli.test.mjs' && fs.readFileSync(new URL(f, TESTS), 'utf8').includes("'../lib/check.mjs'"));
  let failed = 0;
  for (file of files) {
    tests.length = 0;
    await import(new URL(file, TESTS).href);
    for (const t of tests) {
      try { await t.at(-1)({ after() {} }); } catch { failed += 1; }
    }
  }
  const unique = new Map();
  for (const { file: f, model } of caught) {
    if (typeof model?.actions !== 'object') continue;
    let r;
    try { r = explore(model, { maxStates: LIMIT }); } catch { continue; }
    if (r.limitReached) { unique.set(`${f} endless ${unique.size}`, null); continue; }
    const key = `${f}\0${r.nodes.map((n) => canonical(n.state)).join()}\0${r.edges.map((e) => `${e.from}${e.action}${e.to}`).join()}`;
    if (!unique.has(key)) unique.set(key, { name: f.replace('.test.mjs', ''), model });
  }
  return { files: files.length, caught: caught.length, failed, models: [...unique.values()].filter(Boolean), endless: [...unique.values()].filter((v) => !v).length };
}

const docText = fs.readFileSync(DOC, 'utf8');
const blocks = [...docText.matchAll(/```js\n([\s\S]*?)```/g)].map((m) => m[1]).filter((c) => c.includes('export default'));

/** A model of the document, its source edited first; each edit must hit. */
async function docModel(name, edits = []) {
  let code = blocks.find((c) => c.startsWith(`// ${name}.model.mjs`));
  if (!code) throw new Error(`no ${name} model in the document`);
  for (const [a, b] of edits) {
    if (!code.includes(a)) throw new Error(`${name}: nothing to replace: ${a}`);
    code = code.replace(a, b);
  }
  return build((await import(`data:text/javascript,${encodeURIComponent(code)}`)).default);
}

// --- a goal lost while another region keeps moving ---

// the job gives up retrying without a way out; the clock region ticks on, so some step is always enabled
const pollingJob = ({ assign }) => ({
  machine: {
    type: 'parallel',
    context: { tries: 0 },
    states: {
      job: {
        initial: 'idle',
        states: {
          idle: { on: { START: 'running' } },
          running: { on: { OK: 'done', FAIL: 'retrying' } },
          retrying: { on: { RETRY: { guard: ({ context }) => context.tries < 2, target: 'running', actions: assign({ tries: ({ context }) => context.tries + 1 }) } } },
          done: { on: { RESET: { target: 'idle', actions: assign({ tries: 0 }) } } },
        },
      },
      clock: { initial: 'fresh', states: { fresh: { on: { TICK: 'old' } }, old: { on: { TICK: 'fresh' } } } },
    },
  },
});

// --- report ---

const row = (...cells) => console.log(`| ${cells.join(' | ')} |`);
const median = (xs) => xs.sort((a, b) => a - b)[xs.length >> 1];
const timed = (fn, times = 5) => median(Array.from({ length: times }, () => { const t = performance.now(); fn(); return performance.now() - t; }));
const home = (model) => { const first = new Set((Array.isArray(model.init) ? model.init : [model.init]).map(canonical)); return (s) => first.has(canonical(s)); };

const found = await testModels();
const docs = [
  { name: 'doc checkout', model: await docModel('checkout') },
  { name: 'doc request', model: await docModel('request') },
  { name: 'doc search', model: await docModel('search') },
  { name: 'doc search lossy', model: await docModel('search', [['lossy: false', 'lossy: true']]) },
];
console.log(`tests: ${found.files} files, ${found.caught} explore() calls, ${found.models.length} distinct models, ${found.endless} endless left out, ${found.failed} test(s) failed here\n`);

console.log('## goal = finished, goal = back at the start');
row('model', 'states', 'edges', 'deadlocks', 'deadlock check', 'finished: goals', 'trapped', 'of them looping', 'start: trapped', 'looping');
for (const { name, model } of [...found.models, ...docs]) {
  const r = explore(model);
  const done = trapsOf(r, (s) => Boolean(model.terminal?.(s)));
  const back = trapsOf(r, home(model));
  row(name, r.nodes.length, r.edges.length, r.deadlocks.length, model.checkDeadlock === false ? 'off' : 'on', done.goals, done.goals ? done.trapped.length : '-', done.goals ? done.looping.length : '-', back.trapped.length, back.looping.length);
}

console.log('\n## what NoDeadlock misses');
const examples = [
  ['polling job, goal: job done', build(pollingJob), (s) => s.value.job === 'done'],
  ['doc request, goal: client idle', docs[1].model, (s) => s.value.client === 'idle'],
  ['doc search, goal: client idle', docs[2].model, (s) => s.client.value === 'idle'],
  ['doc search lossy, goal: client idle', docs[3].model, (s) => s.client.value === 'idle'],
];
for (const [name, model, goal] of examples) {
  const r = explore(model);
  const t = trapsOf(r, goal);
  console.log(`- ${name}: ${r.nodes.length} states, ${r.deadlocks.length} deadlocks, NoDeadlock ${r.broken.has('NoDeadlock') ? 'breaks' : model.checkDeadlock === false ? 'off' : 'holds'}, ${t.trapped.length} trapped (${t.looping.length} looping)`);
  if (t.trapped.length) for (const st of pathTo(r, t.trapped[0])) console.log(`    ${st.action ?? 'start'} → ${stateLabel(model, st.state)}`);
}

console.log('\n## cost');
row('model', 'states', 'edges', 'explore ms', 'goal test ms', 'backward ms', 'share', 'limit');
const clientIdle = (s) => s.client.value === 'idle';
const search = (n) => docModel('search', [['context.req < 2', `context.req < ${n}`], ['lossy: false', 'lossy: true']]);
const request = (n) => docModel('request', [['MAX_REQUESTS = 2', `MAX_REQUESTS = ${n}`]]);
const scaled = [];
for (const n of [3, 4, 5, 6, 7]) scaled.push([`search lossy, ${n} requests`, await search(n), clientIdle]);
for (const n of [5, 10, 20, 40]) scaled.push([`request, ${n} requests`, await request(n), (s) => s.value.client === 'idle']);
const explored = new Map();
for (const [name, model, goal] of scaled) {
  let r;
  const tExplore = timed(() => { r = explore(model, { maxStates: LIMIT }); }, 3);
  explored.set(name, { model, goal, r });
  let goals;
  const tGoal = timed(() => { goals = idsWhere(r, goal); });
  const tBack = timed(() => reaching(r, goals));
  row(name, r.nodes.length, r.edges.length, tExplore.toFixed(0), tGoal.toFixed(1), tBack.toFixed(1), `${(((tGoal + tBack) / tExplore) * 100).toFixed(1)}%`, r.limitReached ? 'reached' : '');
}

console.log('\n## stopped at the limit');
row('model', 'limit', 'share explored', 'really trapped among them', 'plain: called trapped', 'wrong', 'careful: called trapped', 'wrong', 'left undecided');
for (const { name, model, goal, full } of [
  { name: 'polling job', model: examples[0][1], goal: examples[0][2] },
  ...[...explored].filter(([, v]) => !v.r.limitReached && v.r.nodes.length > 100 && v.r.nodes.length < 10_000).map(([name, v]) => ({ name, model: v.model, goal: v.goal, full: v.r })),
]) {
  const whole = full ?? explore(model);
  const truth = new Set(trapsOf(whole, goal).trapped.map((id) => canonical(whole.nodes[id].state)));
  for (const share of [0.25, 0.5, 0.9]) {
    const r = explore(model, { maxStates: Math.max(1, Math.floor(whole.nodes.length * share)) });
    const plain = trapsOf(r, goal).trapped;
    const open = reaching(r, cutNodes(model, r));
    const careful = plain.filter((id) => !open[id]);
    const wrong = (ids) => ids.filter((id) => !truth.has(canonical(r.nodes[id].state))).length;
    row(name, r.nodes.length, `${share * 100}%`, r.nodes.filter((n) => truth.has(canonical(n.state))).length, plain.length, wrong(plain), careful.length, wrong(careful), plain.length - careful.length);
  }
}
