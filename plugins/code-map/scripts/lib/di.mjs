/**
 * Dependency injection links — from a file that asks for a type to the file of the class it is
 * handed. Pure: what each file says comes from injections.mjs, and the caller finds the file a name
 * means, by the rules its import edges are drawn by.
 */

import { DI_KIND } from './link.mjs';

const keyOf = ({ file, name }) => `${file}\0${name}`;
const push = (map, key, value) => (map.get(key) ?? map.set(key, new Set()).get(key)).add(value);

/**
 * Join what is asked for with what is registered. A class read from a registration is a fact; only
 * where there is none do the classes extending the type stand in, as inferred. Classes in several
 * files are candidates, each marked ambiguous.
 * @param {Array<{file: string} & import('./injections.mjs').Injections>} units
 * @param {(file: string, ref: string) => {file: string, name: string}|null} find what a type name
 *   written in a file means; null outside the repo
 * @param {{unread?: string[], reaches?: (from: string, to: string) => boolean}} [opts] unread: files
 *   that may ask or register but were not read; reaches: whether a file can be handed a class of another
 * @returns {{links: Array<{from: Site, to: Site, kind: string, key: string, conf: 'fact'|'inferred', ambiguous?: true}>,
 *   unresolved: Array<{point: Site & {kind: string, key: string, of: string}, why: 'no-binding'|'no-class'}>,
 *   unasked: Array<Site & {name: string}>, coverage: {complete: boolean, gaps: Array<{file: string, why: string}>}}}
 *   shaped as link() gives them; `of` is the file declaring the type asked for, and unasked the
 *   registered implementations no file was found to ask for
 * @typedef {{file: string, line: number}} Site
 */
export function pairInjections(units, find, { unread = [], reaches = () => true } = {}) {
  const types = new Map(units.flatMap((u) => u.types.map((t) => [keyOf({ file: u.file, name: t.name }), { ...t, file: u.file }])));
  const typeAt = (file, ref) => {
    const at = find(file, ref);
    // a type in a file no reader of injections took: known to be asked for, and nothing else
    return at && (types.get(keyOf(at)) ?? { ...at, line: 1, abstract: true });
  };

  const above = new Map(); // type → itself and everything it extends or implements
  const reach = (t, seen = new Set()) => {
    if (seen.has(t)) return seen;
    seen.add(t);
    for (const s of t.supers ?? []) { const up = typeAt(t.file, s); if (up) reach(up, seen); }
    return seen;
  };
  const upwards = (t) => above.get(t) ?? above.set(t, reach(t)).get(t);
  // an annotation of the repo may carry the framework's
  const isBean = (t, seen = new Set()) => {
    if (t.bean) return true;
    if (seen.has(t)) return false;
    seen.add(t);
    return (t.anns ?? []).some((a) => { const ann = typeAt(t.file, a); return Boolean(ann) && isBean(ann, seen); });
  };

  const registered = new Map(); // type → the registered classes that are one
  const under = new Map(); // type → the classes that are one, registered or not
  const opaque = new Map(); // type → the files registering one without writing its class
  const register = (c) => { for (const t of upwards(c)) push(registered, keyOf(t), c); };
  for (const t of types.values()) {
    if (t.abstract) continue;
    for (const up of upwards(t)) push(under, keyOf(up), t);
    if (isBean(t)) register(t);
  }
  for (const { file, gives } of units) {
    for (const { makes, returns } of gives) {
      const made = makes.map((m) => typeAt(file, m)).filter((t) => t && !t.abstract);
      const back = returns && !made.length ? typeAt(file, returns) : null;
      if (back?.abstract) for (const t of upwards(back)) push(opaque, keyOf(t), file);
      for (const c of back && !back.abstract ? [back] : made) register(c);
    }
  }

  const links = new Map();
  const unresolved = new Map();
  const asked = new Set();
  for (const { file, wants } of units) {
    for (const { type, line, by } of wants) {
      if (by && !isBean(types.get(keyOf({ file, name: by })))) continue;
      const wanted = typeAt(file, type);
      if (!wanted) continue;
      const seen = (map) => [...map.get(keyOf(wanted)) ?? []].filter((c) => reaches(file, c.file));
      const facts = seen(registered);
      const found = facts.length ? facts : seen(under);
      const from = { file, line };
      if (!found.length) {
        const why = [...opaque.get(keyOf(wanted)) ?? []].some((f) => reaches(file, f)) ? 'no-class' : 'no-binding';
        const id = `${file}\0${keyOf(wanted)}`;
        if (!unresolved.has(id)) unresolved.set(id, { point: { ...from, kind: DI_KIND, key: wanted.name, of: wanted.file }, why });
      }
      const tie = new Set(found.map((c) => c.file)).size > 1;
      for (const c of found) {
        asked.add(c);
        // in the file of the type asked for, the reference to the type joins them already
        if (c.file === file || c.file === wanted.file) continue;
        const id = `${file}\0${keyOf(wanted)}\0${c.file}`;
        if (links.has(id)) continue;
        links.set(id, { from, to: { file: c.file, line: c.line }, kind: DI_KIND, key: wanted.name, conf: facts.length ? 'fact' : 'inferred', ...(tie && { ambiguous: true }) });
      }
    }
  }
  const gaps = [...unread.map((file) => ({ file, why: 'unread' })), ...[...unresolved.values()].map((u) => ({ file: u.point.file, why: u.why }))]
    .sort((a, b) => a.file.localeCompare(b.file) || a.why.localeCompare(b.why));
  return {
    links: [...links.values()], unresolved: [...unresolved.values()],
    unasked: [...new Set([...registered.values()].flatMap((s) => [...s]))].filter((c) => c.supers && !asked.has(c)).map(({ file, line, name }) => ({ file, line, name })),
    coverage: { complete: !gaps.length, gaps },
  };
}
