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
 * @property {string} type event name, `SEND_` at the end links of a key start from, `RECEIVE_` where they land; `__` and
 *   the region follow where several regions have that end, since one name in two regions is one event that both take at once
 * @property {string} kind
 * @property {string} key
 * @property {Array<{at: string, conf: string}>} places `file:line` of every such end in the region
 * @property {string} [by] the pack of this machine that found one of the links, marked `*`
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
  for (const links of Map.groupBy(crossed, (l) => `${l.kind}\0${l.key}`).values()) {
    const base = nameOf(`${links[0].kind}_${links[0].key}`);
    const n = (taken.get(base) ?? 0) + 1;
    taken.set(base, n);
    const name = n === 1 ? base : `${base}_${n}`;
    for (const [verb, file, line] of [['SEND', 'from', 0], ['RECEIVE', 'to', 1]]) {
      const groups = new Map(links.map((l) => groupOf(l[file])).map((g) => [g.id, g]));
      const suffixes = suffixesOf([...groups.keys()]);
      for (const g of groups.values()) {
        const mine = links.filter((l) => groupOf(l[file]).id === g.id);
        if (!regions.has(g.id)) regions.set(g.id, { id: g.id, name: g.name, events: [] });
        const by = mine.find((l) => l.by)?.by;
        regions.get(g.id).events.push({
          type: `${verb}_${name}${suffixes.get(g.id)}`, kind: links[0].kind, key: links[0].key,
          places: placesOf(mine.map((l) => ({ at: `${l[file]}:${l.lines[line]}`, conf: l.conf }))), ...(by && { by }),
        });
      }
    }
  }
  const list = [...regions.values()];
  return { regions: list, text: textOf(list, { header, missed: unresolved.filter((u) => reached.has(u.file)) }) };
}

const nameOf = (text) => text.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '');

/** What tells the events of several regions apart: their names, or numbers where those are not all different words. */
function suffixesOf(ids) {
  if (ids.length === 1) return new Map([[ids[0], '']]);
  const names = ids.map(nameOf);
  const apart = names.every(Boolean) && new Set(names).size === ids.length;
  return new Map(ids.map((id, i) => [id, `__${apart ? names[i] : i + 1}`]));
}

/** Each place once: a fact when any link to it is one. */
function placesOf(ends) {
  const places = new Map();
  for (const e of ends) if (!places.has(e.at) || e.conf === 'fact') places.set(e.at, e);
  return [...places.values()];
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
    for (const e of r.events) {
      const [first, ...others] = e.places.map((p) => [p.at, p.conf === 'inferred' ? ' (inferred)' : '']);
      out.push(`          ${e.type}: {}, // ${first[0]} ${e.kind} ${e.key}${e.by ? ' *' : ''}${first[1]}`);
      for (const [at, unsure] of others) out.push(`          // also ${at}${unsure}`);
    }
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
