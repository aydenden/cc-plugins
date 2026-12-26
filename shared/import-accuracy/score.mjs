/**
 * Scoring for the import-graph accuracy check. Pure: the oracle's answers and code-map's come in as
 * data, and numbers with the reason for each disagreement go out.
 *
 * @typedef {{target: string, runs?: string}|{external: true}|{unscored: string}|{none: true}} Answer
 *   what TypeScript says one specifier names: a repo file, something outside the repo, nothing it
 *   can tell without a build (left out of the score), or no file at all. For Go, `target` is a folder.
 *   `runs` is the file a runtime loads where TypeScript answers with a type declaration
 * @typedef {{specs: Record<string, Answer>}} Truth one file's import specifiers
 * @typedef {{imports: string[], resolved: Record<string, string[]>}} Read code-map's specifiers and files
 */
import path from 'node:path';


/**
 * Whether the file code-map drew is the module TypeScript named. TypeScript prefers `x.ts` and
 * `x.d.ts` over the `x.js` beside them, where a runtime loads the `x.js` that was written.
 */
const sameModule = (named, drawn) => named === drawn || named.replace(/(\.d)?\.([cm]?)tsx?$/, '.$2js') === drawn;

/** @typedef {{files: string[], maybe: string[]}} Package the files a Go import brings in, and those of its folder another platform or tag would */

/**
 * A Go import names a folder, and code-map draws an edge to each file of it. Drawn files stand for
 * their folder when they hold the whole package; a file that is no part of it stays as itself.
 * @param {string[]} files
 * @param {Map<string, Package>} packages by folder
 * @returns {string[]}
 */
export function asPackages(files, packages) {
  const byDir = new Map();
  for (const f of files) {
    const dir = path.posix.dirname(f);
    if (!byDir.has(dir)) byDir.set(dir, []);
    byDir.get(dir).push(f);
  }
  return [...byDir].flatMap(([dir, drawn]) => {
    const p = packages.get(dir);
    if (!p) return drawn;
    const own = drawn.filter((f) => p.files.includes(f) || p.maybe.includes(f));
    const whole = own.length > 0 && p.files.every((f) => drawn.includes(f));
    return [...(whole ? [dir] : []), ...drawn.filter((f) => !own.includes(f))];
  });
}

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
    for (const [spec, a] of Object.entries(specs)) {
      if (!a.target || a.target === file) continue;
      if (!wanted.has(a.target)) wanted.set(a.target, { spec, runs: new Set() });
      if (a.runs) wanted.get(a.target).runs.add(a.runs);
    }
    const names = (target, to) => sameModule(target, to) || wanted.get(target).runs.has(to);
    const have = [...(drawn.get(file) ?? [])];
    for (const [target, { spec }] of wanted) {
      if (have.some((to) => names(target, to))) { out.tp++; continue; }
      out.fn++;
      const why = !mine.imports.includes(spec) ? 'not-extracted' : mine.resolved[spec]?.length ? 'wrong-file' : 'not-resolved';
      out.missed.push({ file, spec, target, why });
    }
    for (const to of have) {
      if ([...wanted.keys()].some((t) => names(t, to))) continue;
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

/** The numbers shown for one repo. */
export function summaryOf(s) {
  return { precision: pct(s.tp, s.tp + s.fp), recall: pct(s.tp, s.tp + s.fn), edges: s.tp + s.fn, extraSpecs: s.extraSpecs, unscored: s.unscored };
}

/** What a new entry of the baseline carries until somebody writes why it is accepted. */
export const UNJUDGED = 'TODO: write why this is accepted, or fix it';

/**
 * What a run is compared by: how much was scored, and every disagreement by name. The corpus is
 * pinned, so any change in these comes from code-map, its parser or the oracle.
 * @param {ReturnType<typeof scoreRepo>} s
 * @returns {{edges: number, unscored: number, disagreements: string[]}}
 */
export function recordOf(s) {
  return {
    edges: s.tp + s.fn,
    unscored: s.unscored,
    disagreements: [
      ...s.missed.map((d) => `missed ${d.file}: ${d.spec} → ${d.target}`),
      ...s.wrong.map((d) => `wrong ${d.file}: ${d.spec} → ${d.to}`),
      ...s.extra.map((d) => `extra ${d.file}: ${d.spec}`),
    ].sort(),
  };
}

/** @typedef {{edges: number, unscored: number, known: Record<string, string>, states?: Record<string, string>}} Entry a repo's baseline: each accepted disagreement with its reason, every count it is held to, and what each file is told where that is held too */

/**
 * The part of a baseline a run is held to: all of it, or the one repo that was asked for.
 * @param {Record<string, Entry>} baseline
 * @param {string} [repo]
 * @returns {Record<string, Entry>} empty when the baseline lacks that repo
 */
export function baselineFor(baseline, repo) {
  if (!repo) return baseline;
  return Object.hasOwn(baseline, repo) ? { [repo]: baseline[repo] } : {};
}

/**
 * Everything a run has that its baseline does not, and the reverse. A fixed disagreement counts too,
 * so the list cannot drift from the code. An empty measurement is a difference: a check that scored
 * nothing must not pass.
 * @param {Record<string, ReturnType<typeof recordOf>>} now
 * @param {Record<string, Entry>} baseline
 * @returns {string[]}
 */
export function differences(now, baseline) {
  const out = [];
  for (const [repo, was] of Object.entries(baseline)) {
    const is = now[repo];
    if (!is?.edges) { out.push(`${repo}: nothing was scored`); continue; }
    for (const key of Object.keys(was)) if (!['known', 'states'].includes(key) && is[key] !== was[key]) out.push(`${repo}: ${key} ${was[key]} → ${is[key]}`);
    for (const f of new Set([...Object.keys(was.states ?? {}), ...Object.keys(is.states ?? {})])) {
      const [then, today] = [was, is].map((x) => (x.states && Object.hasOwn(x.states, f) ? x.states[f] : 'nothing'));
      if (then !== today) out.push(`${repo}: ${f} was told ${then} → ${today}`);
    }
    const seen = new Set(is.disagreements);
    for (const d of seen) if (!Object.hasOwn(was.known, d)) out.push(`${repo}: new ${d}`);
    for (const d of Object.keys(was.known)) if (!seen.has(d)) out.push(`${repo}: no longer happens, still listed: ${d}`);
  }
  for (const repo of Object.keys(now)) if (!Object.hasOwn(baseline, repo)) out.push(`${repo}: not in the baseline`);
  return out;
}

/**
 * The baseline entry for a run, keeping the reasons already written.
 * @param {ReturnType<typeof recordOf>} record
 * @param {Entry} [old]
 * @returns {Entry}
 */
export function withReasons({ disagreements, ...counts }, old) {
  return { ...counts, known: Object.fromEntries(disagreements.map((d) => [d, old?.known?.[d] ?? UNJUDGED])) };
}
