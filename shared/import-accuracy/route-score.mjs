/**
 * Scoring for HTTP routes and calls against a committed OpenAPI document. Pure.
 *
 * The document's requests are written out as a made-up file — one call or one route per line — that
 * is read together with the repository, so a request is known by its line in that file. A document may
 * leave out requests on purpose, so a route no request reaches is counted apart and is never called wrong:
 * the document does not name it, or code-map read its path short of a prefix.
 */

/** Where the made-up files stand; no repository has a folder of this name. */
export const FAKE_CALLS = '__openapi__/calls.ts';
export const FAKE_ROUTES = '__openapi__/routes.cs';

// a HEAD is what a GET answers without its body, and frameworks add it and OPTIONS on their own
const METHODS = new Set(['get', 'post', 'put', 'patch', 'delete']);

const pct = (n, d) => (d ? Math.round((n / d) * 10000) / 100 : null);
const at = (file, line) => `${file}:${line}`;
const nameOf = ({ method, path }) => `${method} ${path}`;
const spots = (points) => new Set(points.map((p) => at(p.file, p.line)));

/** @typedef {{method: string, path: string}} Request @typedef {{file: string, line: number}} Spot */

/**
 * @param {{paths?: Record<string, object>}} doc an OpenAPI document
 * @returns {Request[]}
 */
export function requestsOf(doc) {
  return Object.entries(doc.paths ?? {}).flatMap(([path, item]) => Object.keys(item)
    .filter((k) => METHODS.has(k)).map((k) => ({ method: k.toUpperCase(), path })));
}

/** The requests as calls, for FAKE_CALLS. @param {Request[]} requests */
export function fakeCalls(requests) {
  return requests.map(({ method, path }) => `fetch(${JSON.stringify(path)}, {method: "${method}"});`).join('\n');
}

/** The requests as routes, for FAKE_ROUTES. @param {Request[]} requests */
export function fakeRoutes(requests) {
  return requests.map(({ method, path }) => `app.Map${method[0]}${method.slice(1).toLowerCase()}(${JSON.stringify(path)}, () => 0);`).join('\n');
}

/** The blocked points among `known`: where they stand, and how many by reason. */
function blockedAmong(known, unresolved) {
  const where = new Set();
  const why = {};
  for (const u of unresolved) {
    if (u.kind !== 'http' || !known.has(at(u.file, u.line))) continue;
    where.add(at(u.file, u.line));
    why[u.why] = (why[u.why] ?? 0) + 1;
  }
  return { where, why };
}

/**
 * How many of the document's requests reach a route of the repository.
 * @param {{requests: Request[], routes: Spot[], links: object[], unresolved: object[]}} read
 *   links and unresolved as buildGraph gives them for the repository and FAKE_CALLS together
 */
export function scoreRoutes({ requests, routes, links, unresolved }) {
  const mine = links.filter((l) => l.kind === 'http' && l.from === FAKE_CALLS);
  const reached = new Set(mine.map((l) => l.lines[0]));
  const served = new Set(mine.map((l) => at(l.to, l.lines[1])));
  const known = spots(routes);
  const blocked = blockedAmong(known, unresolved);
  const unmatched = [...known].filter((r) => !served.has(r) && !blocked.where.has(r));
  return {
    missed: requests.filter((_, i) => !reached.has(i + 1)).map(nameOf), unmatched, blocked: blocked.why,
    summary: {
      requests: requests.length, reached: reached.size, recall: pct(reached.size, requests.length),
      ambiguous: new Set(mine.filter((l) => l.ambiguous).map((l) => l.lines[0])).size,
      routes: known.size, unmatched: unmatched.length, blocked: blocked.where.size,
    },
  };
}

/**
 * How many of the repository's calls reach a request of the document. A call that matches none may be
 * to another server, or no call at all.
 * @param {{requests: Request[], calls: Spot[], links: object[], unresolved: object[]}} read
 *   links and unresolved as buildGraph gives them for the repository and FAKE_ROUTES together
 */
export function scoreCalls({ requests, calls, links, unresolved }) {
  const mine = links.filter((l) => l.kind === 'http' && l.to === FAKE_ROUTES);
  const reached = new Set(mine.map((l) => at(l.from, l.lines[0])));
  const called = new Set(mine.map((l) => l.lines[1]));
  const known = spots(calls);
  const blocked = blockedAmong(known, unresolved);
  const unmatched = [...known].filter((c) => !reached.has(c) && !blocked.where.has(c));
  return {
    unmatched, blocked: blocked.why, uncalled: requests.filter((_, i) => !called.has(i + 1)).map(nameOf),
    summary: {
      calls: known.size, reached: reached.size, share: pct(reached.size, known.size),
      blocked: blocked.where.size, unmatched: unmatched.length, requests: requests.length, called: called.size,
    },
  };
}

/**
 * The totals that are not as expected, one line each.
 * @param {string} name @param {Record<string, number>} summary @param {Record<string, number>} expected
 */
export function against(name, summary, expected) {
  return Object.entries(expected).filter(([k, n]) => summary[k] !== n).map(([k, n]) => `${name}: ${k} is ${summary[k]}, expected ${n}`);
}
