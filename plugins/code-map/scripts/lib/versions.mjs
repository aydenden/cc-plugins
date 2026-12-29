/**
 * Ranges of versions as a package.json writes them, and whether two of them have a version in common. A
 * pre-release counts as the version it leads to. Pure.
 */

/** @typedef {Array<[number[], number[]]>} Range spans from a version to the one that ends it, which is not in it */

const VERSION = /^v?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:[-+][\w.+-]+)?$/;
const ANY = [0, 0, 0];
const END = [Infinity, 0, 0];

const order = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const later = (a, b) => (order(a, b) > 0 ? a : b);
const sooner = (a, b) => (order(a, b) < 0 ? a : b);

/** A version with its written numbers: `4.2` has two, `*` none. */
function versionOf(text) {
  const m = VERSION.exec(text);
  if (!m) return null;
  const all = m.slice(1).map((p) => (p === undefined || /[xX*]/.test(p) ? null : Number(p)));
  const written = all.indexOf(null) < 0 ? 3 : all.indexOf(null);
  return { at: all.map((n, i) => (i < written ? n : 0)), written };
}

/** The first version after all that share the first `n` numbers of one. */
const after = (at, n) => (n ? at.map((x, i) => (i < n - 1 ? x : i === n - 1 ? x + 1 : 0)) : END);

function spanOf(comparator) {
  const [, op, text] = /^(\^|~|>=|<=|>|<|=|)(.*)$/.exec(comparator);
  const v = versionOf(text);
  if (!v) return null;
  const { at, written } = v;
  switch (op) {
    case '>=': return [at, END];
    case '>': return [after(at, written), END];
    case '<': return [ANY, at];
    case '<=': return [ANY, after(at, written)];
    case '~': return [at, after(at, Math.min(written, 2))];
    // what is left of the first number that is not zero may not change
    case '^': { const n = at.findIndex((x) => x > 0) + 1; return [at, after(at, n && n <= written ? n : written)]; }
    default: return [at, after(at, written)];
  }
}

/**
 * @param {string} text
 * @returns {Range|null} null for what names no versions: a tag, a link to a workspace, a repository
 */
export function rangeOf(text) {
  const out = [];
  for (const set of text.split('||')) {
    const spelled = set.trim().replace(/^(\S+)\s+-\s+(\S+)$/, '>=$1 <=$2').replace(/(\^|~|[<>]=?|=)\s+/g, '$1');
    const spans = (spelled || '*').split(/\s+/).map(spanOf);
    if (spans.includes(null)) return null;
    const span = spans.reduce(([lo, hi], [a, b]) => [later(lo, a), sooner(hi, b)], [ANY, END]);
    if (order(...span) < 0) out.push(span);
  }
  return out.length ? out : null;
}

/** @param {Range} a @param {Range} b */
export const meets = (a, b) => a.some(([lo, hi]) => b.some(([from, to]) => order(later(lo, from), sooner(hi, to)) < 0));
