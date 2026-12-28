/**
 * Dependency injection links — from a file that asks for a type to the file of the class it is
 * handed. Pure: what each file says comes from injections.mjs, and the caller finds the file a name
 * means, by the rules its import edges are drawn by.
 */

import { tokenReader } from './di-tokens.mjs';
import { DI_KIND } from './link.mjs';

const keyOf = ({ file, name }) => `${file}\0${name}`;
const bare = (name) => name.replace(/`\d+$/, '');
const PACKAGES = '(packages)'; // stands where the file of a repo type would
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
 * @param {Array<{file: string, space?: string, values?: import('./facts.mjs').Fact['values']} & import('./injections.mjs').Injections>} units
 *   space: the namespace of the file, which tells partial types of one name apart
 * @param {(file: string, ref: string) => {file: string, name: string, files?: string[]}|null} find what
 *   a type name written in a file means, less the count of its type parameters; null outside the repo.
 *   `files`: every file declaring the name, where several do
 * @param {{unread?: string[], reaches?: (from: string, to: string) => boolean, declared?: Function}} [opts] unread: files
 *   that may ask or register but were not read; reaches: whether a file can be handed a class of another;
 *   declared: as `find`, for a value as much as a type, and `{outside: true}` for a name of a package;
 *   packaged: what tells a type of a package from every other, null where the file does not say; together:
 *   whether one program can hold both files. A type of a package joins only by a registration of the repo:
 *   a class of the repo is guessed where that writes no class, and what is not found is not missing
 * @returns {{links: Array<{from: Site, to: Site, kind: string, key: string, conf: 'fact'|'inferred', ambiguous?: true}>,
 *   unresolved: Array<{point: Site & {kind: string, key: string, of: string}, why: 'no-binding'|'no-class'|'dynamic-token'}>,
 *   unasked: Array<Site & {name: string}>, coverage: {complete: boolean, gaps: Array<{file: string, why: string}>}}}
 *   shaped as link() gives them; `of` is the file declaring the type asked for, and unasked the
 *   registered implementations no file was found to ask for
 * @typedef {{file: string, line: number}} Site
 */
export function pairInjections(units, find, { unread = [], reaches = () => true, declared = () => null, packaged = () => null, together = () => true } = {}) {
  const types = typesOf(units);
  const outside = new Map();
  const outsideAt = (file, ref) => {
    const name = packaged(file, ref);
    if (!name) return null;
    return outside.get(name) ?? outside.set(name, { file: PACKAGES, name, outside: true, abstract: true }).get(name);
  };
  const typeAt = (file, ref) => {
    const at = find(file, bare(ref));
    if (!at) return outsideAt(file, ref);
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
  const standsFor = new Map(); // token → the tokens it is another name of
  const read = tokenReader(units, declared, (at) => types.get(keyOf(at)));
  const offered = new Set(); // the classes registered as something other than themselves alone
  const filled = new Set(); // the classes filled from settings
  const made = new Set(); // the classes a registration by call has the container make
  // settings are handed out as themselves: a library's interface on them, as Validator, is for their own checks
  const register = (c, { settings } = {}) => { offered.add(c); if (settings) filled.add(c); for (const t of upwards(c)) if (!(settings && t.outside)) push(registered, keyOf(t), c); };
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
    for (const { makes, returns, as, token, settings, ...more } of gives) {
      if (token) {
        const classes = [...(more.uses ?? []).flatMap((e) => read.named(file, e)), ...(makes ?? []).flatMap((e) => read.made(file, e))].filter((t) => !t.abstract);
        const stands = (more.via ?? []).flatMap((e) => read.tokens(file, e)).filter((t) => t !== 'unread');
        const services = read.tokens(file, token).filter((t) => t !== 'unread');
        // a token of a library, as APP_GUARD, still has the class made
        for (const service of services.length ? services : [null]) {
          if (service) for (const t of stands) push(standsFor, keyOf(service), t);
          if (!registerAs(service, classes) && service && !stands.length) push(opaque, keyOf(service), file);
        }
        continue;
      }
      const written = makes.map((m) => typeAt(file, m)).filter((t) => t && !t.abstract);
      if (as) {
        const service = typeAt(file, as);
        const classes = written.length || !service || service.abstract ? written : [service];
        // a class of a package written for a type of a package leaves nothing to guess
        if (!registerAs(service, classes) && service && !(service.outside && makes.length)) push(opaque, keyOf(service), file);
        continue;
      }
      const service = returns ? typeAt(file, returns) : null;
      // the class may be one only through a type of a package, whose own supertypes are not known
      if (service?.outside) for (const c of written) push(registered, keyOf(service), c);
      const back = written.length ? null : service;
      if (back?.abstract && !(back.outside && makes.length)) for (const t of upwards(back)) push(opaque, keyOf(t), file);
      for (const c of back && !back.abstract ? [back] : written) register(c, { settings });
    }
  }

  /** The classes registered for a token, by itself or through the tokens it stands for. */
  const behind = (t, seen = new Set()) => {
    if (seen.has(keyOf(t))) return [];
    seen.add(keyOf(t));
    const own = [...registered.get(keyOf(t)) ?? []];
    const through = [...standsFor.get(keyOf(t)) ?? []].flatMap((to) => { const cs = behind(to, seen); return cs.length || to.abstract ? cs : [to]; });
    return through.length ? [...new Set([...own, ...through])] : own;
  };

  const links = new Map();
  const unresolved = new Map();
  const asked = new Set();
  const missing = (from, wanted, why) => {
    const id = `${from.file}\0${keyOf(wanted)}`;
    if (!unresolved.has(id)) unresolved.set(id, { point: { ...from, kind: DI_KIND, key: bare(wanted.name), ...(wanted.file && { of: wanted.file }) }, why });
  };
  /** Link one place that asks to what it is handed. */
  const ask = (from, wanted, { itself = false } = {}) => {
    const { file } = from;
    const near = (classes) => [...classes ?? []].filter((c) => reaches(file, c.file));
    const joined = (f) => !wanted.outside || together(file, f);
    const facts = near(behind(wanted)).filter((c) => joined(c.file));
    if (!facts.length && itself && !wanted.abstract) return;
    const unwritten = !facts.length && [...opaque.get(keyOf(wanted)) ?? []].some((f) => reaches(file, f) && joined(f));
    if (!facts.length && wanted.outside && !unwritten) return;
    const found = facts.length ? facts : near(under.get(keyOf(wanted))).filter((c) => joined(c.file) && !(wanted.outside && filled.has(c)));
    if (!found.length && wanted.outside) return;
    if (!found.length) missing(from, wanted, unwritten ? 'no-class' : 'no-binding');
    const tie = new Set(found.map((c) => c.file)).size > 1;
    for (const c of found) {
      asked.add(c);
      // in the file of the type asked for, the reference to the type joins them already
      if (c.file === file || c.file === wanted.file) continue;
      const id = `${file}\0${keyOf(wanted)}\0${c.file}`;
      if (links.has(id)) continue;
      links.set(id, { from, to: { file: c.file, line: c.line }, kind: DI_KIND, key: bare(wanted.outside ? wanted.name.slice(wanted.name.lastIndexOf('.') + 1) : wanted.name), conf: facts.length ? 'fact' : 'inferred', ...(tie && { ambiguous: true }) });
    }
  };
  const askToken = (file, { line, token, marks, type, unread: written, byType, to }) => {
    const maker = to && read.named(file, { ref: to })[0];
    if (to && !maker) return;
    const from = maker ? { file: maker.file, line: maker.ctor ?? maker.line } : { file, line };
    if (written) { missing(from, { file: null, name: written }, 'dynamic-token'); return; }
    const named = marks ? read.marked(file, marks) : token;
    const typed = byType || named === null;
    const found = marks && named ? named : read.tokens(file, marks ? type && { ref: type } : token);
    for (const t of found) {
      // a type that is no class is no token: the parameter is filled some other way
      if (typed && (t === 'unread' || t.token)) continue;
      if (t === 'unread') missing(from, { file: null, name: token?.ref ?? token?.call ?? marks?.map((m) => m.args?.[0]?.ref ?? m.call).join() ?? '' }, 'dynamic-token');
      // a class given by its own name needs no entry that says so
      else ask(from, t, { itself: true });
    }
  };
  for (const { file, wants } of units) {
    for (const want of wants) {
      if (!want.type || want.marks) { askToken(file, want); continue; }
      const { type, line, by, ifGiven } = want;
      const asker = by && types.get(keyOf({ file, name: by }));
      const injected = asker ? asker.activated || made.has(asker) || isBean(asker) : !ifGiven;
      if (!injected && !ifGiven) continue;
      const wanted = typeAt(file, type);
      if (!wanted) continue;
      if (!injected && !registered.has(keyOf(wanted)) && !opaque.has(keyOf(wanted))) continue;
      ask({ file, line }, wanted);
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
