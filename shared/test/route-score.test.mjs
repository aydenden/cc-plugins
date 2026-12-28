import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { extractFacts } from '../../plugins/code-map/scripts/lib/facts.mjs';
import { openGrammars } from '../../plugins/code-map/scripts/lib/grammars.mjs';
import { buildGraph, makeContext } from '../../plugins/code-map/scripts/lib/graph.mjs';
import { against, FAKE_CALLS, FAKE_ROUTES, fakeCalls, fakeRoutes, requestsOf, scoreCalls, scoreRoutes } from '../import-accuracy/route-score.mjs';

const http = (from, line, to, at, over) => ({ kind: 'http', from, to, lines: [line, at], conf: 'fact', ...over });
const doc = (paths) => ({ paths });

describe('the requests of an OpenAPI document', () => {
  test('one per path and method, in the order written', () => {
    assert.deepEqual(requestsOf(doc({ '/a': { post: {}, get: {} }, '/a/{id}': { delete: {} } })), [
      { method: 'POST', path: '/a' }, { method: 'GET', path: '/a' }, { method: 'DELETE', path: '/a/{id}' },
    ]);
  });

  test('what a path holds beside its methods is no request, and a HEAD is left to the GET beside it', () => {
    assert.deepEqual(requestsOf(doc({ '/a': { parameters: [], summary: 'x', servers: [], head: {}, options: {}, patch: {} } })), [{ method: 'PATCH', path: '/a' }]);
  });

  test('a document without paths has none', () => assert.deepEqual(requestsOf({}), []));
});

test('a request stands on the line of its place, as a call and as a route', () => {
  const requests = [{ method: 'GET', path: '/a/{id}' }, { method: 'PUT', path: '/say/"hi"' }];
  assert.deepEqual(fakeCalls(requests).split('\n'), ['fetch("/a/{id}", {method: "GET"});', 'fetch("/say/\\"hi\\"", {method: "PUT"});']);
  assert.deepEqual(fakeRoutes(requests).split('\n'), ['app.MapGet("/a/{id}", () => 0);', 'app.MapPut("/say/\\"hi\\"", () => 0);']);
});

describe('routes against the document', () => {
  const requests = [{ method: 'GET', path: '/a' }, { method: 'POST', path: '/a' }, { method: 'GET', path: '/b' }];
  const score = (over) => scoreRoutes({ requests, routes: [], links: [], unresolved: [], ...over });

  test('a request is reached once however many routes serve it, and one with several is ambiguous', () => {
    const s = score({ links: [http(FAKE_CALLS, 1, 'x.cs', 4, { ambiguous: true }), http(FAKE_CALLS, 1, 'y.cs', 9, { ambiguous: true }), http(FAKE_CALLS, 3, 'x.cs', 7)] });
    assert.deepEqual(s.summary, { requests: 3, reached: 2, recall: 66.67, ambiguous: 1, routes: 0, unmatched: 0, blocked: 0 });
    assert.deepEqual(s.missed, ['POST /a']);
  });

  test('links of another kind or from the repository itself reach nothing', () => {
    const s = score({ links: [http(FAKE_CALLS, 1, 'x.cs', 4, { kind: 'event' }), http('own.ts', 2, 'x.cs', 4)] });
    assert.equal(s.summary.reached, 0);
  });

  test('a route no request reaches is told apart from one whose path could not be spelled', () => {
    const routes = [{ file: 'x.cs', line: 4 }, { file: 'x.cs', line: 8 }, { file: 'y.cs', line: 8 }];
    const s = score({
      routes, links: [http(FAKE_CALLS, 1, 'x.cs', 4)],
      unresolved: [{ kind: 'http', file: 'y.cs', line: 8, why: 'base-unknown' }, { kind: 'state', file: 'x.cs', line: 8, why: 'dynamic-key' }, { kind: 'http', file: 'call.ts', line: 1, why: 'dynamic-key' }],
    });
    assert.deepEqual(s.unmatched, ['x.cs:8']);
    assert.deepEqual(s.blocked, { 'base-unknown': 1 });
    assert.deepEqual([s.summary.routes, s.summary.unmatched, s.summary.blocked], [3, 1, 1]);
  });

  test('a document with no request has no recall', () => {
    assert.equal(scoreRoutes({ requests: [], routes: [], links: [], unresolved: [] }).summary.recall, null);
  });
});

describe('calls against the document', () => {
  const requests = [{ method: 'GET', path: '/a' }, { method: 'POST', path: '/a' }];
  const calls = [1, 2, 3].map((line) => ({ file: 'a.ts', line }));

  test('a call reaches a request, is blocked, or matches none', () => {
    const s = scoreCalls({
      requests, calls, links: [http('a.ts', 1, FAKE_ROUTES, 2), http('a.ts', 3, 'own.ts', 1)],
      unresolved: [{ kind: 'http', file: 'a.ts', line: 2, why: 'dynamic-key' }],
    });
    assert.deepEqual(s.summary, { calls: 3, reached: 1, share: 33.33, blocked: 1, unmatched: 1, requests: 2, called: 1 });
    assert.deepEqual([s.unmatched, s.blocked, s.uncalled], [['a.ts:3'], { 'dynamic-key': 1 }, ['GET /a']]);
  });

  test('a call reaching two requests counts once, and both are called', () => {
    const { summary } = scoreCalls({ requests, calls: calls.slice(0, 1), links: [http('a.ts', 1, FAKE_ROUTES, 1), http('a.ts', 1, FAKE_ROUTES, 2)], unresolved: [] });
    assert.deepEqual([summary.reached, summary.called], [1, 2]);
  });
});

test('totals that moved are named with what was expected', () => {
  assert.deepEqual(against('glorp', { requests: 3, reached: 2, recall: 66.67 }, { requests: 3, reached: 2 }), []);
  assert.deepEqual(against('glorp', { requests: 3, reached: 2 }, { requests: 3, reached: 1 }), ['glorp: reached is 2, expected 1']);
});

test('code-map reads every made-up call and route, and joins them line by line', async () => {
  const grammars = await openGrammars();
  assert.ok(grammars, 'run (cd plugins/code-map && npm ci --ignore-scripts)');
  const requests = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((method) => ({ method, path: '/api/glorp/{id}' }));
  const files = [{ path: FAKE_CALLS, text: fakeCalls(requests) }, { path: FAKE_ROUTES, text: fakeRoutes(requests) }];
  const { links, unresolved } = buildGraph(await extractFacts(files, { grammars, forGraph: true }), makeContext(files.map((f) => f.path)));
  assert.deepEqual(unresolved, []);
  assert.deepEqual(links.map((l) => l.lines), [[1, 1], [2, 2], [3, 3], [4, 4], [5, 5]]);
});
