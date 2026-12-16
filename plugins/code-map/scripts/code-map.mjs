#!/usr/bin/env node
/**
 * code-map CLI — the I/O side of the skill. Every decision lives in lib/ as a pure function; this
 * file reads the repo, runs git/gh, and reads and writes the cache.
 *
 * Usage (run from anywhere; --repo defaults to the current directory):
 *   code-map.mjs detect                         tools on PATH and the cache settings
 *   code-map.mjs extract [--repo DIR]           fact layer → <cache>/graph.json (reused while HEAD and the tree are unchanged)
 *   code-map.mjs map [--open a,b] [--changes] [--open-changes] [--summaries] [--max-edges N] [--model FILE]
 *   code-map.mjs changes (--pr N | --range A..B | --working)
 *   code-map.mjs focus (--file PATH | --symbol NAME) [--depth N]
 *   code-map.mjs path --from PATH --to PATH        shortest chain of edges between two files
 *   code-map.mjs hubs [--top N]                    files with the most incoming and outgoing edges
 *   code-map.mjs check MODEL.mjs [--name NAME] [--max-states N]
 *   code-map.mjs cache                          where the cache is, how big, and evict now
 *
 * stdout carries the result (Mermaid text or JSON); stderr carries warnings for the reader.
 * Exit codes: 0 ok · 1 a check found a broken rule · 2 usage or input error · 3 a tool or file failed.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { evict, openRepoCache, readJson, touch, writeAtomic } from './lib/cache.mjs';
import { chartOf, explore, report } from './lib/check.mjs';
import { ghChanges, gitChanges, worktreeFiles } from './lib/changes.mjs';
import { blobOid, mergeFacts, planFacts } from './lib/fact-cache.mjs';
import { extractInParallel } from './lib/fact-pool.mjs';
import { extractFacts } from './lib/facts.mjs';
import { fileFocus, hubs, pathBetween, symbolFocus, textSymbolFocus } from './lib/focus.mjs';
import { buildGraph, isManifest, langOf, makeContext } from './lib/graph.mjs';
import { fromMachine, loadXstate } from './lib/machine.mjs';
import { openGrammars } from './lib/grammars.mjs';
import { assignFiles, buildView, foldChanges, groupsWithChanges, validateModel, viewWarnings } from './lib/model.mjs';
import { renderFocus, renderStates, renderStructure, withComment } from './lib/render.mjs';

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'target', 'vendor', '.venv', 'venv', '__pycache__', '.next', 'out', 'coverage']);
const MAX_FILE_BYTES = 1024 * 1024;
const TOOLS = ['git', 'gh', 'rg', 'codegraph', 'depcruise', 'fizz'];

class UsageError extends Error {}

// --- arguments ---

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { args._.push(a); continue; }
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) args[key] = true;
    else { args[key] = next; i++; }
  }
  return args;
}

const intArg = (v, name) => {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new UsageError(`--${name} needs a positive integer, got "${v}"`);
  return n;
};

// --- process helpers ---

function run(cmd, argv, cwd, { allowFail = false } = {}) {
  // windowsHide: without it every git call flashes a console window when the host has none
  const r = spawnSync(cmd, argv, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, windowsHide: true });
  if (r.error) throw new Error(`${cmd} could not start: ${r.error.message}`);
  if (r.status !== 0 && !allowFail) throw new Error(`${cmd} ${argv.join(' ')} failed (${r.status}): ${r.stderr.trim()}`);
  return r.status === 0 ? r.stdout : null;
}

function onPath(name, env = process.env) {
  const exts = process.platform === 'win32' ? (env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';') : [''];
  for (const dir of (env.PATH ?? '').split(path.delimiter)) {
    for (const ext of exts) {
      const p = path.join(dir, name + ext);
      if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
    }
  }
  return null;
}

// --- repo reading ---

function repoRootOf(dir) {
  const top = run('git', ['rev-parse', '--show-toplevel'], dir, { allowFail: true });
  return { root: top ? top.trim() : path.resolve(dir), git: Boolean(top) };
}

/**
 * Every file of the working tree, and the blob ids git holds for the unedited tracked ones.
 * @param {{status: string}|null} stamp from treeStamp; null outside git
 * @returns {{files: string[], oids: Map<string, string>}}
 */
function listFiles(root, stamp) {
  if (stamp) return worktreeFiles(run('git', ['ls-files', '-s', '-z'], root), stamp.status);
  const files = [];
  const walk = (rel) => {
    for (const ent of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const p = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) { if (!SKIP_DIRS.has(ent.name)) walk(p); } else if (ent.isFile()) files.push(p);
    }
  };
  walk('');
  return { files, oids: new Map() };
}

const LIB_DIR = fileURLToPath(new URL('./lib/', import.meta.url));
const NODE_MODULES = fileURLToPath(new URL('../node_modules/', import.meta.url));

/** Names the extractor that writes facts: its own code and the parser packages it loads. */
function extractorSalt() {
  const h = createHash('sha256');
  for (const f of fs.readdirSync(LIB_DIR).filter((n) => n.endsWith('.mjs')).sort()) h.update(f).update(fs.readFileSync(path.join(LIB_DIR, f)));
  for (const pkg of ['web-tree-sitter', 'tree-sitter-wasm']) {
    h.update(`${pkg}@${readJson(path.join(NODE_MODULES, pkg, 'package.json'))?.version ?? 'none'}`);
  }
  return h.digest('hex').slice(0, 16);
}

/**
 * Facts for every source file, parsing only those whose blob changed since the cached extract.
 * @param {Map<string, string>} known blob ids git already holds, by path
 * @returns {Promise<{facts: object[], extractors: Record<string, string>, stats: {parsed: number, reused: number}}>}
 */
async function extractWithCache(root, files, known, cache) {
  const salt = extractorSalt();
  const small = (f) => fs.statSync(path.join(root, f)).size <= MAX_FILE_BYTES;
  const bytes = new Map();
  const keyed = [];
  for (const f of files) {
    if (!langOf(f)) continue;
    let oid = known.get(f);
    if (!oid) {
      if (!small(f)) continue;
      bytes.set(f, fs.readFileSync(path.join(root, f)));
      oid = blobOid(bytes.get(f));
    }
    keyed.push({ path: f, oid });
  }
  const factsFile = path.join(cache.dir, 'facts.json');
  const prev = readJson(factsFile);
  // a reused file had the same blob when it was parsed, so its size was checked then
  const { reused, toParse } = planFacts(keyed, prev, salt);
  const sources = toParse
    .filter((f) => bytes.has(f) || small(f))
    .map((f) => ({ path: f, text: (bytes.get(f) ?? fs.readFileSync(path.join(root, f))).toString('utf8') }));
  const { facts: parsed } = await extractInParallel(sources);
  const merged = mergeFacts(keyed, reused, parsed, salt);
  const unchanged = !parsed.length && prev?.salt === salt && Object.keys(prev.entries).length === merged.facts.length;
  // written before the graph is built, so nothing the graph adds to a fact is cached with it
  if (!unchanged) writeAtomic(factsFile, JSON.stringify(merged.cache));
  return { facts: merged.facts, extractors: merged.extractors, stats: { parsed: sources.length, reused: reused.size } };
}

function readSources(root, files) {
  const sources = [];
  for (const f of files) {
    if (!langOf(f)) continue;
    const abs = path.join(root, f);
    if (fs.statSync(abs).size > MAX_FILE_BYTES) continue;
    sources.push({ path: f, text: fs.readFileSync(abs, 'utf8') });
  }
  return sources;
}

const PLUGIN_VERSION = readJson(fileURLToPath(new URL('../.claude-plugin/plugin.json', import.meta.url)))?.version ?? 'unknown';

/** Where a chart came from: this code-map, the repo, its commit and whether the tree was edited, the day. */
function provenance(root, stamp) {
  const at = stamp ? ` @ ${stamp.head.slice(0, 7)}${stamp.dirty ? '+dirty' : ''}` : '';
  return `code-map ${PLUGIN_VERSION} · ${path.basename(root)}${at} · ${new Date().toISOString().slice(0, 10)}`;
}

function treeStamp(root, git) {
  if (!git) return null;
  const head = run('git', ['rev-parse', 'HEAD'], root, { allowFail: true })?.trim() ?? 'no-head';
  const status = run('git', ['status', '--porcelain', '-z', '--untracked-files=all'], root);
  return { head, dirty: status.length > 0, status };
}

// --- commands ---

function cmdDetect() {
  const tools = Object.fromEntries(TOOLS.map((t) => [t, onPath(t)]));
  const cache = openRepoCache(process.cwd());
  return { tools, cache: { root: cache.root, maxBytes: cache.maxBytes } };
}

async function extract(repoDir) {
  const { root, git } = repoRootOf(repoDir);
  const cache = openRepoCache(root);
  const stamp = treeStamp(root, git);
  const graphFile = path.join(cache.dir, 'graph.json');
  const prev = readJson(graphFile);
  let graph = prev;
  let reused = false;
  let factCache = null;
  if (prev && stamp && !stamp.dirty && prev.stamp?.head === stamp.head && !prev.stamp?.dirty) reused = true;
  else {
    const { files, oids } = listFiles(root, stamp);
    const manifests = Object.fromEntries(files.filter(isManifest).map((f) => [f, fs.readFileSync(path.join(root, f), 'utf8')]));
    const { stats, ...facts } = await extractWithCache(root, files, oids, cache);
    factCache = stats;
    const g = buildGraph(facts, makeContext(files, manifests));
    graph = { repo: root, stamp: stamp && { head: stamp.head, dirty: stamp.dirty }, builtAt: new Date().toISOString(), ...g, allFiles: files };
    writeAtomic(graphFile, JSON.stringify(graph));
  }
  touch(cache);
  const eviction = evict(cache);
  return { root, git, cache, graph, reused, factCache, eviction };
}

async function cmdExtract(args) {
  const { root, cache, graph, reused, factCache, eviction } = await extract(args.repo ?? process.cwd());
  const modelFile = path.join(cache.dir, 'model.json');
  const externals = Object.entries(graph.externals).sort((a, b) => b[1].length - a[1].length).slice(0, 20).map(([k, v]) => `${k} (${v.length})`);
  const folders = {};
  for (const f of graph.files) {
    const top = f.includes('/') ? f.split('/').slice(0, 2).join('/') : '.';
    folders[top] = (folders[top] ?? 0) + 1;
  }
  return {
    repo: root,
    reused,
    factCache,
    sourceFiles: graph.files.length,
    langs: graph.langs,
    extractors: graph.extractors,
    edges: graph.edges.length,
    folders: Object.fromEntries(Object.entries(folders).sort((a, b) => b[1] - a[1]).slice(0, 30)),
    topExternals: externals,
    model: fs.existsSync(modelFile) ? modelFile : `${modelFile} (not written yet)`,
    cache: { dir: cache.dir, evicted: eviction.evicted.length, totalBytes: eviction.totalBytes, overCap: eviction.overCap ?? false, note: eviction.skipped },
  };
}

function loadModel(cache, args) {
  const file = args.model ? path.resolve(args.model) : path.join(cache.dir, 'model.json');
  const model = readJson(file);
  if (!model) throw new UsageError(`no model at ${file} — write it first (references/model-schema.md)`);
  const problems = validateModel(model);
  if (problems.length) throw new UsageError(`model problems in ${file}:\n- ${problems.join('\n- ')}`);
  return { model, file };
}

async function cmdMap(args) {
  const { root, cache, graph } = await extract(args.repo ?? process.cwd());
  const { model } = loadModel(cache, args);
  const changes = args.changes || args['open-changes'] ? readJson(path.join(cache.dir, 'changes.json')) : null;
  if ((args.changes || args['open-changes']) && !changes) throw new UsageError('no changes recorded — run `changes` first');
  let open = typeof args.open === 'string' ? args.open.split(',').map((s) => s.trim()).filter(Boolean) : [];
  if (args['open-changes']) open = [...new Set([...open, ...groupsWithChanges(model, graph.files, changes.files.map((c) => c.path))])];
  const view = buildView(model, graph, { open });
  const folded = changes ? foldChanges(view, changes.files) : undefined;
  const text = withComment(renderStructure(view, { changes: folded, summaries: Boolean(args.summaries) }), provenance(root, graph.stamp));
  writeAtomic(path.join(cache.dir, 'map.mmd'), text);
  const notes = viewWarnings(view, { maxEdges: intArg(args['max-edges'], 'max-edges') });
  if (view.unplaced.length) notes.push(`unplaced: ${view.unplaced.slice(0, 15).join(', ')}${view.unplaced.length > 15 ? ' …' : ''}`);
  const unmatched = Object.entries(view.unmatchedExternals).sort((a, b) => b[1] - a[1]).slice(0, 10);
  if (unmatched.length) notes.push(`outside packages not in the model: ${unmatched.map(([k, n]) => `${k}(${n})`).join(', ')}`);
  if (folded?.outside.length) notes.push(`changed files off the map (excluded or unplaced): ${folded.outside.slice(0, 20).join(', ')}${folded.outside.length > 20 ? ' …' : ''}`);
  if (changes) notes.push(`changes from ${changes.source}: ${changes.files.length} file(s)`);
  return { text, notes };
}

async function cmdChanges(args) {
  const { root, git, cache } = await extract(args.repo ?? process.cwd());
  let files;
  let source;
  if (args.pr) {
    const n = intArg(args.pr, 'pr');
    if (!onPath('gh')) throw new UsageError('--pr needs the gh CLI; use --range BASE..HEAD on a local clone instead');
    // pulls/{n}/files pages to 3000 files; `gh pr view --json files` stops at 100
    const tsv = run('gh', ['api', '--paginate', `repos/{owner}/{repo}/pulls/${n}/files`, '--jq', '.[] | [.status, .filename, .additions, .deletions, (.previous_filename // "")] | @tsv'], root);
    files = ghChanges(tsv);
    source = `PR #${n} (gh)`;
    if (files.length >= 3000) process.stderr.write('warning: GitHub returns at most 3000 files for a pull request; the list may be cut\n');
  } else if (args.range) {
    if (!git) throw new UsageError('--range needs a git repository');
    files = gitChanges(run('git', ['diff', '--name-status', '-M', args.range], root), run('git', ['diff', '--numstat', '-M', args.range], root));
    source = `git ${args.range}`;
  } else if (args.working) {
    if (!git) throw new UsageError('--working needs a git repository');
    const untracked = run('git', ['ls-files', '--others', '--exclude-standard'], root).split('\n').filter(Boolean);
    files = gitChanges(run('git', ['diff', '--name-status', '-M', 'HEAD'], root), run('git', ['diff', '--numstat', '-M', 'HEAD'], root), untracked);
    // git diff cannot count lines of a file it does not track; count them here so new files weigh in
    for (const f of files) {
      const abs = path.join(root, f.path);
      if (untracked.includes(f.path) && fs.statSync(abs).size <= MAX_FILE_BYTES) f.add = fs.readFileSync(abs, 'utf8').split('\n').length;
    }
    source = 'working tree vs HEAD';
  } else {
    throw new UsageError('changes needs --pr N, --range BASE..HEAD or --working');
  }
  writeAtomic(path.join(cache.dir, 'changes.json'), JSON.stringify({ source, files }, null, 2));
  return { source, files: files.length, added: files.filter((f) => f.status === 'A').length, deleted: files.filter((f) => f.status === 'D').length, list: files.slice(0, 50).map((f) => `${f.status} ${f.path} +${f.add} −${f.del}`) };
}

async function cmdFocus(args) {
  const { root, cache, graph } = await extract(args.repo ?? process.cwd());
  const modelFile = path.join(cache.dir, 'model.json');
  const model = readJson(modelFile);
  const assigned = model && !validateModel(model).length ? assignFiles(model, graph.files) : { owner: new Map(), excluded: [] };
  const { owner } = assigned;
  const excluded = new Set(assigned.excluded);
  const nameOf = new Map();
  const index = (groups, chainNames = []) => {
    for (const g of groups ?? []) { nameOf.set(g.id, [...chainNames, g.name].join(' / ')); index(g.children, [...chainNames, g.name]); }
  };
  index(model?.groups);
  const groupName = (f) => {
    const chain = owner.get(f);
    if (chain) return nameOf.get(chain[chain.length - 1]);
    return excluded.has(f) ? 'Off the map (excluded, e.g. tests)' : null;
  };
  const notes = [];
  if (onPath('codegraph')) notes.push('codegraph is installed — for call-level answers run `codegraph callers|impact <symbol> --json` (after `codegraph init`)');
  if (args.file) {
    if (!graph.files.includes(args.file)) throw new UsageError(`${args.file} is not a source file in the graph (paths are repo-relative)`);
    const { nodes, edges } = fileFocus(graph, args.file, intArg(args.depth, 'depth') ?? 2);
    const list = [...nodes].sort((a, b) => a[1] - b[1]).map(([file, hop]) => ({ file, role: hop === 0 ? 'focus' : hop < 0 ? 'dependency' : 'user' }));
    const { text, dropped } = renderFocus({ nodes: list, edges }, groupName, { title: `Who depends on ${args.file}` });
    if (dropped) notes.push(`${dropped} file(s) left off the chart`);
    notes.push(`importers by hop: ${[...nodes].filter(([, h]) => h > 0).length}, imported by it: ${[...nodes].filter(([, h]) => h < 0).length}`);
    return { text: withComment(text, provenance(root, graph.stamp)), notes };
  }
  if (args.symbol) {
    const name = args.symbol;
    // only files containing the name can declare or mention it, so only those are parsed again
    const sources = readSources(root, graph.allFiles ?? graph.files).filter((s) => s.text.includes(name));
    const { facts } = await extractFacts(sources, { grammars: await openGrammars() });
    const textOf = new Map(sources.map((s) => [s.path, s.text]));
    for (const f of facts) {
      if (f.extractor !== 'regex') continue;
      // no grammar read this file: fall back to declaration patterns and whole-word text
      const t = textSymbolFocus([{ path: f.path, text: textOf.get(f.path) }], name);
      if (t.defs.length) f.defs = [{ name, kind: 'text' }];
      if (t.users.length) f.refs = [name];
    }
    const { defs, users } = symbolFocus(facts, name, graph);
    const approximate = facts.some((f) => f.extractor === 'regex');
    if (!defs.length) notes.push(`no declaration of "${name}" found`);
    const edges = users.flatMap((u) => defs.map((d) => ({ from: u.file, to: d, label: u.suspect ? 'no import — same name?' : undefined })));
    const nodes = [...defs.map((file) => ({ file, role: 'definition' })), ...users.map((u) => ({ file: u.file, role: 'user' }))];
    const { text, dropped } = renderFocus({ nodes, edges }, groupName, { title: `Who mentions ${name}${approximate ? ' (some files by text match)' : ''}` });
    if (dropped) notes.push(`${dropped} file(s) left off the chart`);
    const suspects = users.filter((u) => u.suspect);
    notes.push(`declared in: ${defs.join(', ') || 'none'}; mentioned in ${users.length} file(s), ${suspects.length} with no edge to a declaring file`);
    if (suspects.length) notes.push(`no edge (maybe a different ${name}): ${suspects.slice(0, 15).map((u) => u.file).join(', ')}${suspects.length > 15 ? ' …' : ''}`);
    return { text: withComment(text, provenance(root, graph.stamp)), notes };
  }
  throw new UsageError('focus needs --file PATH or --symbol NAME');
}

async function cmdPath(args) {
  if (typeof args.from !== 'string' || typeof args.to !== 'string') throw new UsageError('path needs --from PATH --to PATH');
  const { root, graph } = await extract(args.repo ?? process.cwd());
  for (const f of [args.from, args.to]) {
    if (!graph.files.includes(f)) throw new UsageError(`${f} is not a source file in the graph (paths are repo-relative)`);
  }
  let steps = pathBetween(graph, args.from, args.to);
  const notes = [];
  if (!steps) {
    steps = pathBetween(graph, args.to, args.from);
    if (!steps) return { text: '', notes: [`no chain of edges joins ${args.from} and ${args.to} in either direction`] };
    notes.push(`no chain from ${args.from} to ${args.to}; showing the reverse, ${args.to} depends on ${args.from}`);
  }
  const files = steps.length ? [steps[0].from, ...steps.map((s) => s.to)] : [args.from];
  const nodes = files.map((file, i) => ({ file, role: i === 0 || i === files.length - 1 ? 'focus' : 'dependency' }));
  const edges = steps.map((s) => ({ ...s, label: s.kind === 'import' ? undefined : s.kind }));
  const { text } = renderFocus({ nodes, edges }, () => null, { title: `Path ${files[0]} → ${files[files.length - 1]}`, maxFiles: files.length });
  notes.push(`${steps.length} step(s)`);
  return { text: withComment(text, provenance(root, graph.stamp)), notes };
}

async function cmdHubs(args) {
  const { graph } = await extract(args.repo ?? process.cwd());
  return hubs(graph, intArg(args.top, 'top') ?? 10);
}

async function cmdCheck(args) {
  const file = args._[1];
  if (!file) throw new UsageError('check needs a model file: check path/to/flow.model.mjs');
  const abs = path.resolve(file);
  const mod = await import(`${pathToFileURL(abs).href}?t=${Date.now()}`);
  const spec = mod.default ?? mod;
  const xstate = await loadXstate();
  const def = typeof spec === 'function' && xstate ? spec(xstate) : spec;
  if (xstate && !def?.machine) throw new UsageError(`${file} has no machine — write the model as references/states-model.md shows`);
  const model = fromMachine(xstate, def);
  const result = explore(model, { maxStates: intArg(args['max-states'], 'max-states') });
  const chart = chartOf(model, result);
  const { root, git } = repoRootOf(args.repo ?? process.cwd());
  const text = withComment(renderStates(chart), provenance(root, treeStamp(root, git)));
  const summary = report(model, result);
  const name = args.name ?? path.basename(abs).replace(/\.model\.mjs$|\.mjs$/, '');
  const cache = openRepoCache(root);
  const outDir = path.join(cache.dir, 'states', name);
  writeAtomic(path.join(outDir, 'chart.mmd'), text);
  writeAtomic(path.join(outDir, 'report.txt'), summary);
  touch(cache);
  evict(cache);
  const notes = [summary, `chart and report: ${outDir}`];
  if (chart.onlyBugPaths) notes.push(`more than 500 states — the chart draws only the paths to broken rules`);
  if (chart.arrows.length > 20) notes.push(`${chart.arrows.length} arrows (> 20) — coarsen view.state or return null from view.step for steps the reader does not need`);
  if (result.limitReached && onPath('fizz')) notes.push('state limit reached and FizzBee is installed — consider moving this model to a FizzBee spec');
  return { text, notes, broken: result.broken.size > 0 };
}

function cmdCache() {
  const cache = openRepoCache(process.cwd());
  touch(cache);
  const e = evict(cache);
  return { root: cache.root, maxBytes: cache.maxBytes, totalBytes: e.totalBytes, evicted: e.evicted, overCap: e.overCap ?? false, note: e.skipped };
}

// --- main ---

async function main(argv) {
  const args = parseArgs(argv);
  const cmd = args._[0];
  const print = (out) => {
    if (out.text !== undefined) {
      process.stdout.write(`${out.text}\n`);
      for (const n of out.notes ?? []) process.stderr.write(`${n}\n`);
    } else {
      process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
    }
  };
  switch (cmd) {
    case 'detect': print(cmdDetect()); return 0;
    case 'extract': print(await cmdExtract(args)); return 0;
    case 'map': print(await cmdMap(args)); return 0;
    case 'changes': print(await cmdChanges(args)); return 0;
    case 'focus': print(await cmdFocus(args)); return 0;
    case 'path': print(await cmdPath(args)); return 0;
    case 'hubs': print(await cmdHubs(args)); return 0;
    case 'check': { const out = await cmdCheck(args); print(out); return out.broken ? 1 : 0; }
    case 'cache': print(cmdCache()); return 0;
    default: throw new UsageError(`unknown command "${cmd ?? ''}" — detect | extract | map | changes | focus | path | hubs | check | cache`);
  }
}

// exitCode, not process.exit(): exiting while some tree-sitter grammars (css, objc, powershell,
// angular) are loaded aborts Node on Windows with a libuv assertion
main(process.argv.slice(2)).then(
  (code) => { process.exitCode = code; },
  (err) => {
    process.stderr.write(`code-map: ${err.message}\n`);
    process.exitCode = err instanceof UsageError || err instanceof RangeError ? 2 : 3;
  },
);
