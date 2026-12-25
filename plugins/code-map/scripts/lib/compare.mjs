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
    .map((d) => `${sign} ${d.from} -> ${d.external ? 'npm ' : ''}${d.to}`);
  const list = [...lines('+', born), ...lines('-', gone)];
  const left = born.length + gone.length - list.length;
  return { born: born.length, gone: gone.length, list, ...(left && { more: `${left} more — pass --all to list every dependency` }) };
}
