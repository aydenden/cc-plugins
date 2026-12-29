/**
 * What an expression comes to as a key, followed through the constants and functions of the repository.
 * Pure, and knows no language: expressions are data (exprs.mjs), and the caller says where a name is
 * declared (names.mjs). What a library's function makes is a row of its pack
 * (pack-schema.mjs).
 */

import { NAMES_ID } from './exprs.mjs';
import { BUILT_IN_PACKS } from './library-packs.mjs';
import { rulesFor } from './pack-rows.mjs';

/**
 * @typedef {import('./exprs.mjs').Expr} Expr
 * @typedef {string|null|{env: string}|{object: true}|{id: true}} Piece text, a value not known, one known to be an object or an id, or a variable of the environment
 */

export const DEPTH = 24; // a chain of names and calls longer than this is a circle
const STEPS = 500; // for one key: functions calling each other may branch without end
const MOST_KEYS = 4; // more than this say nothing about which one is meant
const MOST_ELEMENTS = 16; // of the arrays a key is made for each element of; a longer one is data

const UNKNOWN = { why: 'dynamic-key' };
class TooFar extends Error {}

/**
 * What a declared name stands for: the expression of the longest part of it that has a value, a static field
 * being one of its class, and the members written after that.
 * @param {Map<string, Record<string, Expr>>} valuesOf file → what its names stand for
 * @returns {(at: {file: string, name: string}) => {expr: Expr, members: string[]}|null}
 */
export function valueFinder(valuesOf) {
  return ({ file, name }) => {
    const values = valuesOf.get(file);
    const path = values ? name.split('.') : [];
    for (let n = path.length; n; n--) {
      const own = path.slice(0, n).join('.');
      if (Object.hasOwn(values, own)) return { expr: values[own], members: path.slice(n) };
    }
    return null;
  };
}

/** What a cell of a key is spelled as: text, text around values not known, or null for one not known at all. */
const cellOf = (v) => (v && 'text' in v ? v.text : v?.parts ?? null);
/** A cell with what is known of a value whose text is not: an object, or an id. */
const knownCell = (v) => (v?.obj ? { object: true } : v?.id ? { id: true } : cellOf(v));
const asCell = (cell) => (typeof cell === 'string' ? { text: cell } : cell && { parts: cell });
/** A first cell must say where the key starts: `v-${id}` could be any. */
const starts = (cell) => (typeof cell === 'string' ? cell !== '' : typeof cell?.[0] === 'string' && cell[0].indexOf('/', 1) > 0);

/** A cell that may be something not known is not known: a fallback beside it is no key of its own. */
const sure = (vs) => {
  if (vs.length < 2 || !vs.some((v) => !v || v.obj || v.fn || v.id || v.text === '')) return vs;
  return [vs.some((v) => v?.id) && vs.every((v) => v?.id || v?.text !== undefined) ? { id: true } : null];
};

/** Whether a URL says its host. */
const isWhole = (url) => /^[a-z][\w+.-]*:\/\//i.test(typeof url === 'string' ? url : url?.[0] ?? '');

/** A URL up to its query string, which a value put into it may begin. */
function withoutQuery(url) {
  if (typeof url === 'string') return url.replace(/[?#][^]*$/, '');
  const at = url?.findIndex((p) => typeof p === 'string' && /[?#]/.test(p)) ?? -1;
  if (at < 0) return url;
  const parts = [...url.slice(0, at), url[at].replace(/[?#][^]*$/, '')].filter((p) => p !== '');
  return parts.every((p) => typeof p === 'string') ? parts.join('') : parts;
}

/** Whether a call says the method a function takes from what it is given; the function has a default for one it leaves out. */
function saysMethod(expr, args) {
  if (expr === 'given') return args.some((a) => a?.obj && Object.hasOwn(a.obj, 'method'));
  if (expr && 'param' in expr) return expr.param < args.length;
  if (!expr?.of || !('param' in expr.of)) return true;
  const from = args[expr.of.param];
  return Boolean(from?.obj && Object.hasOwn(from.obj, expr.at));
}

/** The arrays an expression is read for each element of, by their spelling. */
function eachIn(e, found = new Map()) {
  if (Array.isArray(e)) for (const x of e) eachIn(x, found);
  else if (e && typeof e === 'object') {
    if (e.each) found.set(JSON.stringify(e.each), e.each);
    else for (const x of Object.values(e)) if (x && typeof x === 'object') eachIn(x, found);
  }
  return found;
}

/** A name without what a library changes to make a member of it. */
const folded = (name) => name.replace(/ /g, '').toLowerCase();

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
 * @param {(file: string, ref: string) => {file: string, name: string}|{outside: true, name: string, from: string}|null} declared
 * @param {import('./pack-rows.mjs').Rules} [rules]
 * @returns {{wordOf: Reader, keyOf: (file: string, expr: Expr|null, optionsKey?: string) => ReturnType<Reader>, actionOf: Reader, urlOf: Reader, methodOf: (file: string, expr: Expr|'given', call: Call) => string|undefined, methodsOf: (file: string, expr: Expr) => string[]}} wordOf: the texts a name may be; keyOf: every key an expression of a file may be, cell by
 *   cell, `optionsKey` the option an object holds it in; actionOf: the same for the type of an action, `none` where a function stands in its place — a thunk, which a
 *   store runs; urlOf: the same for a URL, one cell up to its query string that may start at a base of the environment; methodOf: the first text a method may be, `given` for that among the options of a call,
 *   `*` where the call gives one that is not known; methodsOf: every method a request may be sent by, `*` where not all are known. `several` when it is one of
 *   them, or of these and others that could not be read; `wrapped` for an action a function around it sends; `made` for one a function of a library makes
 * @typedef {{file: string, args: Array<Expr|null>, within?: Call}} Call what the function around an expression is called
 *   with, and where; within: what the function around that call was called with itself
 * @typedef {(file: string, expr: Expr|null, call?: Call) => {keys: Array<Array<Piece|Piece[]>>, several?: true, wrapped?: true, made?: true}|{why: string, none?: true}} Reader
 */
export function keyReader(valuesOf, declared, rules = rulesFor(BUILT_IN_PACKS)) {
  let steps = 0;
  let elements = new Map(); // of the arrays a key is made for each element of, the one being read
  const valueOf = valueFinder(valuesOf);

  /**
   * Every value an expression may have: `{text}`, `{parts}`, `{cells}`, `{obj}` or `{fn}` with where it
   * was written, `{action}` its type, `{row}`, `{keys}` or `{entry}` what else a library makes; null
   * for one not known.
   * @param {Array<() => Array<object|null>>|null} args what the function around was called with
   */
  function read(file, e, args, depth) {
    if (depth > DEPTH || ++steps > STEPS) throw new TooFar();
    const go = (x) => read(file, x, args, depth + 1);
    if (!e) return [null];
    if (e.each) return [elements.get(JSON.stringify(e.each)) ?? (e.id ? { id: true } : null)];
    if ('text' in e || (e.id && !('param' in e))) return [e];
    if ('env' in e) return [{ parts: [e] }];
    if ('param' in e) {
      const unknown = [e.id ? { id: true } : null];
      if (!args) return unknown;
      if (e.rest) return combined(args.slice(e.param).map((a) => a())).map((cells) => ({ cells }));
      const given = args[e.param]?.() ?? unknown;
      return given.some(Boolean) ? given.map((v) => v ?? unknown[0]) : unknown;
    }
    if (e.any) return e.any.flatMap(go);
    if (e.fn || e.obj) return [{ [e.fn ? 'fn' : 'obj']: e, file, args }];
    if (e.list) {
      const cells = e.list.map((x) => (x?.spread ? go(x.spread).map((v) => v?.cells ?? [null]) : sure(go(x)).map((v) => [v])));
      return combined(cells).map((c) => ({ cells: c.flat() }));
    }
    if (e.tmpl) return combined(e.tmpl.map((p) => (typeof p === 'string' ? [p] : go(p).map(cellOf)))).map((parts) => together(parts.flat()));
    if (e.url) return go(e.url).flatMap((v) => (isWhole(cellOf(v)) ? [v] : combined([go(e.under).map(cellOf), ['/'], [cellOf(v)]]).map((parts) => together(parts.flat()))));
    if (e.of) {
      const got = go(e.of).flatMap((v) => member(v, e.at, depth));
      return got.some(Boolean) || !NAMES_ID.test(e.at) ? got : [{ id: true }];
    }
    if (e.ref) return named(file, e.ref, depth);
    if (e.new) return named(file, `${e.new}.type`, depth);
    if (!e.call) return [null];
    if (e.call === 'Object.freeze') return go(e.args?.[0]);
    const given = (e.args ?? []).map((a) => { let v; return () => (v ??= a?.spread ? [null] : go(a)); });
    const own = named(file, e.call, depth).flatMap((v) => {
      if (v?.fn) return v.fn.fn.flatMap((x) => read(v.file, x, given, depth + 1));
      if (v?.action) return [args ? { ...v, wrapped: true } : v];
      if (v?.entry?.fn) return v.entry.fn.fn.flatMap((x) => read(v.entry.file, x, given, depth + 1)).map((entry) => ({ ...v, entry: entry ?? { cells: [null] } }));
      return v?.row?.gives ? made(v.row.gives, given, depth) : [null];
    });
    if (own.some(Boolean)) return own;
    const at = declared(file, e.call);
    const row = rules.valueOf(at?.name ?? e.call, at?.outside ? at.from : undefined);
    return row ? made(row, given, depth) : own;
  }

  // --- What a library makes ---

  /** What a call of a row's function makes, given these arguments. */
  function made(row, given, depth) {
    if (row.is === 'argument') return given[0]?.() ?? [null];
    if (row.is === 'queryKeys') return combined([(given[0]?.() ?? [null]).map(cellOf), given[1]?.() ?? [null]]).map(([def, keys]) => ({ keys: keys ?? {}, base: [def], optionsKey: row.optionsKey }));
    return row.gives || row.type.includes('$member') ? [{ row, given }] : typed(row, given, null, depth);
  }

  /** The action a row makes, its type put together from the arguments. */
  function typed(row, given, name, depth) {
    const option = (at) => (given[0]?.() ?? [null]).flatMap((v) => member(v, at, depth + 1));
    const parts = row.type.split(/(\$\w+)/).filter(Boolean).map((p) => {
      if (p === '$member') return [name];
      if (p === '$0') return (given[0]?.() ?? [null]).map(cellOf);
      return p[0] === '$' ? option(p.slice(1)).map(cellOf) : [p];
    });
    return combined(parts).map((ps) => together(ps.flat())).map((type) => type && { action: type, members: row.members });
  }

  /** The names of the events a member of a group stands for. */
  function eventsNamed(v, at, depth) {
    return (v.given[0]?.() ?? [null]).flatMap((o) => member(o, v.row.each, depth + 1)).flatMap(function names(o) {
      if (!o?.obj) return [];
      const own = Object.keys(o.obj.obj).filter((name) => folded(name) === folded(at));
      return own.length ? own : (o.obj.with ?? []).flatMap((s) => read(o.file, s, o.args, depth + 1)).flatMap(names);
    });
  }

  function memberMade(v, at, depth) {
    const { row, given, inside } = v;
    if (row.gives) return [null];
    if (row.under && !inside) return at === row.under ? [{ ...v, inside: true }] : [null];
    const names = row.each ? eventsNamed(v, String(at), depth) : [String(at)];
    return names.length ? names.flatMap((name) => typed(row, given, name, depth)) : [null];
  }

  /** A member of a query key factory, or of the queries under one of its entries. */
  function memberOfKeys({ keys, base, optionsKey }, at, depth) {
    if (at === '_def') return [{ cells: base.map(asCell) }];
    if (!Object.hasOwn(keys.obj?.obj ?? {}, at)) return [null];
    return member(keys, at, depth + 1).map((entry) => ({ entry: entry ?? {}, base: [...base, at], optionsKey }));
  }

  /** A member of an entry: its key is the names down to it, then what the entry gives. */
  function memberOfEntry({ entry, base, optionsKey }, at, depth) {
    if (at === '_def') return [{ cells: base.map(asCell) }];
    if (entry.fn) return [null];
    const own = entry.obj ? member(entry, optionsKey, depth + 1) : [entry];
    const cells = own.map((v) => [...base.map(asCell), ...(v?.cells ?? (entry.obj ? [null] : []))]);
    if (at === optionsKey) return cells.map((c) => ({ cells: c }));
    if (at !== '_ctx' || !entry.obj) return [null];
    return combined([cells, member(entry, 'contextQueries', depth + 1)]).map(([c, keys]) => (keys ? { keys, base: c.map(cellOf), optionsKey } : null));
  }

  function memberOfAction({ action, members }, at) {
    if (at === 'type' || at === 'typePrefix') return [action];
    return [members?.includes(at) ? { action: together([cellOf(action), `/${at}`].flat()) } : null];
  }

  // --- Parts ---

  function together(parts) {
    if (parts.every((p) => typeof p === 'string')) return { text: parts.join('') };
    return parts.some(Boolean) ? { parts } : null;
  }

  function member(v, at, depth) {
    if (v?.cells) return [v.cells[at] ?? null];
    if (v?.action) return memberOfAction(v, at);
    if (v?.row) return memberMade(v, at, depth);
    if (v?.keys) return memberOfKeys(v, at, depth);
    if (v?.entry) return memberOfEntry(v, at, depth);
    if (!v?.obj) return [null];
    const { obj, with: spread = [] } = v.obj;
    if (Object.hasOwn(obj, at)) return read(v.file, obj[at], v.args, depth + 1);
    for (const s of spread.toReversed()) {
      const found = read(v.file, s, v.args, depth + 1).flatMap((x) => member(x, at, depth + 1));
      if (found.some(Boolean)) return found;
    }
    return [null];
  }

  /** What a name with its members stands for where it is declared. */
  function named(file, ref, depth) {
    const at = declared(file, ref);
    const found = at && !('outside' in at) ? valueOf(at) : null;
    if (!found) return [null];
    return found.members.reduce((vs, key) => vs.flatMap((v) => member(v, key, depth + 1)), read(at.file, found.expr, null, depth + 1));
  }

  const argumentsOf = (call) => {
    const around = call.within ? argumentsOf(call.within) : null;
    return call.args.map((a) => () => read(call.file, a, around, 0));
  };

  /**
   * What `readOne` gives for every element of the arrays an expression goes over, one of each at a time, so that a
   * name of a loop is the same wherever the key has it.
   */
  function forEachElement(file, expr, args, readOne) {
    const lists = eachIn(expr);
    if (!lists.size) return { all: [readOne()] };
    let unsure = false;
    let ways = [new Map()];
    for (const [at, e] of lists) {
      const read1 = read(file, e, args, 0);
      unsure ||= read1.length > 1;
      const cells = read1.flatMap((v) => v?.cells ?? [null]);
      ways = ways.flatMap((way) => cells.map((v) => new Map(way).set(at, v)));
      if (ways.length > MOST_ELEMENTS) throw new TooFar();
    }
    try { return { all: ways.map((way) => { elements = way; steps = 0; return readOne(); }), unsure }; } finally { elements = new Map(); }
  }

  /** The keys `spell` makes of the values an expression may have, `opened` first; one it makes null of was not read. */
  const reader = (spell, opened = (v) => [v]) => (file, expr, call) => {
    steps = 0;
    let got;
    const args = call ? argumentsOf(call) : null;
    try { got = forEachElement(file, expr, args, () => read(file, expr, args, 0).flatMap(opened)); } catch (e) { if (e instanceof TooFar) return UNKNOWN; throw e; }
    const found = got.all.flat();
    const keys = found.map(spell);
    const known = new Map(keys.filter(Boolean).map((k) => [JSON.stringify(k), k]));
    if (!known.size && found.length && found.every((v) => v?.fn)) return { ...UNKNOWN, none: true };
    const several = got.unsure || !keys.every(Boolean) || got.all.some((vs) => new Set(vs.map((v) => JSON.stringify(spell(v)))).size > 1);
    if (!known.size || known.size > (got.all.length > 1 ? MOST_ELEMENTS : MOST_KEYS)) return UNKNOWN;
    return { keys: [...known.values()], ...(several && { several: true }), ...(found.some((v) => v?.wrapped) && { wrapped: true }), ...(found.some((v) => v?.action) && { made: true }) };
  };
  const urls = reader((v) => {
    const url = withoutQuery(cellOf(v));
    return (typeof url === 'string' ? url : url?.[0]) ? [url] : null;
  });
  const spell = (v) => {
    const key = v?.cells?.map(knownCell) ?? (v?.action ? [cellOf(v.action)] : [cellOf(v)]);
    return starts(key[0]) ? key : null;
  };
  return {
    wordOf: reader((v) => (v?.text ? [v.text] : null)),
    keyOf: (file, expr, optionsKey) => reader(spell, (v) => (v?.obj ? member(v, optionsKey, 0) : v?.entry ? member(v, v.optionsKey, 0) : [v]))(file, expr),
    actionOf: reader(spell, (v) => (v?.obj ? member(v, 'type', 0) : [v])),
    methodOf(file, expr, call) {
      steps = 0;
      try {
        const args = argumentsOf(call);
        const found = expr === 'given' ? args.flatMap((a) => a()).flatMap((v) => (v?.obj ? member(v, 'method', 0) : [])) : read(file, expr, args, 0);
        const text = found.find((v) => v?.text)?.text.toUpperCase();
        // what the call leaves out has the default of the function
        return text ?? (saysMethod(expr, call.args) ? '*' : undefined);
      } catch (e) { if (e instanceof TooFar) return '*'; throw e; }
    },
    methodsOf(file, expr) {
      steps = 0;
      try {
        const found = read(file, expr, null, 0);
        return found.every((v) => v?.text) ? [...new Set(found.map((v) => v.text.toUpperCase()))] : ['*'];
      } catch (e) { if (e instanceof TooFar) return ['*']; throw e; }
    },
    urlOf(file, expr, call) {
      const { keys, ...more } = urls(file, expr, call);
      if (!keys) return more;
      // a default beside a variable of the environment says what the variable would
      const written = keys.filter(([url]) => typeof url === 'string' || !url.some((p) => p?.env));
      return { keys: written.length ? written : keys, ...more };
    },
  };
}
