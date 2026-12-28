/**
 * What an expression comes to as a key, followed through the constants and functions of the repository.
 * Pure, and knows no language: expressions are data (exprs.mjs), and the caller says where a name is
 * declared (names.mjs).
 */

/**
 * @typedef {import('./exprs.mjs').Expr} Expr
 * @typedef {string|null|{env: string}} Piece text, a value not known, or a variable of the environment
 */

const DEPTH = 24; // a chain of names and calls longer than this is a circle
const STEPS = 500; // for one key: functions calling each other may branch without end
const MOST_KEYS = 4; // more than this say nothing about which one is meant

const UNKNOWN = { why: 'dynamic-key' };
class TooFar extends Error {}

/** What a cell of a key is spelled as: text, text around values not known, or null for one not known at all. */
const cellOf = (v) => (v && 'text' in v ? v.text : v?.parts ?? null);
/** A first cell must say where the key starts: `v-${id}` could be any. */
const starts = (cell) => (typeof cell === 'string' ? cell !== '' : typeof cell?.[0] === 'string' && cell[0].indexOf('/', 1) > 0);

/** A cell that may be something not known is not known: a fallback beside it is no key of its own. */
const sure = (vs) => (vs.length > 1 && vs.some((v) => !v || v.obj || v.fn || v.text === '') ? [null] : vs);

function combined(lists) {
  let out = [[]];
  for (const alternatives of lists) {
    out = out.flatMap((head) => alternatives.map((v) => [...head, v]));
    if (out.length > MOST_KEYS) throw new TooFar();
  }
  return out;
}

/**
 * @param {Map<string, Record<string, Expr>>} valuesOf file → what its names stand for
 * @param {(file: string, ref: string) => {file: string, name: string}|{outside: true}|null} declared
 * @returns {{keyOf: Reader, urlOf: Reader}} keyOf: every key an expression of a file may be, cell by cell; urlOf: the
 *   same for a URL, one cell that may start at a base of the environment. `several` when it is one of
 *   them, or of these and others that could not be read
 * @typedef {(file: string, expr: Expr|null) => {keys: Array<Array<Piece|Piece[]>>, several?: true}|{why: string}} Reader
 */
export function keyReader(valuesOf, declared) {
  let steps = 0;

  /**
   * Every value an expression may have: `{text}`, `{parts}`, `{cells}`, `{obj}` or `{fn}` with where it
   * was written, null for one not known.
   * @param {Array<() => Array<object|null>>|null} args what the function around was called with
   */
  function read(file, e, args, depth) {
    if (depth > DEPTH || ++steps > STEPS) throw new TooFar();
    const go = (x) => read(file, x, args, depth + 1);
    if (!e) return [null];
    if ('text' in e) return [e];
    if ('env' in e) return [{ parts: [e] }];
    if ('param' in e) {
      if (!args) return [null];
      if (e.rest) return combined(args.slice(e.param).map((a) => a())).map((cells) => ({ cells }));
      return args[e.param]?.() ?? [null];
    }
    if (e.any) return e.any.flatMap(go);
    if (e.fn || e.obj) return [{ [e.fn ? 'fn' : 'obj']: e, file, args }];
    if (e.list) {
      const cells = e.list.map((x) => (x?.spread ? go(x.spread).map((v) => v?.cells ?? [null]) : sure(go(x)).map((v) => [v])));
      return combined(cells).map((c) => ({ cells: c.flat() }));
    }
    if (e.tmpl) return combined(e.tmpl.map((p) => (typeof p === 'string' ? [p] : go(p).map(cellOf)))).map((parts) => together(parts.flat()));
    if (e.of) return go(e.of).flatMap((v) => member(v, e.at, depth));
    if (e.ref) return named(file, e.ref, depth);
    if (!e.call) return [null];
    if (e.call === 'Object.freeze') return go(e.args?.[0]);
    const given = (e.args ?? []).map((a) => { let v; return () => (v ??= a?.spread ? [null] : go(a)); });
    return named(file, e.call, depth).flatMap((v) => (v?.fn ? v.fn.fn.flatMap((x) => read(v.file, x, given, depth + 1)) : [null]));
  }

  function together(parts) {
    if (parts.every((p) => typeof p === 'string')) return { text: parts.join('') };
    return parts.some(Boolean) ? { parts } : null;
  }

  function member(v, at, depth) {
    if (v?.cells) return [v.cells[at] ?? null];
    if (!v?.obj) return [null];
    const { obj, with: spread = [] } = v.obj;
    if (Object.hasOwn(obj, at)) return read(v.file, obj[at], v.args, depth + 1);
    for (const s of spread) {
      const found = read(v.file, s, v.args, depth + 1).flatMap((x) => member(x, at, depth + 1));
      if (found.some(Boolean)) return found;
    }
    return [null];
  }

  /** What a name with its members stands for where it is declared. */
  function named(file, ref, depth) {
    const at = declared(file, ref);
    const values = at && !('outside' in at) ? valuesOf.get(at.file) : null;
    if (!values) return [null];
    const path = at.name.split('.');
    for (let n = path.length; n; n--) {
      const name = path.slice(0, n).join('.');
      if (!Object.hasOwn(values, name)) continue;
      return path.slice(n).reduce((vs, key) => vs.flatMap((v) => member(v, key, depth + 1)), read(at.file, values[name], null, depth + 1));
    }
    return [null];
  }

  /** The keys `spell` makes of the values an expression may have; one it makes null of was not read. */
  const reader = (spell) => (file, expr) => {
    steps = 0;
    let found;
    try { found = read(file, expr, null, 0); } catch (e) { if (e instanceof TooFar) return UNKNOWN; throw e; }
    const keys = found.map(spell);
    const known = new Map(keys.filter(Boolean).map((k) => [JSON.stringify(k), k]));
    if (!known.size || known.size > MOST_KEYS) return UNKNOWN;
    return { keys: [...known.values()], ...((known.size > 1 || !keys.every(Boolean)) && { several: true }) };
  };
  const urls = reader((v) => {
    const url = cellOf(v);
    return (typeof url === 'string' ? url : url?.[0]) ? [url] : null;
  });
  return {
    keyOf: reader((v) => {
      const key = v?.cells?.map(cellOf) ?? (v && 'text' in v ? [v.text] : []);
      return starts(key[0]) ? key : null;
    }),
    urlOf(file, expr) {
      const { keys, ...more } = urls(file, expr);
      if (!keys) return more;
      // a default beside a variable of the environment says what the variable would
      const written = keys.filter(([url]) => typeof url === 'string' || !url.some((p) => p?.env));
      return { keys: written.length ? written : keys, ...more };
    },
  };
}
