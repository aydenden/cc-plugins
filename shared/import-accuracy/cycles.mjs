#!/usr/bin/env node
/**
 * Dependency cycles in the pinned repos: how many, how large, what would cut them, and how many
 * exist only through imports that never run together.
 *
 *   node shared/import-accuracy/import-accuracy.mjs   (once, to fetch the checkouts)
 *   node shared/import-accuracy/cycles.mjs [--repo NAME] [--details FILE]
 *
 * Four graphs per repo: `all` is what code-map draws; `noInline` drops imports whose every name is
 * marked `type` (`import { type A }`); `runtime` drops all imports TypeScript erases when it emits a
 * file; `static` drops from that the ones only reached through `import()` or a nested `require()`.
 */
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';

import ts from 'typescript';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LIB = new URL('../../plugins/code-map/scripts/lib/', import.meta.url);
const CACHE = process.env.IMPORT_ACCURACY_CACHE ?? path.join(os.homedir(), '.cache', 'code-map-accuracy');
const JS = /\.[cm]?[jt]sx?$/;
const MAX_BYTES = 1024 * 1024;
const corpus = JSON.parse(fs.readFileSync(path.join(HERE, 'corpus.json'), 'utf8')).repos;

// --- what survives compilation ---

const EMIT = {
  target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.Preserve, allowJs: true,
  isolatedModules: true, experimentalDecorators: true, emitDecoratorMetadata: true,
};

/** Specifiers a source names, split by how: at the top level, or only when some code runs. */
function specifiers(file, text) {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.ESNext, true);
  const out = { top: new Set(), lazy: new Set(), inlineOnly: new Set(), other: new Set() };
  const visit = (n, nested) => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier) {
      const list = ts.isImportDeclaration(n) ? n.importClause?.namedBindings : n.exportClause;
      const names = !n.importClause?.name && list?.elements;
      const inline = names?.length && names.every((e) => e.isTypeOnly);
      out[inline ? 'inlineOnly' : 'other'].add(n.moduleSpecifier.text);
      out.top.add(n.moduleSpecifier.text);
    } else if (ts.isCallExpression(n) && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0])) {
      const dynamic = n.expression.kind === ts.SyntaxKind.ImportKeyword;
      if (dynamic || n.expression.getText(sf) === 'require') {
        out[dynamic || nested ? 'lazy' : 'top'].add(n.arguments[0].text);
        out.other.add(n.arguments[0].text);
      }
    }
    ts.forEachChild(n, (c) => visit(c, nested || ts.isFunctionLike(n)));
  };
  visit(sf, false);
  return out;
}

function survivors(file, text) {
  const written = specifiers(file, text);
  const noInline = new Set(written.other);
  // a declaration file emits nothing, and the compiler refuses to be asked
  if (/\.d\.[cm]?ts$/.test(file)) return { noInline, runtime: new Set(), static: new Set() };
  const js = ts.transpileModule(text, { fileName: file, compilerOptions: EMIT }).outputText;
  const kept = specifiers(file.replace(/\.[cm]?tsx?$/, '.jsx'), js);
  return { noInline, runtime: new Set([...kept.top, ...kept.lazy]), static: kept.top };
}

// --- graph work ---

/** Strongly connected groups of two or more nodes (Tarjan, without recursion). */
function components(edges) {
  const out = new Map();
  for (const { from, to } of edges) {
    if (!out.has(from)) out.set(from, []);
    if (!out.has(to)) out.set(to, []);
    out.get(from).push(to);
  }
  const index = new Map();
  const low = new Map();
  const on = new Set();
  const stack = [];
  const found = [];
  for (const root of out.keys()) {
    if (index.has(root)) continue;
    const work = [[root, 0]];
    while (work.length) {
      const top = work[work.length - 1];
      const [v] = top;
      if (top[1] === 0) { index.set(v, index.size); low.set(v, index.get(v)); stack.push(v); on.add(v); }
      const next = out.get(v)[top[1]++];
      if (next !== undefined) {
        if (!index.has(next)) work.push([next, 0]);
        else if (on.has(next)) low.set(v, Math.min(low.get(v), index.get(next)));
        continue;
      }
      work.pop();
      if (work.length) { const [p] = work[work.length - 1]; low.set(p, Math.min(low.get(p), low.get(v))); }
      if (low.get(v) !== index.get(v)) continue;
      const group = [];
      let w;
      do { w = stack.pop(); on.delete(w); group.push(w); } while (w !== v);
      if (group.length > 1) found.push(group.sort());
    }
  }
  return found.sort((a, b) => b.length - a.length);
}

/**
 * Edges to cut inside one component, chosen as grimp does: peel off sources and sinks, order the
 * rest by outgoing minus incoming weight, and take the edges that run against that order.
 */
function breakers(group, edges) {
  const inside = new Set(group);
  const own = edges.filter((e) => inside.has(e.from) && inside.has(e.to));
  const left = new Set(group);
  const [front, middle, back] = [[], [], []];
  while (left.size) {
    const live = own.filter((e) => left.has(e.from) && left.has(e.to));
    const [outW, inW] = [new Map(), new Map()];
    for (const e of live) { outW.set(e.from, (outW.get(e.from) ?? 0) + e.n); inW.set(e.to, (inW.get(e.to) ?? 0) + e.n); }
    const nodes = [...left].sort();
    // grimp peels every source, then every sink, once; then only the ordering step runs
    const sources = middle.length ? [] : nodes.filter((n) => !inW.has(n));
    const sinks = middle.length || sources.length ? [] : nodes.filter((n) => !outW.has(n));
    if (sources.length) { front.push(...sources); sources.forEach((n) => left.delete(n)); continue; }
    if (sinks.length) { back.unshift(...sinks); sinks.forEach((n) => left.delete(n)); continue; }
    const score = (n) => (outW.get(n) ?? 0) - (inW.get(n) ?? 0);
    const pick = nodes.reduce((best, n) => (score(n) > score(best) ? n : best));
    middle.push(pick);
    left.delete(pick);
  }
  const at = new Map([...front, ...middle, ...back].map((n, i) => [n, i]));
  return own.filter((e) => at.get(e.to) < at.get(e.from)).sort((a, b) => a.n - b.n || a.from.localeCompare(b.from));
}

const without = (edges, cut) => { const gone = new Set(cut); return edges.filter((e) => !gone.has(e)); };

/** Of the edges to cut, those still needed once each is tried back in, heaviest first. */
function needed(group, edges, cut) {
  const inside = new Set(group);
  const own = edges.filter((e) => inside.has(e.from) && inside.has(e.to));
  let keep = cut;
  for (const e of [...cut].reverse()) {
    const fewer = keep.filter((k) => k !== e);
    if (!components(without(own, fewer)).length) keep = fewer;
  }
  return keep;
}

/** Nodes still in a cycle once these edges are gone. */
const stuck = (group, edges, cut) => {
  const inside = new Set(group);
  return components(without(edges.filter((e) => inside.has(e.from) && inside.has(e.to)), cut)).reduce((a, g) => a + g.length, 0);
};

/** The candidates in the order that frees the most nodes at each step; ties keep the given order. */
function greedy(group, edges, cut, limit) {
  const chosen = [];
  while (chosen.length < Math.min(limit, cut.length)) {
    const rest = cut.filter((e) => !chosen.includes(e));
    const after = rest.map((e) => stuck(group, edges, [...chosen, e]));
    chosen.push(rest[after.indexOf(Math.min(...after))]);
  }
  return chosen;
}

const SHOWN = 5;

function fold(edges, depth) {
  const box = (f) => f.split('/').slice(0, -1).slice(0, depth).join('/') || '.';
  const sums = new Map();
  for (const e of edges) {
    const [from, to] = [box(e.from), box(e.to)];
    if (from === to) continue;
    const k = `${from}\0${to}`;
    sums.set(k, { from, to, n: (sums.get(k)?.n ?? 0) + 1 });
  }
  return [...sums.values()];
}

function describe(edges) {
  const start = performance.now();
  const groups = components(edges).map((g) => {
    const cut = breakers(g, edges);
    return { size: g.length, cut, group: g };
  });
  const ms = Math.round(performance.now() - start);
  return {
    ms,
    left: components(without(edges, groups.flatMap((g) => g.cut))).length,
    groups: groups.map((g) => ({
      ...g,
      ...(g.cut.length > SHOWN && (() => {
        const start = performance.now();
        const best = greedy(g.group, edges, g.cut, SHOWN);
        const greedyMs = Math.round(performance.now() - start);
        return { best, greedyMs, leftFirst: stuck(g.group, edges, g.cut.slice(0, SHOWN)), leftBest: stuck(g.group, edges, best) };
      })()),
      needed: g.cut.length > 1 && g.cut.length <= 60 ? needed(g.group, edges, g.cut) : g.cut,
    })),
  };
}

// --- measuring ---

async function measure(name) {
  const [{ extractInParallel }, { buildGraph, isManifest, langOf, makeContext, resolve }] = await Promise.all(
    ['fact-pool', 'graph'].map((m) => import(new URL(`${m}.mjs`, LIB).href)));
  const root = name === 'self' ? path.resolve(HERE, '../..') : path.join(CACHE, name);
  if (!fs.existsSync(path.join(root, '.git'))) throw new Error(`${name} is not fetched yet: run import-accuracy.mjs first`);
  const files = execFileSync('git', ['-C', root, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 1 << 28 })
    .split('\0').filter((f) => f && fs.existsSync(path.join(root, f)) && fs.lstatSync(path.join(root, f)).isFile());
  const text = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  const sources = files.filter((f) => langOf(f) && fs.statSync(path.join(root, f)).size <= MAX_BYTES);
  const read = await extractInParallel(sources.map((f) => ({ path: f, text: text(f) })), { forGraph: true });
  const ctx = makeContext(files, Object.fromEntries(files.filter(isManifest).map((f) => [f, text(f)])));
  const all = buildGraph(read, ctx).edges.map(({ from, to }) => ({ from, to, n: 1 }));

  // an edge stays in a narrower graph when some specifier that survives there still reaches its target
  const reach = {};
  for (const f of read.facts.filter((x) => JS.test(x.path))) {
    const kept = survivors(f.path, text(f.path));
    const known = new Set(f.imports);
    reach[f.path] = Object.fromEntries(Object.entries(kept).map(([k, specs]) => [k,
      new Set([...specs].filter((s) => known.has(s)).flatMap((s) => resolve(f.lang, f.path, s, ctx)?.files ?? []))]));
  }
  const graphs = { all };
  for (const k of ['noInline', 'runtime', 'static']) graphs[k] = all.filter((e) => !reach[e.from] || reach[e.from][k].has(e.to));
  return Object.fromEntries(Object.entries(graphs).map(([k, edges]) => [k, {
    edges: edges.length, file: describe(edges), box2: describe(fold(edges, 2)), box3: describe(fold(edges, 3)),
  }]));
}

// --- command line ---

const { values: args } = parseArgs({ options: { repo: { type: 'string' }, details: { type: 'string' }, worker: { type: 'boolean' } } });
const names = args.repo ? [args.repo] : [...Object.keys(corpus), 'self'];
if (names.some((n) => n !== 'self' && !Object.hasOwn(corpus, n))) {
  console.error(`unknown repo ${args.repo}; one of ${[...Object.keys(corpus), 'self'].join(', ')}`);
  process.exit(2);
}
if (args.worker) {
  process.stdout.write(JSON.stringify(await measure(names[0])));
} else {
  const results = Object.fromEntries(await Promise.all(names.map(async (n) => {
    const { stdout } = await promisify(execFile)(process.execPath, [fileURLToPath(import.meta.url), '--worker', '--repo', n], { maxBuffer: 1 << 28 });
    return [n, JSON.parse(stdout)];
  })));
  for (const level of ['file', 'box2', 'box3']) {
    console.log(level);
    console.table(Object.fromEntries(names.flatMap((n) => Object.entries(results[n]).map(([k, r]) => {
      const d = r[level];
      const sum = (f) => d.groups.reduce((a, g) => a + f(g), 0);
      return [`${n} ${k}`, {
        edges: r.edges, cycles: d.groups.length, nodes: sum((g) => g.size), sizes: d.groups.slice(0, 5).map((g) => g.size).join(' '),
        cut: sum((g) => g.cut.length), needed: sum((g) => g.needed.length), cutTop: d.groups.slice(0, 5).map((g) => g.cut.length).join(' '),
        over5: d.groups.filter((g) => g.cut.length > 5).length, leftAfterCut: d.left, ms: d.ms,
      }];
    }))));
  }
  console.log(`cycles with more than ${SHOWN} edges to cut: nodes still stuck after cutting ${SHOWN}`);
  console.table(names.flatMap((n) => ['file', 'box2', 'box3'].flatMap((level) => results[n].all[level].groups.filter((g) => g.best)
    .map((g) => ({ repo: n, level, size: g.size, cut: g.cut.length, 'first 5': g.leftFirst, 'greedy 5': g.leftBest, ms: g.greedyMs })))));
  if (args.details) fs.writeFileSync(args.details, JSON.stringify(results, null, 1));
}
