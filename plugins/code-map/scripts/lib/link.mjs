/**
 * Integration links — the joins an import graph cannot see: an HTTP call to the route serving it,
 * an event to its listeners, a table two files map, a state key to its readers.
 *
 * Points come from each file (facts.mjs); this module joins them across files. It is pure: the
 * environment values a key needs are passed in.
 */

import { NAMES_ID } from './exprs.mjs';
import { ANY_CASE, INNER } from './point-packs.mjs';
import { compareSchemas } from './schemas.mjs';

/**
 * @typedef {{lit: string}|{param: string}|{ref: string, name: string}|{env: string}} Part
 * @typedef {object} Point
 * @property {'http'|'rpc'|'event'|'table'|'state'} kind
 * @property {string} role which end of the join: a call or the route serving it, and so on (KINDS); `escape` for what may hide some of the
 *   kind, `noted` for a call known to be one that cannot be read
 * @property {Part[]} parts the key as written, in pieces
 * @property {import('./exprs.mjs').Expr} [key] what of the key is to be followed to other files; parts holds the rest
 * @property {true} [maybe] a call that is none of its kind unless its key turns out to be a URL
 * @property {{of: import('./origins.mjs').Origin, call: string, or?: object[]}} [origin] what is called, by the name `call`, where other files
 *   are to tell whether it is of the library of its rule, or nothing does; or: the points it is instead where they say it is of another
 * @property {import('./urls.mjs').Wraps} [wraps] a request's: what the function around it sends of what it is given
 * @property {string} [method] HTTP method; `*` for any
 * @property {import('./exprs.mjs').Expr} [methodKey] the method, to be followed to other files
 * @property {string} file
 * @property {number} line
 * @property {'fact'|'inferred'} conf fact when the key is written out, inferred when a convention supplies it
 * @property {string} rule the pattern that found it
 * @property {string} [id] the name by which the points under it and its mounts find it — a prefix's, or a write's that is one too
 * @property {string} [base] id of the prefix the point sits under
 * @property {string} [onto] a mount's: id of the prefix it mounts
 * @property {string} [fn] the method of a controller action, for `[action]` in the route of its class
 * @property {true} [handed] what it is registered on is a group handed in, whose prefix the file does not say
 * @property {true} [ambiguous] a mount's: its name may mean another router as well
 * @property {true} [mounted] a prefix that is reached only through its mounts — a router
 * @property {'cells'|'whole'|'path'|'action'|'declaration'} [compare] a state key's: how it is compared (pack-schema.mjs)
 * @property {'prefix'} [match] a state write that reaches every key under its own
 * @property {Part[]} [schema] the database schema a table mapping names or falls into
 * @property {string} [entity] a table mapping's class, whose explicit table name overrides a convention
 */

/**
 * Events a runtime fires on its own objects — Node streams, sockets, child processes, workers,
 * the process, and the names Socket.IO reserves. Every emitter of its kind has them, so the same
 * name in two files says nothing about one talking to the other.
 */
const RUNTIME_EVENTS = new Set([
  'beforeExit', 'close', 'connect', 'connect_error', 'connection', 'data', 'disconnect', 'disconnecting', 'drain',
  'end', 'error', 'exit', 'finish', 'listening', 'message', 'newListener', 'online', 'pause', 'pipe', 'readable',
  'removeListener', 'resume', 'SIGHUP', 'SIGINT', 'SIGTERM', 'spawn', 'timeout', 'uncaughtException',
  'unhandledRejection', 'unpipe', 'warning',
]);

/**
 * The kinds, fixed: the end a link starts from, the end it reaches, and how keys compare —
 * `path` by URL segments and method, `name` whole, `keys` by segments with prefix writes.
 * A kind whose ends are one role joins its points with each other. `single`: a call is served by
 * one handler, so several candidates are a tie the reader must settle. `local`: names that never
 * join across files. `inApp`: keys of a store in the memory of one app, so an equal key in another
 * app is another key.
 */
const KINDS = {
  http: { roles: ['call', 'serve'], match: 'path', single: true },
  rpc: { roles: ['call', 'serve'], match: 'name', single: true },
  event: { roles: ['emit', 'on'], match: 'name', local: RUNTIME_EVENTS },
  // database identifiers compare without case on the common engines' defaults
  table: { roles: ['map', 'map'], match: 'name', fold: true },
  state: { roles: ['write', 'read'], match: 'keys', inApp: true },
};

/** The kind of a link to an injected class: it joins types, not keys, so di.mjs makes it. */
export const DI_KIND = 'di';

/** The link kinds, as `--kinds` names them. */
export const LINK_KINDS = [...Object.keys(KINDS), DI_KIND];

/** A file a test runner starts, which no other file imports: what it keeps in memory is its own. */
const TEST_ENTRY = /[._-](test|spec)\.[cm]?[jt]sx?$/;

/** Whether a write in the memory of an app may be seen where it is read; one without a key means all there is where it runs. */
function sharesMemory(write, read) {
  if (write.p.file === read.p.file) return true;
  const tests = [write, read].filter((e) => TEST_ENTRY.test(e.p.file)).length;
  return tests < (write.p.match === 'prefix' && write.segments.length === 1 ? 1 : 2);
}

const CONF = ['inferred', 'fact'];
const weaker = (a, b) => CONF[Math.min(CONF.indexOf(a), CONF.indexOf(b))];

// --- Keys ---

// stands for a substituted value inside the text of a key while it is cut into segments
const HOLE = '\u0001';
// the same where the value is known to be an object, or an id: neither is ever the other
const HOLE_OBJECT = '\u0002';
const HOLE_ID = '\u0003';
const KNOWN_HOLE = /[\u0002\u0003]/g;
const holeOf = (name) => (name.startsWith('{') ? HOLE_OBJECT : NAMES_ID.test(name.split('.').pop()) ? HOLE_ID : HOLE);

// one spelling per segment meaning across routers: `{id}` `:id` `[id]` `${id}`, catch-alls, groups
function segmentOf(s) {
  if (s.includes(HOLE)) return ':param';
  if (/^\(.*\)$/.test(s)) return null; // a route group names no URL segment
  if (/^\[\[\.\.\..+\]\]$/.test(s) || /^\{\*\*?[^}]*\?\}$/.test(s)) return ':rest?';
  if (/^\[\.\.\..+\]$/.test(s) || /^\{\*\*?[^}]*\}$/.test(s) || s === '*') return ':rest';
  if (/^\[\[[^\]]+\]\]$/.test(s) || /^\{[^}]*\?\}$/.test(s) || /^:\w+\?$/.test(s)) return ':param?';
  if (/^\[[^\]]+\]$/.test(s) || /^\{[^}]*\}$/.test(s) || /^:\w+$/.test(s)) return ':param';
  if (/\{[^}]+\}/.test(s)) return ':param'; // text and a variable in one segment: `v{version}`, `{id}.json`
  return s;
}

/**
 * Whether a URL is written with the host of another service: a domain in so many letters. A name
 * without a dot, a private address, a domain kept for examples and what only the run knows may be a server
 * of the repository.
 */
function elsewhere(url) {
  const host = /^[a-z][\w+.-]*:\/\/([^/?#]*)/i.exec(url)?.[1].split('@').pop().replace(/:[^:]*$/, '');
  return Boolean(host) && /(^|\.)[a-z\d-]+\.[a-z]{2,}$/i.test(host.split(HOLE).pop()) && !/(\.(local|localhost|internal|test)|(^|\.)example\.(com|org|net))$/i.test(host);
}

/** A server on this machine at a port only the run knows; asked by a test, it is one the test started. */
const STARTED_HERE = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]):\u0001/i;

/**
 * The segments of a path key, normalized; an origin, `/` and `~/` alone or doubled slashes add none.
 * @param {string} text
 */
function segmentsOf(text) {
  return text.replace(/^[a-z][\w+.-]*:\/\/[^/]*/i, '').replace(/^~/, '')
    .split('/').filter(Boolean).map(segmentOf).filter(Boolean);
}

/**
 * The segments of a call's path without the value right after the text of its last one, which may be a query
 * string: `/folders/count${query}`. Null where the path does not end so.
 */
function withoutTail(text) {
  const head = text.replace(/\u0001+$/, '');
  if (head === text || head.endsWith('/')) return null;
  const segments = segmentsOf(head);
  return segments.length && !segments.at(-1).startsWith(':') ? segments : null;
}

/** The cell of an array key: a value alone keeps what is known of it, slashes in it part no cells. */
function cellSegment(cell) {
  if (cell === HOLE_OBJECT || cell === HOLE_ID) return cell;
  return cell.replace(KNOWN_HOLE, HOLE).split(INNER).map((s) => s && segmentOf(s)).join(INNER);
}

/** The segments of a state key; of one compared whole, with the text around a value kept. */
function keySegments(text, compare) {
  if (compare === 'cells') return text.split('/').filter(Boolean).map(cellSegment);
  const plain = text.replace(KNOWN_HOLE, HOLE).replaceAll(INNER, '/');
  return compare === 'whole' ? plain.split('/').filter(Boolean).map((s) => s.replaceAll(HOLE, ':param')) : segmentsOf(plain);
}

const isHole = (s) => s === ':param' || s === HOLE_OBJECT || s === HOLE_ID;
/** Whether two cells may be equal: one value not known is as good as another, but for an object and an id. */
const sameCell = (a, b) => a === b || (isHole(a) && isHole(b) && (a === ':param' || b === ':param'));
const spelledKey = (segments) => segments.map((s) => (isHole(s) ? ':param' : s)).join('/').replaceAll(INNER, '/').replace(/\/{2,}/g, '/');

// --- Writes nothing reads ---

/** The comparisons whose keys are written where they are used: an action or a store path is also handled in ways not read here. */
const WRITTEN_KEYS = new Set(['cells', 'whole']);

const PIECES = /:param|\u0002|\u0003|[^]/g;
/** Whether two segments may be one text, any value not known standing for any text. */
function mayEqual(a, b) {
  if (a === b || isHole(a) || isHole(b)) return true;
  const [x, y] = [a.match(PIECES) ?? [], b.match(PIECES) ?? []];
  if (!x.some(isHole) && !y.some(isHole)) return false;
  // row[j]: whether what is left of x from i on may be what is left of y from j on
  let row = Array.from({ length: y.length + 1 }, (_, j) => y.slice(j).every(isHole));
  for (let i = x.length - 1; i >= 0; i--) {
    const next = Array(y.length + 1);
    for (let j = y.length; j >= 0; j--) {
      if (isHole(x[i])) next[j] = row[j] || (j < y.length && next[j + 1]);
      else if (j < y.length && isHole(y[j])) next[j] = next[j + 1] || row[j];
      else next[j] = j < y.length && x[i] === y[j] && row[j + 1];
    }
    row = next;
  }
  return row[0];
}

/**
 * The state writes whose key no read of the app has, whatever the values not known are. A looser comparison than the
 * links': a read that only may have the key makes no link, and yet the write is not said to be unheard. A read
 * whose key could not be read is in `unresolved`, and may be the one missing.
 */
function unheardOf(writes, reads, sameApp) {
  const heard = reads.filter((r) => !TEST_ENTRY.test(r.p.file));
  const unheard = new Map();
  const known = new Set();
  // the first segment is the library's own: a write with no more reaches all there is
  const asked = writes.filter(({ p, segments }) => !TEST_ENTRY.test(p.file) && WRITTEN_KEYS.has(p.compare) && segments.length > 1);
  for (const { p, segments } of asked) {
    if (known.has(p)) continue;
    const n = segments.length;
    const hears = ({ p: r, segments: key }) => r.compare === p.compare && (p.match === 'prefix' ? key.length >= n : key.length === n)
      && segments.every((s, i) => mayEqual(s, key[i])) && sameApp(p.file, r.file);
    if (heard.some(hears)) { known.add(p); unheard.delete(p); } else unheard.set(p, { point: p, key: spelledKey(segments) });
  }
  return { unheard: [...unheard.values()], written: new Set(asked.map((e) => spelledKey(e.segments))).size };
}

/**
 * Spell keys out: every prefix a point sits under — an instance base, a class route, a router and
 * each place it is mounted — joined to its own parts.
 * @returns {(p: Point) => {texts: string[], why?: string, tie?: boolean}} tie: a mount on the way may mean another router
 */
function speller(points, env) {
  // any point naming an id prefixes the points based on it — an async thunk is a write and a prefix
  const prefixes = new Map(points.filter((p) => p.id).map((p) => [p.id, p]));
  const mounts = new Map();
  for (const m of points) {
    if (m.role !== 'mount') continue;
    if (!mounts.has(m.onto)) mounts.set(m.onto, []);
    mounts.get(m.onto).push(m);
  }
  const own = (parts) => {
    let text = '';
    for (const p of parts) {
      if ('lit' in p) text += p.lit;
      else if ('param' in p) text += holeOf(p.param);
      else if ('env' in p) {
        if (env[p.env] === undefined) return { why: 'env-missing' };
        // the environment says which server the repository talks to, so its host is no other service
        text += text ? env[p.env] : env[p.env].replace(/^[a-z][\w+.-]*:\/\/[^/]*/i, '');
      } else return { why: 'dynamic-key' };
    }
    return { texts: [text] };
  };
  const join = (heads, tails) => heads.flatMap((h) => tails.map((t) => (h && t ? `${h}/${t}` : h || t)));
  // a prefix can sit under itself only through a mistake; the cycle ends the walk
  const under = (p, seen) => (p.base ? prefixOf(p.base, seen) : { texts: [''] });
  const prefixOf = (id, seen = new Set()) => {
    const pre = prefixes.get(id);
    if (!pre || seen.has(id)) return { why: 'base-unknown' };
    const next = new Set(seen).add(id);
    const mine = own(pre.parts);
    if (mine.why) return mine;
    const ms = mounts.get(id) ?? [];
    if (!ms.length && pre.mounted) return { why: 'base-unknown' };
    const heads = [];
    let why;
    let tie = false;
    for (const m of ms.length ? ms : [pre]) {
      const above = under(m, next);
      const at = m === pre ? { texts: [''] } : own(m.parts);
      if (above.why || at.why) why ??= above.why ?? at.why;
      else {
        heads.push(...join(above.texts, at.texts));
        tie ||= Boolean(m.ambiguous || above.tie);
      }
    }
    return heads.length ? { texts: join(heads, mine.texts), tie } : { why };
  };
  return (p) => {
    const above = under(p, new Set());
    if (above.why) return above;
    const mine = own(p.parts);
    if (mine.why) return mine;
    const texts = join(above.texts, mine.texts);
    return { texts: p.kind === 'state' ? texts : texts.map((t) => t.replace(KNOWN_HOLE, HOLE)), tie: above.tie };
  };
}

const lower = (segments) => segments.map((s) => s.toLowerCase());
const methodOf = (p) => (p.method ?? '*').toUpperCase();
const keyText = (method, segments) => `${method} /${segments.join('/')}`;

/**
 * Whether a call's segments reach a route's: `exact` when they are spelled the same once
 * normalized, `fill` when a literal of the call stands where the route takes a parameter.
 * @returns {'exact'|'fill'|null}
 */
function reach(call, route, i = 0, j = 0, filled = false) {
  if (j === route.length) return i === call.length ? (filled ? 'fill' : 'exact') : null;
  const r = route[j];
  if (r === ':rest' || r === ':rest?') {
    const min = r === ':rest' ? 1 : 0;
    for (let k = call.length; k >= i + min; k--) {
      const got = reach(call, route, k, j + 1, filled || call.slice(i, k).some((s) => s !== ':param'));
      if (got) return got;
    }
    return null;
  }
  if (r === ':param?') return reach(call, route, i, j + 1, filled) ?? (i < call.length ? reach(call, [':param', ...route.slice(j + 1)], i, 0, filled) : null);
  if (i === call.length) return null;
  const c = call[i];
  if (c === r) return reach(call, route, i + 1, j + 1, filled);
  if (r === ':param' && c !== ':param') return reach(call, route, i + 1, j + 1, true);
  return null;
}

/**
 * @typedef {{kind: string, library: string, call: string, count: number, file: string, line: number}} Unsure calls of one name that may be
 *   of a library though nothing says so, with the first of them
 */

/**
 * Join points across files.
 * @param {Point[]} points
 * @param {{env?: Record<string, string>, unread?: Array<{file: string, kinds: string[]}>, unsure?: Unsure[], sameApp?: (a: string, b: string) => boolean}} [opts]
 *   sameApp: whether two files may run in one app
 * @returns {{links: Array<{from: Point, to: Point, kind: string, key: string, conf: string}>, unresolved: Array<{point: Point, why: string}>,
 *   unheard: Array<{point: Point, key: string}>, written: number}} unheard: state writes no read was found for, of so many keys written
 */
export function link(points, { env = {}, unread = [], unsure = [], sameApp = () => true } = {}) {
  const links = [];
  const unresolved = [];
  let ears = {};
  const spell = speller(points, env);
  const named = explicitTables(points, spell);
  for (const [kind, { roles: [source, sink], match, fold, single, local, inApp }] of Object.entries(KINDS)) {
    // each end with every way its key is spelled; an end that cannot be spelled joins nothing
    const endsOf = (role) => points.filter((p) => p.kind === kind && p.role === role).flatMap((p) => {
      const over = p.entity !== undefined && p.conf !== 'fact' && kind === 'table' ? named.get(p.entity) : null;
      const { texts: spelled, why, tie } = over ? { texts: [over.text] } : spell(p);
      // a route has no query string, and may write `?` after a parameter
      const texts = match === 'path' && role === source ? spelled?.filter((t) => !elsewhere(t)).map((t) => t.replace(/[?#][^]*$/, '')) : spelled;
      if (texts && !texts.length) return [];
      if (texts && local && texts.every((t) => local.has(t))) return [];
      const dynamic = match === 'name' && texts?.some((t) => t.includes(HOLE));
      const ends = texts?.map((t) => [t, match === 'name' ? null : match === 'keys' ? keySegments(t, p.compare) : segmentsOf(t)]).map(([t, segments]) => ({
        p, tie, conf: over ? over.conf : p.conf, schema: over ? over.schema : p.schema, method: methodOf(p),
        text: fold ? t.toLowerCase() : t,
        segments, anyCase: ANY_CASE.has(p.rule), ...(match === 'path' && TEST_ENTRY.test(p.file) && STARTED_HERE.test(t) && { own: true }), ...(match === 'path' && { short: role === source ? withoutTail(t) : null, ...(role === sink && { low: lower(segments) }) }),
      }));
      // a path of parameters alone reaches every call of its length: its prefix was not found
      const bare = match === 'path' && ends?.every((e) => e.segments.every((s) => s.startsWith(':')));
      // unless a route is spelled like the text before its last value, which is known once the routes are
      if (bare && !why && ends.some((e) => e.short)) {
        ends.forEach((e) => { e.bare = true; });
        return ends;
      }
      if (why || dynamic || bare) {
        unresolved.push({ point: p, why: why ?? (dynamic ? 'dynamic-key' : 'no-literal') });
        return [];
      }
      return ends;
    });
    const starts = endsOf(source);
    const goals = source === sink ? starts : endsOf(sink);
    // a line may write one key in several ways, each a point of its own: what they reach is one link
    const made = new Map();
    const bare = new Set(starts.filter((s) => s.bare).map((s) => s.p));
    for (const s of starts) {
      const met = meet(match, s, s.own ? goals.filter((g) => sameApp(s.p.file, g.p.file)) : goals);
      if (met.length) bare.delete(s.p);
      const tie = single && new Set(met.map((m) => m.to.p.file)).size > 1;
      for (const { to, key } of met) {
        const [from, end] = [s, to];
        if (source === sink && from.p.file >= end.p.file) continue; // each pair once, never a file with itself
        // heard from one emitter and passed on by another: the line does not hear itself
        if (kind === 'event' && from.p.file === end.p.file && from.p.line === end.p.line) continue;
        // a call that reads and writes makes one point of each, and tells nothing to itself
        if (kind === 'state' && from.p.rule === end.p.rule && from.p.file === end.p.file && from.p.line === end.p.line) continue;
        if (inApp && !(sharesMemory(from, end) && sameApp(from.p.file, end.p.file))) continue;
        const schemas = compareSchemas(from.schema, end.schema);
        if (schemas === 'apart') continue;
        const conf = schemas === 'unsure' ? 'inferred' : weaker(from.conf, end.conf);
        const id = [from.p.file, from.p.line, end.p.file, end.p.line, key].join('\0');
        const same = made.get(id);
        if (same) {
          if (conf === 'fact') same.conf = conf;
          continue;
        }
        const one = { from: from.p, to: end.p, kind, key, conf, ...((tie || end.tie) && { ambiguous: true }) };
        made.set(id, one);
        links.push(one);
      }
    }
    for (const point of bare) unresolved.push({ point, why: 'no-literal' });
    if (inApp) ears = unheardOf(starts, goals, sameApp);
  }
  for (const point of points) if (point.role === 'noted') unresolved.push({ point, why: 'noted' });
  return { links, unresolved, ...ears, coverage: coverageOf(points, unresolved, unread, unsure) };
}

/**
 * Whether each kind's absences can be trusted: a missing link is evidence only when every file
 * that could hold the kind was read, every key spelled out and no escape — raw SQL, reflection, a
 * dynamic dispatch — or call of unknown origin seen. A link's uncertainty does not stop the claim; a gap does.
 */
function coverageOf(points, unresolved, unread, unsure) {
  const coverage = {};
  for (const kind of Object.keys(KINDS)) {
    const gaps = [
      ...unread.filter((u) => u.kinds.includes(kind)).map((u) => ({ file: u.file, why: 'unread' })),
      ...unresolved.filter((u) => u.point.kind === kind).map((u) => ({ file: u.point.file, why: u.why })),
      ...unsure.filter((u) => u.kind === kind).map((u) => ({ file: u.file, why: 'unknown-origin', what: u.call, count: u.count })),
      ...points.filter((p) => p.kind === kind && p.role === 'escape')
        .map((p) => ({ file: p.file, why: 'escape', what: p.parts.map((x) => x.lit ?? '').join('') })),
    ].sort((a, b) => a.file.localeCompare(b.file) || a.why.localeCompare(b.why));
    coverage[kind] = { complete: !gaps.length, gaps };
  }
  return coverage;
}

/** How much of a route is written out, segment by segment: of two a router takes the first in order. */
const openness = (route) => route.map((s) => (s.startsWith(':rest') ? 3 : s === ':param?' ? 2 : s === ':param' ? 1 : 0)).join('');

/** The routes a router would choose among those that take a call. */
function closest(goals) {
  const least = goals.map((g) => openness(g.segments)).sort()[0];
  return goals.filter((g) => openness(g.segments) === least);
}

/** The ends a start reaches, by the kind's comparison, with the key each link carries. */
function meet(match, s, goals) {
  if (match === 'name') return goals.filter((g) => g.text === s.text).map((to) => ({ to, key: s.text }));
  if (match === 'keys') {
    const n = s.segments.length;
    const under = s.p.match === 'prefix';
    return goals.filter(({ segments }) => (under ? segments.length >= n : segments.length === n) && s.segments.every((x, i) => sameCell(segments[i], x))).map((to) => ({ to, key: spelledKey(to.segments) }));
  }
  const served = goals.filter((g) => s.method === '*' || g.method === '*' || s.method === g.method);
  const spelled = s.short ? routesOf(s.short, served.filter((g) => endsAs(g, s.short.at(-1)))) : [];
  return (spelled.length || s.bare ? spelled : routesOf(s.segments, served)).map((to) => ({ to, key: keyText(to.method, to.segments) }));
}

/** Whether the last segment of a route is written as this text. */
const endsAs = (route, text) => (route.anyCase ? route.low.at(-1) === text.toLowerCase() : route.segments.at(-1) === text);

/** The routes that take a path: those spelled the same, or else the ones a router would choose. */
function routesOf(segments, goals) {
  const found = { exact: [], fill: [] };
  const low = lower(segments);
  for (const g of goals) {
    const how = g.anyCase ? reach(low, g.low) : reach(segments, g.segments);
    if (how) found[how].push(g);
  }
  return found.exact.length ? found.exact : closest(found.fill);
}

/** Each entity's table name where a file writes it out: it overrides a name a convention gives. */
function explicitTables(points, spell) {
  const named = new Map();
  for (const p of points) {
    if (p.kind !== 'table' || p.entity === undefined || p.conf !== 'fact') continue;
    const { texts } = spell(p);
    if (texts?.length === 1) named.set(p.entity, { text: texts[0], conf: p.conf, schema: p.schema });
  }
  return named;
}
