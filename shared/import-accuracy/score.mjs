/**
 * Scoring for the import-graph accuracy check. Pure: the oracle's answers and code-map's come in as
 * data, and numbers with the reason for each disagreement go out.
 *
 * @typedef {{target: string}|{external: true}|{unscored: string}|{none: true}} Answer
 *   what TypeScript says one specifier names: a repo file, something outside the repo, nothing it
 *   can tell without a build (left out of the score), or no file at all
 * @typedef {{specs: Record<string, Answer>}} Truth one file's import specifiers
 * @typedef {{imports: string[], resolved: Record<string, string[]>}} Read code-map's specifiers and files
 */

/**
 * Whether the file code-map drew is the module TypeScript named. TypeScript prefers `x.ts` and
 * `x.d.ts` over the `x.js` beside them, where a runtime loads the `x.js` that was written.
 */
const sameModule = (named, drawn) => named === drawn || named.replace(/(\.d)?\.([cm]?)tsx?$/, '.$2js') === drawn;

/**
 * Compare one repo.
 * @param {Record<string, Truth>} truth by file
 * @param {Record<string, Read>} read by file, for the same files
 * @param {Array<{from: string, to: string}>} edges code-map's import edges
 * @returns {{tp: number, fp: number, fn: number, unscored: number, extraSpecs: number, missed: object[], wrong: object[], extra: object[]}}
 */
export function scoreRepo(truth, read, edges) {
  const drawn = new Map();
  for (const { from, to } of edges) {
    if (!drawn.has(from)) drawn.set(from, new Set());
    drawn.get(from).add(to);
  }
  const out = { tp: 0, fp: 0, fn: 0, unscored: 0, extraSpecs: 0, missed: [], wrong: [], extra: [] };
  for (const [file, { specs }] of Object.entries(truth)) {
    const mine = read[file] ?? { imports: [], resolved: {} };
    const wanted = new Map();
    for (const [spec, a] of Object.entries(specs)) if (a.target && a.target !== file && !wanted.has(a.target)) wanted.set(a.target, spec);
    const have = [...(drawn.get(file) ?? [])];
    for (const [target, spec] of wanted) {
      if (have.some((to) => sameModule(target, to))) { out.tp++; continue; }
      out.fn++;
      const why = !mine.imports.includes(spec) ? 'not-extracted' : mine.resolved[spec]?.length ? 'wrong-file' : 'not-resolved';
      out.missed.push({ file, spec, target, why });
    }
    for (const to of have) {
      if ([...wanted.keys()].some((t) => sameModule(t, to))) continue;
      const from = mine.imports.filter((s) => mine.resolved[s]?.includes(to));
      if (from.some((s) => specs[s]?.unscored)) { out.unscored++; continue; }
      out.fp++;
      const spec = from[0] ?? null;
      out.wrong.push({ file, spec, to, why: !Object.hasOwn(specs, spec) ? 'not-an-import' : specs[spec].external ? 'external' : 'wrong-file' });
    }
    for (const spec of mine.imports) if (!Object.hasOwn(specs, spec)) { out.extraSpecs++; out.extra.push({ file, spec }); }
  }
  return out;
}

const pct = (n, d) => (d ? Math.round((n / d) * 10000) / 100 : null);

/** The numbers a baseline keeps for one repo. */
export function summaryOf(s) {
  return { precision: pct(s.tp, s.tp + s.fp), recall: pct(s.tp, s.tp + s.fn), edges: s.tp + s.fn, extraSpecs: s.extraSpecs, unscored: s.unscored };
}

/**
 * The part of a baseline a run is held to: all of it, or the one repo that was asked for.
 * @param {Record<string, ReturnType<typeof summaryOf>>} baseline
 * @param {string} [repo]
 * @returns {Record<string, ReturnType<typeof summaryOf>>} empty when the baseline lacks that repo
 */
export function baselineFor(baseline, repo) {
  if (!repo) return baseline;
  return Object.hasOwn(baseline, repo) ? { [repo]: baseline[repo] } : {};
}

// percentages carry two decimals; without rounding, 64.01 - 63.51 comes out above 0.5
const drop = (was, is) => Math.round((was - is) * 100) / 100;

/**
 * What got worse than the baseline by more than the tolerance, in points. An empty measurement is a
 * failure: a check that scored nothing must not pass.
 * @param {Record<string, ReturnType<typeof summaryOf>>} now
 * @param {Record<string, ReturnType<typeof summaryOf>>} baseline
 * @returns {string[]}
 */
export function regressions(now, baseline, tolerance) {
  const out = [];
  for (const [repo, was] of Object.entries(baseline)) {
    const is = now[repo];
    if (!is?.edges) { out.push(`${repo}: nothing was scored`); continue; }
    for (const key of ['precision', 'recall']) {
      if (is[key] === null || drop(was[key], is[key]) > tolerance) out.push(`${repo}: ${key} ${was[key]} → ${is[key]}`);
    }
    if (is.extraSpecs > was.extraSpecs) out.push(`${repo}: specifiers that are not imports ${was.extraSpecs} → ${is.extraSpecs}`);
  }
  for (const repo of Object.keys(now)) if (!Object.hasOwn(baseline, repo)) out.push(`${repo}: not in the baseline`);
  return out;
}
