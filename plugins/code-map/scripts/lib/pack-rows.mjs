/**
 * The rows of a pack (pack-schema.mjs) as the rows points and values are read by (point-packs.mjs, values.mjs), and
 * what the packs that hold for a file say together. Pure.
 */

const list = (x) => (x === undefined ? [] : [x].flat());
const escaped = (text) => text.replace(/[$.()]/g, '\\$&');

/** `package/sub#name` → the subpath and the way from what it exports; a `#` with no name after it is part of the way. */
function parsed(way) {
  const [, spec, path] = /^(?:(.+?)#(?=[\w$]))?(.+)$/.exec(way);
  return { spec, path };
}

/** A regex for the callees a list of names may be written as; a `*` is the rest of a name from a capital on. */
const named = (names) => names.map((n) => escaped(n).replace('*', '[A-Z][\\w$]*')).join('|');

/** How a call of a row may be written: a function by its name, or what one returns (`useDispatch()`, as points.mjs calls a
 * name that is given it) or by the member taken out of that; a method on anything or taken out of it. */
function calleeOf(row) {
  // an object of a type, or what a member returns, has whatever name the file gave it
  const calls = [...new Set(list(row.call).map((c) => parsed(c).path.replace(/^[\w$]+\(\)\.(?=[\w$]+$)/, '')).filter((p) => /^[\w$*.]+$|^[\w$]+\(\)$/.test(p)))];
  const whole = [...calls, ...list(row.property), ...list(row.variable)];
  return [...(whole.length ? [`^(${named(whole)})$`] : []), ...(row.method ? [`(^|\\.)(${named(list(row.method))})$`] : [])];
}

/**
 * The ways from what the packages export to what a row is about, as origins.mjs spells them, those of one subpath
 * with it before; and the names a default export may go by. What is reached through a name may be a member of a
 * default export, which no file need call by the name the pack has for it.
 */
function waysOf(row) {
  const calls = list(row.call).map(parsed);
  const spelled = ({ spec, path }) => (spec ? `${spec} ${path}` : path);
  const on = list(row.on).map(parsed).flatMap(({ spec, path }) => ['', '()', '#'].flatMap((as) => list(row.method).map((m) => spelled({ spec, path: `${path}${as}.${m}` }))));
  const spec = (way) => /^\S+ (?=\S)/.exec(way)?.[0] ?? '';
  const ofDefault = [...calls.map(spelled), ...on].filter((w) => /^[\w$]+\./.test(w.slice(spec(w).length))).map((w) => spec(w) + w.slice(spec(w).length).replace(/^[\w$]+/, 'default'));
  return { ways: [...calls.map(spelled), ...on, ...new Set(ofDefault)], defaults: calls.filter((c) => !c.spec && /^[\w$]+$/.test(c.path)).map((c) => c.path) };
}

/** The first word of the keys of a comparison that means the same store whatever the pack. */
const SHARED_SCOPE = { action: 'action', path: 'store' };

/** Where a row finds its key, in the terms of point-packs.mjs. */
function takeOf(row) {
  const { key, optional, selector, named: byName, literal, follow } = row;
  const array = ['cells', 'whole'].includes(row.compare) && !row.each;
  const path = row.compare === 'path' && !selector && !row.property && !row.variable;
  return {
    key, ...(optional && { optional }), ...(selector && { selector }), ...(byName && { named: byName }),
    ...(row.each && { each: list(row.each) }), ...(row.prefix && row.role !== 'read' && { prefix: row.prefix }),
    ...((literal || path) && { literal: true }), ...((follow || path) && { follow: follow ?? true }),
    ...(array && { segments: true }), ...(array && typeof list(key)[0] === 'string' && { options: true }),
    ...(row.compare === 'declaration' && { ref: true }),
  };
}

/**
 * The rows of a pack's `points`. Rows next to each other that differ only in what they are about become one: a call
 * whose origin only another file tells is one point, whichever of them it turns out to be of.
 * @param {object} pack one errorsOf() finds nothing wrong with
 * @returns {object[]} rows as point-packs.mjs has them, with `compare`, `optionsKey`, `at` the places of its rows in `points`,
 *   and `library`: the pack's `name`, its `packages`, the `ways` and `defaults` of the row, `distinct`, and `local` for a
 *   pack of this machine
 */
export function pointRows(pack) {
  const groups = [];
  for (const [at, row] of pack.points.entries()) {
    const { call, method, on, property, variable, ...same } = row;
    const site = property ? 'key' : variable ? 'var' : 'call';
    const id = JSON.stringify([site, Object.entries(same).sort(([a], [b]) => (a < b ? -1 : 1))]);
    if (groups.at(-1)?.id === id) { groups.at(-1).rows.push(row); groups.at(-1).at.push(at); } else groups.push({ id, site, rows: [row], at: [at] });
  }
  return groups.map(({ site, rows, at }, i) => {
    const [row] = rows;
    const callees = rows.flatMap(calleeOf);
    const reached = rows.map(waysOf);
    return {
      rule: `${pack.name}/${i}`, at, langs: ['js'], kind: 'state', role: row.role,
      compare: row.compare, scope: SHARED_SCOPE[row.compare] ?? pack.name, ...((byConvention(row) || row.compare === 'declaration') && { conf: 'inferred' }),
      ...(row.perArgument && { apart: row.perArgument }),
      match: { site, callee: callees.length ? callees.join('|') : '^(?!)' }, take: takeOf(row),
      optionsKey: pack.optionsKey ?? list(row.key).find((k) => typeof k === 'string'),
      library: { name: pack.name, packages: Object.keys(pack.packages), ways: reached.flatMap((r) => r.ways), defaults: reached.flatMap((r) => r.defaults), ...(row.distinct && { distinct: true }), ...(pack.local && { local: true }) },
    };
  });
}
const byConvention = (row) => row.variable !== undefined;

/** The rows of a pack's `values`, each with its packages, the option its library keeps a key under, and for `gives` the row it names. */
function valueRows(pack) {
  const rows = (pack.values ?? []).map((row) => ({ ...row, packages: Object.keys(pack.packages), ...(pack.optionsKey && { optionsKey: pack.optionsKey }) }));
  const named = new Map(rows.map((r) => [r.call, r]));
  for (const r of rows) if (r.gives) r.gives = named.get(r.gives);
  return rows;
}

const mentions = new WeakMap();
/**
 * Whether a file may read otherwise for a pack: it has a name of its rules, or of its packages.
 * @param {object} pack
 * @param {string} text
 */
export function isMentioned(pack, text) {
  if (!mentions.has(pack)) {
    const ways = pack.points.flatMap((r) => [...list(r.call), ...list(r.on)].map((w) => parsed(w).path));
    const names = [...ways.flatMap((w) => w.match(/[\w$*]+/g)), ...pack.points.flatMap((r) => [r.method, r.property, r.variable].flatMap(list))];
    mentions.set(pack, new RegExp([...(names.length ? [`(?<![\\w$])(?:${named([...new Set(names)])})(?![\\w$])`] : []), ...Object.keys(pack.packages).map(escaped)].join('|')));
  }
  return mentions.get(pack).test(text);
}

// --- Packs together ---

/** The package of a specifier: `@a/b/c` → `@a/b`. */
export const packageOf = (spec) => {
  const first = spec.indexOf('/');
  const end = first >= 0 && spec.startsWith('@') ? spec.indexOf('/', first + 1) : first;
  return end < 0 ? spec : spec.slice(0, end);
};

/**
 * What the packs that hold for a file say together.
 * @typedef {object} Rules
 * @property {object[]} rows of points, those of the first pack first
 * @property {Map<string, object>} rowOf rule → its row
 * @property {(spec: string) => boolean} isLibrary whether a specifier is of a library of a pack, whose own source in a repository is no
 *   code of the repository's
 * @property {(name: string, from?: string) => object|undefined} valueOf the row of what a function makes, by its name and, where it is
 *   known, what it is imported from
 * @property {Set<string>} makes the functions with such a row
 * @property {Set<string>} returning the functions whose rows are about what they return
 * @property {(spec: string, member: string) => string|undefined} throughDefault how the rows call a member of the default export of a module
 */

/** @returns {Rules} */
function rulesOf(packs) {
  const rows = packs.flatMap(pointRows);
  const values = packs.flatMap(valueRows);
  const packages = new Set(packs.flatMap((p) => Object.keys(p.packages)));
  const byCall = Map.groupBy(values, (r) => r.call);
  const isLibrary = (spec) => packages.has(packageOf(spec));
  const from = (name, spec) => {
    const found = byCall.get(name) ?? [];
    return found.find((r) => r.packages.includes(packageOf(spec))) ?? (isLibrary(spec) ? undefined : found[0]);
  };
  return {
    rows, isLibrary, rowOf: new Map(rows.map((r) => [r.rule, r])),
    valueOf: (name, spec) => (spec === undefined ? byCall.get(name)?.[0] : from(`${spec}#${name}`, spec) ?? from(name, spec)),
    makes: new Set(byCall.keys()),
    throughDefault: (spec, member) => {
      const of = rows.find((r) => r.library.packages.includes(packageOf(spec)) && r.library.ways.includes(`default.${member}`));
      return of?.library.ways.find((w) => /^[\w$]+\.[\w$]+$/.test(w) && !w.startsWith('default.') && w.endsWith(`.${member}`));
    },
    returning: new Set(rows.flatMap((r) => r.library.ways).flatMap((w) => /^([\w$]+)\(\)$/.exec(w)?.[1] ?? [])),
  };
}

const made = new WeakMap();
/**
 * The rules of packs, worked out once for each choice of them.
 * @param {object[]} packs the same array each time
 * @param {string[]} [names] of those that hold; all when not given
 * @returns {Rules}
 */
export function rulesFor(packs, names) {
  if (!made.has(packs)) made.set(packs, new Map());
  const id = names?.join();
  if (!made.get(packs).has(id)) made.get(packs).set(id, rulesOf(names ? packs.filter((p) => names.includes(p.name)) : packs));
  return made.get(packs).get(id);
}
