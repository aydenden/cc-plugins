/**
 * The whole routes of ASP.NET controller actions. An action is served by its own class and by every class
 * extending it, unless abstract. A controller without a [Route] takes those of the nearest class it extends
 * that has any, and `[controller]` in them is the name of the class that serves, so an action's URLs are
 * known only once every file was read. And the extension methods routes are registered
 * through, and the prefixes FastEndpoints puts before what an endpoint sets. Pure: the caller finds the file a name means.
 */

import { CONTROLLER_BASE, FAST, ROUTES_CALL } from './point-packs.mjs';
import { routeTokens } from './route-tokens.mjs';

const PREFIXES = new Set(['aspnet-controller', 'aspnet-own-route']);
const ACTIONS = new Set(['aspnet-action', 'aspnet-route']);
const keyOf = (file, name) => `${file}\0${name}`;
const bare = (name) => name.replace(/`\d+$/, '');
const lastOf = (ref) => bare(ref).split('.').pop();
/** What an action overridden under the same template has in common with the one overriding it. */
const signOf = (p) => JSON.stringify([p.fn, p.method, p.parts]);

/**
 * Controllers by file and bare name, the parts of a partial class sharing one record: the routes
 * written on it, its actions and the classes it may extend, each by the file that names it.
 */
function controllersOf(facts) {
  const classes = new Map();
  for (const f of facts) {
    const routes = Map.groupBy((f.points ?? []).filter((p) => PREFIXES.has(p.rule)), (p) => p.id);
    const actions = Map.groupBy((f.points ?? []).filter((p) => ACTIONS.has(p.rule) && p.base), (p) => p.base);
    const space = (f.modules ?? []).join(',');
    for (const t of f.di?.types ?? []) {
      const id = t.partial ? `${space}\0${t.name}` : keyOf(f.path, t.name);
      const at = classes.get(id) ?? { id, name: bare(t.name), routes: [], actions: new Set(), ups: [], abstract: false };
      at.routes.push(...(routes.get(bare(t.name)) ?? []).map((p) => p.parts));
      for (const p of actions.get(bare(t.name)) ?? []) at.actions.add(signOf(p));
      at.ups.push(...(t.supers ?? []).map((ref) => ({ file: f.path, ref })));
      at.abstract ||= Boolean(t.abstract);
      classes.set(id, at);
      classes.set(keyOf(f.path, t.name), at);
    }
  }
  return classes;
}

/**
 * What an action's point becomes: one per route of each class that serves it, each with its whole URL.
 * @param {import('./facts.mjs').Fact[]} facts
 * @param {(file: string, ref: string) => {file: string, name: string, files?: string[]}|null} typeOf
 *   what a type name written in a file means, less the count of its type parameters; null outside the repo
 * @returns {(file: string, p: object) => object[]|null} null for a point of no controller; a controller's
 *   own prefix makes none, and an action no class serves, or whose prefix the repository does not say, keeps a
 *   base nothing defines
 */
export function controllerRoutes(facts, typeOf) {
  const classes = controllersOf(facts);
  const byBare = new Map();
  for (const f of facts) for (const t of f.di?.types ?? []) {
    const key = keyOf(f.path, bare(t.name));
    if (!byBare.has(key)) byBare.set(key, classes.get(keyOf(f.path, t.name)));
  }

  /** The class a written base names; undefined where it is not in the repository. */
  const classAt = ({ file, ref }) => {
    const at = typeOf(file, bare(ref));
    const arity = ref.slice(bare(ref).length);
    for (const f of at?.files ?? (at ? [at.file] : [])) {
      const found = classes.get(keyOf(f, at.name + arity));
      if (found) return found;
    }
    return undefined;
  };

  /** The routes a class serves under, null when a base outside the repository may have some. */
  const routesOf = (cls, seen = new Set()) => {
    if (cls.routes.length) return cls.routes;
    seen.add(cls.id);
    for (const up of cls.ups) {
      const name = lastOf(up.ref);
      const base = classAt(up);
      if (base) {
        const found = seen.has(base.id) ? [] : routesOf(base, seen);
        if (!found || found.length) return found;
      } else if (!CONTROLLER_BASE.test(name) && !/^I[A-Z]/.test(name)) return null;
    }
    return [];
  };

  const extending = Map.groupBy([...new Set(classes.values())].flatMap((by) => by.ups.map((up) => ({ by, up }))), ({ up }) => lastOf(up.ref));
  /** The classes serving what one declares, each with its routes and the actions declared on the way to it. */
  const serversOf = (cls) => {
    const ways = new Map([[cls, []]]);
    for (const [at, way] of ways) for (const { by, up } of extending.get(at.name) ?? []) {
      if (!ways.has(by) && classAt(up) === at) ways.set(by, [...way, by]);
    }
    return [...ways].filter(([c]) => !c.abstract).map(([c, way]) => ({ name: c.name, routes: routesOf(c), nearer: way.map((w) => w.actions) }));
  };

  const kept = new Map();
  return (file, p) => {
    if (PREFIXES.has(p.rule)) return [];
    if (!ACTIONS.has(p.rule)) return null;
    const { fn, base, ...q } = p;
    const point = { ...q, file };
    if (!base) return [point];
    const unknown = { ...point, base };
    const cls = byBare.get(keyOf(file, base));
    if (!cls) return [unknown];
    if (!kept.has(cls)) kept.set(cls, serversOf(cls));
    const sign = signOf(p);
    const servers = kept.get(cls);
    if (!servers.length) return [unknown];
    const served = servers.filter((s) => !s.nearer.some((actions) => actions.has(sign))).flatMap(({ name, routes }) => {
      const own = routeTokens(p.parts, { cls: name, fn });
      // without a prefix or a template of its own it is served by conventional routing
      if (!routes || (!routes.length && !own.length)) return [unknown];
      if (!routes.length) return [{ ...point, parts: own }];
      return routes.map((r) => ({ ...point, parts: [...routeTokens(r, { cls: name, fn }), ...(own.length ? [{ lit: '/' }, ...own] : [])] }));
    });
    // classes under one route without a token serve one URL
    return [...new Map(served.map((q) => [JSON.stringify([q.base, q.parts]), q])).values()];
  };
}

/** The parts of keys put one behind another. */
const joined = (...keys) => keys.filter((k) => k.length).flatMap((k, i) => (i ? [{ lit: '/' }, ...k] : k));

/**
 * What a route of FastEndpoints becomes: its whole URL, behind the prefix of the application and of its groups.
 * @param {import('./facts.mjs').Fact[]} facts
 * @param {Parameters<typeof controllerRoutes>[1]} typeOf
 * @param {(from: string, to: string) => boolean} sees whether a file's project reaches another file
 * @returns {(file: string, p: object) => object[]|null} null for a point of nothing of the kind; a route whose
 *   prefix the repository does not say keeps a base nothing defines
 */
export function endpointRoutes(facts, typeOf, sees) {
  const of = (rule) => facts.flatMap((f) => (f.points ?? []).filter((p) => p.rule === rule).map((p) => ({ ...p, file: f.path })));
  const groups = new Map(of(FAST.group).map((g) => [keyOf(g.file, g.id), g]));
  const apps = of(FAST.app);

  /** The prefix of a group behind those of the groups it is under; null where one is not in the repository. */
  const prefixOf = (file, ref, met = []) => {
    const at = typeOf(file, ref);
    const group = (at?.files ?? (at ? [at.file] : [])).map((f) => groups.get(keyOf(f, at.name))).find(Boolean);
    if (!group || met.includes(group)) return null;
    const above = group.base ? prefixOf(group.file, group.base, [...met, group]) : [];
    return above && joined(above, group.parts);
  };
  /** What the applications a file is part of put before every route, each once. */
  const appsOf = (file) => {
    const own = apps.filter((a) => sees(a.file, file)).map((a) => a.parts);
    return own.length ? [...new Map(own.map((parts) => [JSON.stringify(parts), parts])).values()] : [[]];
  };

  return (file, p) => {
    if (p.rule === FAST.group || p.rule === FAST.app) return [];
    if (p.rule !== FAST.route) return null;
    const { base, under = {}, ...q } = p;
    const group = under.group ? prefixOf(file, under.group) : [];
    if (!group || under.unsaid) return [{ ...q, file, base }];
    const before = under.prefix === undefined ? appsOf(file) : [under.prefix ? [{ lit: under.prefix }] : []];
    return before.map((app) => ({ ...q, file, parts: joined(app, group, p.parts) }));
  };
}

/** Namespaces the web SDK uses in every file by itself, where extension methods are put to be found. */
const IMPLICIT = /^Microsoft\./;

/**
 * Where the extension methods called on a builder of routes are: those of the name whose namespace the
 * calling file uses.
 * @param {import('./facts.mjs').Fact[]} facts
 * @param {{usedBy: (fact: import('./facts.mjs').Fact) => string[], sees: (from: string, to: string) => boolean}} spaces
 *   the namespaces a file uses, those around its own code among them; and whether its project reaches another's file
 * @returns {(fact: import('./facts.mjs').Fact, p: object) => Array<{file: string, id: string}>|null} the routers, several where the name
 *   may mean any of them; null for a point that is no such call
 */
export function extensionFinder(facts, { usedBy, sees }) {
  const byName = new Map();
  for (const f of facts) for (const p of f.points ?? []) {
    if (p.rule !== 'aspnet-extension') continue;
    // called on a builder, it is named without its class
    for (const name of new Set([p.id, p.id.split('.').pop()])) byName.set(name, (byName.get(name) ?? new Map()).set(`${f.path}\0${p.id}`, { f, id: p.id }));
  }
  const used = new Map();
  return (fact, p) => {
    if (p.rule !== ROUTES_CALL) return null;
    const named = byName.get(p.onto);
    if (!named) return [];
    if (!used.has(fact)) used.set(fact, new Set(usedBy(fact)));
    return [...named.values()].filter(({ f }) => sees(fact.path, f.path) && (!f.modules.length || f.modules.some((m) => used.get(fact).has(m) || IMPLICIT.test(m)))).map(({ f, id }) => ({ file: f.path, id }));
  };
}
