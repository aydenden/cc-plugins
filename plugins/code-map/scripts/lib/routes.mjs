/**
 * The whole routes of ASP.NET controller actions. A controller without a [Route] takes those of the
 * nearest class it extends that has any, and `[controller]` in them is the name of the class that serves,
 * so an action's URL is known only once every file was read. Pure: the caller finds the file a name means.
 */

import { CONTROLLER_BASE } from './point-packs.mjs';

const PREFIXES = new Set(['aspnet-controller', 'aspnet-own-route']);
const ACTIONS = new Set(['aspnet-action', 'aspnet-route']);
const keyOf = (file, name) => `${file}\0${name}`;
const bare = (name) => name.replace(/`\d+$/, '');

/**
 * Route tokens spelled out: `[controller]` is the class name without its suffix, `[action]` the
 * method's without `Async`. A name not given leaves its token as written.
 * @param {import('./link.mjs').Part[]} parts
 * @param {{cls?: string, fn?: string}} names
 */
export function routeTokens(parts, { cls, fn }) {
  return parts.map((p) => {
    if (!('lit' in p)) return p;
    let text = p.lit;
    if (cls !== undefined) text = text.replace(/\[controller\]/gi, cls.replace(/Controller$/, ''));
    if (fn !== undefined) text = text.replace(/\[action\]/gi, fn.replace(/Async$/, ''));
    return { lit: text };
  });
}

/**
 * Controllers by file and bare name, the parts of a partial class sharing one record: the routes
 * written on it and the classes it may extend, each by the file that names it.
 */
function controllersOf(facts) {
  const classes = new Map();
  for (const f of facts) {
    const routes = Map.groupBy((f.points ?? []).filter((p) => PREFIXES.has(p.rule)), (p) => p.id);
    const space = (f.modules ?? []).join(',');
    for (const t of f.di?.types ?? []) {
      const id = t.partial ? `${space}\0${t.name}` : keyOf(f.path, t.name);
      const at = classes.get(id) ?? { id, routes: [], ups: [], abstract: false };
      at.routes.push(...(routes.get(bare(t.name)) ?? []).map((p) => p.parts));
      at.ups.push(...(t.supers ?? []).map((ref) => ({ file: f.path, ref })));
      at.abstract ||= Boolean(t.abstract);
      classes.set(id, at);
      classes.set(keyOf(f.path, t.name), at);
    }
  }
  return classes;
}

/**
 * What an action's point becomes: one per route of its controller, each with its whole URL.
 * @param {import('./facts.mjs').Fact[]} facts
 * @param {(file: string, ref: string) => {file: string, name: string, files?: string[]}|null} typeOf
 *   what a type name written in a file means, less the count of its type parameters; null outside the repo
 * @returns {(file: string, p: object) => object[]|null} null for a point of no controller; a controller's
 *   own prefix makes none, and an action whose prefix the repository does not say keeps a base nothing defines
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
      const name = bare(up.ref).split('.').pop();
      const base = classAt(up);
      if (base) {
        const found = seen.has(base.id) ? [] : routesOf(base, seen);
        if (!found || found.length) return found;
      } else if (!CONTROLLER_BASE.test(name) && !/^I[A-Z]/.test(name)) return null;
    }
    return [];
  };

  const kept = new Map();
  return (file, p) => {
    if (PREFIXES.has(p.rule)) return [];
    if (!ACTIONS.has(p.rule)) return null;
    const { fn, base, ...q } = p;
    const point = { ...q, file };
    if (!base) return [point];
    const unknown = [{ ...point, base }];
    const cls = byBare.get(keyOf(file, base));
    if (!cls) return unknown;
    if (!kept.has(cls)) kept.set(cls, routesOf(cls));
    const routes = kept.get(cls);
    if (!routes) return unknown;
    // served under the classes extending it, or by conventional routing
    if (!routes.length) return cls.abstract || !p.parts.length ? unknown : [point];
    return routes.map((r) => ({ ...point, parts: [...routeTokens(r, { cls: base, fn }), ...(p.parts.length ? [{ lit: '/' }, ...p.parts] : [])] }));
  };
}
