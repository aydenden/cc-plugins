/**
 * The rows of a pack (pack-schema.mjs) as the rows points and values are read by (point-packs.mjs, values.mjs). Pure.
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
 * name that is given it); a method on anything or taken out of it. */
function calleeOf(row) {
  // an object of a type, or what a member returns, has whatever name the file gave it
  const calls = list(row.call).map((c) => parsed(c).path).filter((p) => /^[\w$*.]+$|^[\w$]+\(\)$/.test(p));
  const whole = [...calls, ...list(row.property), ...list(row.variable)];
  return [...(whole.length ? [`^(${named(whole)})$`] : []), ...(row.method ? [`(^|\\.)(${named(list(row.method))})$`] : [])];
}

/**
 * The ways from what the packages export to what a row is about, as origins.mjs spells them, those of one subpath
 * with it before; and the names a default export may go by.
 */
function waysOf(row) {
  const calls = list(row.call).map(parsed);
  const spelled = ({ spec, path }) => (spec ? `${spec} ${path}` : path);
  const on = list(row.on).map(parsed).flatMap(({ spec, path }) => ['', '()', '#'].flatMap((as) => list(row.method).map((m) => spelled({ spec, path: `${path}${as}.${m}` }))));
  return { ways: [...calls.map(spelled), ...on], defaults: calls.filter((c) => !c.spec && /^[\w$]+$/.test(c.path)).map((c) => c.path) };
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
 * @returns {object[]} rows as point-packs.mjs has them, with `compare`, `optionsKey` and `library`: the pack's `name`, its
 *   `packages`, the `ways` and `defaults` of the row, and `distinct`
 */
export function pointRows(pack) {
  const groups = [];
  for (const row of pack.points) {
    const { call, method, on, property, variable, ...same } = row;
    const site = property ? 'key' : variable ? 'var' : 'call';
    const id = JSON.stringify([site, Object.entries(same).sort(([a], [b]) => (a < b ? -1 : 1))]);
    if (groups.at(-1)?.id === id) groups.at(-1).rows.push(row);
    else groups.push({ id, site, rows: [row] });
  }
  return groups.map(({ site, rows }, i) => {
    const [row] = rows;
    const callees = rows.flatMap(calleeOf);
    const reached = rows.map(waysOf);
    return {
      rule: `${pack.name}/${i}`, langs: ['js'], kind: 'state', role: row.role,
      compare: row.compare, scope: SHARED_SCOPE[row.compare] ?? pack.name, ...((byConvention(row) || row.compare === 'declaration') && { conf: 'inferred' }),
      ...(row.perArgument && { apart: row.perArgument }),
      match: { site, callee: callees.length ? callees.join('|') : '^(?!)' }, take: takeOf(row),
      optionsKey: pack.optionsKey ?? list(row.key).find((k) => typeof k === 'string'),
      library: { name: pack.name, packages: Object.keys(pack.packages), ways: reached.flatMap((r) => r.ways), defaults: reached.flatMap((r) => r.defaults), ...(row.distinct && { distinct: true }) },
    };
  });
}
const byConvention = (row) => row.variable !== undefined;

/** The rows of a pack's `values`, each with the option its library keeps a key under. */
export const valueRows = (pack) => (pack.values ?? []).map((row) => ({ ...row, ...(pack.optionsKey && { optionsKey: pack.optionsKey }) }));
