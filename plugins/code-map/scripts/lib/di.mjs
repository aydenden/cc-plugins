/**
 * Dependency injection links — from a file that asks for a type to the file of the class it is
 * handed. Pure: what each file says comes from injections.mjs, and the caller finds the file a name
 * means, by the rules its import edges are drawn by.
 */

import { DI_KIND } from './link.mjs';

const keyOf = ({ file, name }) => `${file}\0${name}`;
const bare = (name) => name.replace(/`\d+$/, '');
const push = (map, key, value) => (map.get(key) ?? map.set(key, new Set()).get(key)).add(value);

/**
 * Every declared type by file and name. The parts of a partial type are one record under each of
 * their keys, standing in the file of its constructor, else of the first part naming a base.
 */
function typesOf(units) {
  const types = new Map();
  const partial = new Map();
  for (const { file, space, types: own } of units) {
    for (const t of own) {
      const at = { ...t, file, ups: (t.supers ?? []).map((ref) => ({ file, ref })) };
      types.set(keyOf(at), at);
      if (!t.partial) continue;
      const id = `${space}\0${t.name}`;
      (partial.get(id) ?? partial.set(id, []).get(id)).push(at);
    }
  }
  for (const parts of partial.values()) {
    const home = parts.find((p) => p.built) ?? parts.find((p) => p.ups.length) ?? parts[0];
    const some = (key) => parts.some((p) => p[key]) && { [key]: true };
    const whole = { ...home, ups: parts.flatMap((p) => p.ups), ...some('abstract'), ...some('activated') };
    for (const at of parts) types.set(keyOf(at), whole);
  }
  return types;
}

/**
 * Join what is asked for with what is registered. A class read from a registration is a fact; only
 * where there is none do the classes extending the type stand in, as inferred. Classes in several
 * files are candidates, each marked ambiguous.
 * @param {Array<{file: string, space?: string} & import('./injections.mjs').Injections>} units
 *   space: the namespace of the file, which tells partial types of one name apart
 * @param {(file: string, ref: string) => {file: string, name: string, files?: string[]}|null} find what
 *   a type name written in a file means, less the count of its type parameters; null outside the repo.
 *   `files`: every file declaring the name, where several do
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
  const types = typesOf(units);
  const typeAt = (file, ref) => {
    const at = find(file, bare(ref));
    if (!at) return null;
    const count = ref.slice(bare(ref).length);
    for (const f of at.files ?? [at.file]) {
      const t = types.get(keyOf({ file: f, name: at.name + count }));
      if (t) return t;
    }
    // a type in a file no reader of injections took: known to be asked for, and nothing else
    return types.get(keyOf(at)) ?? { file: at.file, name: at.name, line: 1, abstract: true };
  };

  const above = new Map(); // type → itself and everything it extends or implements
  const reach = (t, seen = new Set()) => {
    if (seen.has(t)) return seen;
    seen.add(t);
    for (const { file, ref } of t.ups ?? []) { const up = typeAt(file, ref); if (up) reach(up, seen); }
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
  const offered = new Set(); // the classes registered as something other than themselves alone
  const made = new Set(); // the classes a registration by call has the container make
  const register = (c) => { offered.add(c); for (const t of upwards(c)) push(registered, keyOf(t), c); };
  /** One registered for the type written and no other; false when no class of the repo is behind it. */
  const registerAs = (service, classes) => {
    for (const c of classes) {
      made.add(c);
      if (service !== c) offered.add(c);
      if (service) push(registered, keyOf(service), c);
    }
    return classes.length > 0;
  };
  for (const t of new Set(types.values())) {
    if (t.abstract) continue;
    for (const up of upwards(t)) push(under, keyOf(up), t);
    if (isBean(t)) register(t);
  }
  for (const { file, gives } of units) {
    for (const { makes, returns, as } of gives) {
      const written = makes.map((m) => typeAt(file, m)).filter((t) => t && !t.abstract);
      if (as) {
        const service = typeAt(file, as);
        const classes = written.length || !service || service.abstract ? written : [service];
        if (!registerAs(service, classes) && service) push(opaque, keyOf(service), file);
        continue;
      }
      const back = returns && !written.length ? typeAt(file, returns) : null;
      if (back?.abstract) for (const t of upwards(back)) push(opaque, keyOf(t), file);
      for (const c of back && !back.abstract ? [back] : written) register(c);
    }
  }

  const links = new Map();
  const unresolved = new Map();
  const asked = new Set();
  for (const { file, wants } of units) {
    for (const { type, line, by, ifGiven } of wants) {
      const asker = by && types.get(keyOf({ file, name: by }));
      const injected = asker ? asker.activated || made.has(asker) || isBean(asker) : !ifGiven;
      if (!injected && !ifGiven) continue;
      const wanted = typeAt(file, type);
      if (!wanted) continue;
      if (!injected && !registered.has(keyOf(wanted)) && !opaque.has(keyOf(wanted))) continue;
      const seen = (map) => [...map.get(keyOf(wanted)) ?? []].filter((c) => reaches(file, c.file));
      const facts = seen(registered);
      const found = facts.length ? facts : seen(under);
      const from = { file, line };
      if (!found.length) {
        const why = [...opaque.get(keyOf(wanted)) ?? []].some((f) => reaches(file, f)) ? 'no-class' : 'no-binding';
        const id = `${file}\0${keyOf(wanted)}`;
        if (!unresolved.has(id)) unresolved.set(id, { point: { ...from, kind: DI_KIND, key: bare(wanted.name), of: wanted.file }, why });
      }
      const tie = new Set(found.map((c) => c.file)).size > 1;
      for (const c of found) {
        asked.add(c);
        // in the file of the type asked for, the reference to the type joins them already
        if (c.file === file || c.file === wanted.file) continue;
        const id = `${file}\0${keyOf(wanted)}\0${c.file}`;
        if (links.has(id)) continue;
        links.set(id, { from, to: { file: c.file, line: c.line }, kind: DI_KIND, key: bare(wanted.name), conf: facts.length ? 'fact' : 'inferred', ...(tie && { ambiguous: true }) });
      }
    }
  }
  const gaps = [...unread.map((file) => ({ file, why: 'unread' })), ...[...unresolved.values()].map((u) => ({ file: u.point.file, why: u.why }))]
    .sort((a, b) => a.file.localeCompare(b.file) || a.why.localeCompare(b.why));
  return {
    links: [...links.values()], unresolved: [...unresolved.values()],
    unasked: [...offered].filter((c) => c.ups.length && !asked.has(c)).map(({ file, line, name }) => ({ file, line, name: bare(name) })),
    coverage: { complete: !gaps.length, gaps },
  };
}
