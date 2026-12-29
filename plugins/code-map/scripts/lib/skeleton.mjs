/**
 * State-model skeleton — the integration points a flow from one file crosses, laid out as an XState
 * model with one parallel region per group and the rules left empty. Pure: graph in, text out.
 *
 * Only the frame comes from the code. The rules a model checks must come from a source outside it
 * (a sentence the reader agrees to, a requirement, a ticket's acceptance criteria): a rule read
 * off the code only restates what the code does.
 */

import { DI_KIND } from './link.mjs';

/**
 * @typedef {object} SkeletonEvent
 * @property {string} type event name, `SEND_` at the end a link starts from, `RECEIVE_` where it lands
 * @property {string} at `file:line` of that end
 * @property {string} kind
 * @property {string} key
 * @property {string} conf
 * @property {string} [by] the pack of this machine that found the link, marked `*`
 */

/** Hops of edges and links skeletonOf follows when none is given. */
export const DEFAULT_SKELETON_DEPTH = 3;

/**
 * The skeleton of the flow that starts at `from`.
 * @param {{edges: Array<{from: string, to: string, kind: string, key?: string, conf?: string, lines?: [number, number]}>}} view
 *   a graph with its links joined as edges — those carrying a `conf`
 * @param {string} from the file the flow starts in
 * @param {object} opts
 * @param {(file: string) => {id: string, name: string}} opts.groupOf the region a file's events go in
 * @param {number} [opts.depth] hops of edges to follow from `from`
 * @param {string} [opts.header] a line naming the command that wrote the skeleton
 * @param {Array<{file: string, line: number, kind: string, why: string}>} [opts.unresolved] points no
 *   link joined; those in reached files are listed so the reader knows what the frame may miss
 * @returns {{regions: Array<{id: string, name: string, events: SkeletonEvent[]}>, text: string}}
 */
export function skeletonOf(view, from, { groupOf, depth = DEFAULT_SKELETON_DEPTH, header, unresolved = [] }) {
  const { reached, crossed } = walk(view.edges, from, depth);
  const regions = new Map();
  const taken = new Map();
  const add = (file, event) => {
    const g = groupOf(file);
    if (!regions.has(g.id)) regions.set(g.id, { id: g.id, name: g.name, events: [] });
    regions.get(g.id).events.push(event);
  };
  for (const l of crossed) {
    const base = `${l.kind}_${l.key}`.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '');
    const n = (taken.get(base) ?? 0) + 1;
    taken.set(base, n);
    const name = n === 1 ? base : `${base}_${n}`;
    const end = { kind: l.kind, key: l.key, conf: l.conf, ...(l.by && { by: l.by }) };
    add(l.from, { type: `SEND_${name}`, at: `${l.from}:${l.lines[0]}`, ...end });
    add(l.to, { type: `RECEIVE_${name}`, at: `${l.to}:${l.lines[1]}`, ...end });
  }
  const list = [...regions.values()];
  return { regions: list, text: textOf(list, { header, missed: unresolved.filter((u) => reached.has(u.file)) }) };
}

/** Files reached from `from` along edges, and the links crossed on the way, in edge order. */
function walk(edges, from, depth) {
  const reached = new Set([from]);
  const crossed = new Set();
  let frontier = new Set([from]);
  for (let hop = 1; hop <= depth && frontier.size; hop++) {
    const next = new Set();
    for (const e of edges) {
      if (!frontier.has(e.from)) continue;
      // an injected class is called in place: the walk goes on through it, but no message crosses
      if (e.conf && e.kind !== DI_KIND) crossed.add(e);
      if (!reached.has(e.to)) { reached.add(e.to); next.add(e.to); }
    }
    frontier = next;
  }
  return { reached, crossed: edges.filter((e) => crossed.has(e)) };
}

const q = (s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const idOf = (s) => (/^[A-Za-z_$][\w$]*$/.test(s) ? s : q(s));

function textOf(regions, { header, missed }) {
  const out = [];
  if (header) out.push(`// ${header}`);
  out.push(
    '// A skeleton: the regions and events come from the code; the rules must not.',
    '// Fill in states, guards and context for what the rules need, and nothing else.',
    '// See references/states-model.md, "모델이 증거가 되려면".',
  );
  if (missed.length) {
    out.push('// Points no link joined — the flow may cross these too:');
    for (const u of missed) out.push(`//   ${u.file}:${u.line} ${u.kind} ${u.why}`);
  }
  out.push('', 'export default ({ assign }) => ({', '  machine: {', "    type: 'parallel',", '    context: {},', '    states: {');
  for (const r of regions) {
    out.push(`      ${idOf(r.id)}: { // ${r.name}`, "        initial: 'idle',", '        states: { idle: {} },', '        on: {');
    for (const e of r.events) out.push(`          ${e.type}: {}, // ${e.at} ${e.kind} ${e.key}${e.by ? ' *' : ''}${e.conf === 'inferred' ? ' (inferred)' : ''}`);
    out.push('        },', '      },');
  }
  out.push(
    '    },',
    '  },',
    '  checkDeadlock: false, // a lone idle state cannot move; turn this on once the states are filled in',
    '  invariants: {',
    '    // Rules come from a source the reader agrees to — a requirement, a ticket — not from the code.',
    '  },',
    '});',
  );
  return out.join('\n');
}
