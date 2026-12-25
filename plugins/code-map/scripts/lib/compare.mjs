/**
 * What a change does to dependencies: the graphs of its two ends, compared. Pure.
 */

/**
 * @typedef {{from: string, to: string, external?: true}} Dep a file depending on another file, or,
 *   when external, on the outside package named by `to`
 */

/**
 * Every dependency a graph holds. Integration links are left out: some are inferred, and a guess
 * that changes is not a dependency that changed.
 * @param {{edges: Array<{from: string, to: string}>, externals: Record<string, string[]>}} graph
 * @returns {Dep[]}
 */
export function depsOf(graph) {
  return [
    ...graph.edges.map(({ from, to }) => ({ from, to })),
    ...Object.entries(graph.externals).flatMap(([to, users]) => users.map((from) => ({ from, to, external: true }))),
  ];
}

const keyOf = (d) => `${d.from}\0${d.to}\0${d.external ? 'external' : 'file'}`;
const byPath = (a, b) => (keyOf(a) < keyOf(b) ? -1 : 1);

/**
 * The dependencies only one end has, a renamed file counting as the same file.
 * @param {Parameters<typeof depsOf>[0]} base
 * @param {Parameters<typeof depsOf>[0]} head
 * @param {Map<string, string>} renames base path → head path
 * @returns {{born: Dep[], gone: Dep[]}} each in path order; gone names files as the base did
 */
export function compareDeps(base, head, renames) {
  const now = (f) => renames.get(f) ?? f;
  const renamed = (d) => ({ ...d, from: now(d.from), to: d.external ? d.to : now(d.to) });
  const before = depsOf(base);
  const after = depsOf(head);
  const had = new Set(before.map((d) => keyOf(renamed(d))));
  const has = new Set(after.map(keyOf));
  return {
    born: after.filter((d) => !had.has(keyOf(d))).sort(byPath),
    gone: before.filter((d) => !has.has(keyOf(renamed(d)))).sort(byPath),
  };
}

/** Dependencies listed one by one, of each of born and gone, before the rest are left to the counts. */
export const DEPS_LISTED = 20;

/**
 * Counts and a list that fit a screen: `+` for a dependency that came, `-` for one that went.
 * @param {{born: Dep[], gone: Dep[]}} deps
 * @param {{all?: boolean}} [opts] list every one
 * @returns {{born: number, gone: number, list: string[], more?: string}}
 */
export function summarizeDeps({ born, gone }, { all = false } = {}) {
  const lines = (sign, deps) => (all ? deps : deps.slice(0, DEPS_LISTED))
    .map((d) => `${sign} ${depLine(d)}`);
  const list = [...lines('+', born), ...lines('-', gone)];
  const left = born.length + gone.length - list.length;
  return { born: born.length, gone: gone.length, list, ...(left && { more: `${left} more — pass --all to list every dependency` }) };
}

/**
 * @typedef {{from: string, to: string, deps: Dep[]}} BoxDep an arrow between two boxes, and the
 *   dependencies that came or went behind it
 */

/**
 * The arrows only one of the two drawn maps has, where a dependency really came or went behind
 * them. Each end is drawn with its own file names: renaming the base's files first would invent
 * arrows neither map has, since a file moved to another box takes its old imports along.
 * @param {{base: Parameters<typeof depsOf>[0], head: Parameters<typeof depsOf>[0]}} graphs
 * @param {{born: Dep[], gone: Dep[]}} deps from compareDeps, cut to those to draw
 * @param {ReturnType<import('./model.mjs').buildView>['boxesOf']} boxesOf
 * @param {Map<string, string>} renames base path → head path
 * @returns {{born: BoxDep[], gone: BoxDep[]}} each ordered by box
 */
export function compareBoxes({ base, head }, deps, boxesOf, renames) {
  const now = (f) => renames.get(f) ?? f;
  const arrow = ({ from, to }) => `${from}\0${to}`;
  const inBase = (d) => boxesOf(d, now);
  const inHead = (d) => boxesOf(d);
  const drawn = (graph, boxes) => new Set(depsOf(graph).map(boxes).filter(Boolean).map(arrow));
  const only = (list, boxes, other) => {
    const out = new Map();
    for (const d of list) {
      const b = boxes(d);
      if (!b || other.has(arrow(b))) continue;
      if (!out.has(arrow(b))) out.set(arrow(b), { ...b, deps: [] });
      out.get(arrow(b)).deps.push(d);
    }
    return [...out.values()].sort((a, b) => (arrow(a) < arrow(b) ? -1 : 1));
  };
  return { born: only(deps.born, inHead, drawn(base, inBase)), gone: only(deps.gone, inBase, drawn(head, inHead)) };
}

/**
 * The view with what a change did to its arrows: one that came is marked, one that went is added.
 * A labelled arrow is a link someone wrote in the model, not an import, so it is never marked.
 * @param {ReturnType<import('./model.mjs').buildView>} view left as it is
 * @param {{born: BoxDep[], gone: BoxDep[]}} boxes
 * @returns {ReturnType<import('./model.mjs').buildView>} its edges may carry `change` and `deps`
 */
export function overlayDeps(view, { born, gone }) {
  const came = new Map(born.map((b) => [`${b.from}\0${b.to}`, b]));
  const edges = view.edges.map((e) => {
    const b = e.label ? undefined : came.get(`${e.from}\0${e.to}`);
    if (!b) return e;
    came.delete(`${e.from}\0${e.to}`);
    return { ...e, change: 'born', deps: b.deps };
  });
  for (const b of came.values()) edges.push({ ...b, change: 'born' });
  for (const b of gone) edges.push({ ...b, change: 'gone' });
  return { ...view, edges, nodes: [...new Set([...view.nodes, ...[...born, ...gone].flatMap((b) => [b.from, b.to])])] };
}

const ARROWS_NOTED = 10;
const IMPORTS_NOTED = 3;

/** One dependency as a reader sees it. */
export const depLine = (d) => `${d.from} -> ${d.external ? 'npm ' : ''}${d.to}`;

/**
 * What the change did to the map, in lines for the reader: the counts, then each arrow with the
 * first imports behind it.
 * @param {{born: BoxDep[], gone: BoxDep[]}} boxes
 * @param {{born: Dep[], gone: Dep[]}} deps the file dependencies the boxes were made from
 * @param {{ends: string, nameOf: (box: string) => string}} opts ends: the two commits, `a..b`
 * @returns {string[]}
 */
export function changeNotes(boxes, deps, { ends, nameOf }) {
  const arrows = [...boxes.born.map((b) => ['+', b]), ...boxes.gone.map((b) => ['-', b])];
  const lines = arrows.slice(0, ARROWS_NOTED).map(([sign, b]) => {
    const left = b.deps.length - IMPORTS_NOTED;
    return `  ${sign} ${nameOf(b.from)} -> ${nameOf(b.to)}: ${b.deps.slice(0, IMPORTS_NOTED).map(depLine).join(', ')}${left > 0 ? ` (+${left} more)` : ''}`;
  });
  const left = arrows.length - ARROWS_NOTED;
  return [
    `dependencies ${ends}: ${boxes.born.length} new, ${boxes.gone.length} gone between boxes (${deps.born.length} new, ${deps.gone.length} gone between files)`,
    ...lines,
    ...(left > 0 ? [`  ${left} more arrow(s) — --format json lists them all`] : []),
  ];
}
