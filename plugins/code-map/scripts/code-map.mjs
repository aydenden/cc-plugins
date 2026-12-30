#!/usr/bin/env node
/**
 * code-map CLI — the I/O side of the skill. Every decision lives in lib/ as a pure function; this
 * file reads the repo, runs git/gh, and reads and writes the cache.
 *
 * Usage: `code-map.mjs --help`, or `code-map.mjs <command> --help` for one command's options (HELP below).
 *
 * stdout carries the result (Mermaid, text or JSON); stderr carries warnings for the reader.
 * Exit codes: 0 ok · 1 a check found a broken rule, or something wrong with a pack · 2 usage or input error · 3 a tool or file failed.
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { isBuiltin } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { evict, extractorSalt, openRepoCache, readJson, touch, writeAtomic } from './lib/cache.mjs';
import { chartOf, compareExpect, DEFAULT_MAX_STATES, DEFAULT_PER_RULE, explore, pathTo, projectOnto, replay, replayReport, report, sequenceOf } from './lib/check.mjs';
import { packsFolder } from './lib/cache-policy.mjs';
import { fromChannels } from './lib/channels.mjs';
import { CHANGES_LISTED, ghChanges, gitChanges, summarize, worktreeFiles } from './lib/changes.mjs';
import { changeNotes, compareBoxes, compareDeps, depLine, depsOf, DEPS_LISTED, overlayDeps, summarizeDeps } from './lib/compare.mjs';
import { boxEdges, CUTS_SHOWN, findCycles } from './lib/cycles.mjs';
import { emit, provenanceLine } from './lib/emit.mjs';
import { blobOid, MAX_FILE_BYTES, mergeFacts, planFacts, unpackFact } from './lib/fact-cache.mjs';
import { extractInParallel, openPool, threadsFor } from './lib/fact-pool.mjs';
import { extractFacts } from './lib/facts.mjs';
import { DEFAULT_FOCUS_DEPTH, DEFAULT_TOP, fileFocus, hubs, injectionNotes, pathBetween, symbolFocus, textSymbolFocus } from './lib/focus.mjs';
import { buildGraph, isManifest, langOf, makeContext } from './lib/graph.mjs';
import { parseBatch, parseTree, rangeEnds } from './lib/git-tree.mjs';
import { BUILT_IN_PACKS, examplesOf, localPacks, readPack } from './lib/library-packs.mjs';
import { DI_KIND, LINK_KINDS } from './lib/link.mjs';
import { fromMachine, loadXstate } from './lib/machine.mjs';
import { openGrammars } from './lib/grammars.mjs';
import { assignFiles, buildView, busiestBoxes, DEFAULT_MAX_EDGES, foldChanges, groupsWithChanges, validateModel, viewWarnings } from './lib/model.mjs';
import { DEFAULT_NEIGHBOUR_DEPTH, query } from './lib/query.mjs';
import { exampleErrors, isOfApp, runExamples, sampleOf, unnamedCalls, wideWrites } from './lib/pack-check.mjs';

import { packageOf } from './lib/pack-rows.mjs';
import { choosePacks, hashOfPack, skippedText } from './lib/pack-scope.mjs';
import { relatedFiles } from './lib/related.mjs';
import { renderSequence, renderStates, renderStructure } from './lib/render.mjs';
import { subfolderOf } from './lib/repo.mjs';
import { DEFAULT_SKELETON_DEPTH, skeletonOf } from './lib/skeleton.mjs';

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'target', 'vendor', '.venv', 'venv', '__pycache__', '.next', 'out', 'coverage']);
/** Cycles `cycles` lists when no count is given. */
const DEFAULT_CYCLES = 10;
const TOOLS = ['git', 'gh', 'rg', 'codegraph', 'depcruise', 'fizz'];

class UsageError extends Error {}

// --- help ---

const OUTPUT_OPTIONS = [
  ['--format mermaid|text|json', 'mermaid draws a chart; text lists paths under their shared folder; json keeps whole paths'],
  ['--out FILE', 'also write the output to FILE'],
];
const ENV_OPTION = ['--env NAME=value,…', 'values for the environment variables a URL or key is built from; kept for later runs until others are given'];
const REPO_OPTION = ['--repo DIR', 'any folder inside the repository to read (default: the current directory); the whole repo is read from its git root — narrow with --prefix'];
// every command that reads the graph can rebuild it, so each takes what the graph is built from
const GRAPH_SOURCE = [ENV_OPTION, REPO_OPTION];
// one set of graph filters for every lens; lib/query.mjs gives them their meaning
const FILTER_OPTIONS = [
  ['--prefix a/,b/', 'only files under these folders'],
  ['--lang js,py', 'only files of these languages (as extract lists them)'],
  ['--exclude RE', 'drop files matching RE'],
  ['--focus RE', 'only files matching RE and their neighbours'],
  ['--focus-depth N', `hops of neighbours --focus keeps (default ${DEFAULT_NEIGHBOUR_DEPTH})`],
  ['--reaches RE', 'only files matching RE and everything that depends on them'],
  ['--fold-barrels', 'skip re-export-only files: an import of one goes to the files its names come from'],
];
const COLLAPSE_OPTION = ['--collapse N|RE', 'fold files into their first N folders, or into what RE matches (focus: with --file only)'];
const KINDS_OPTION = ['--kinds import,http,…', `follow only these edges: import, or a link kind (${LINK_KINDS.join(', ')}); all by default`];

/** Each command: what it does, and its options in the order a reader needs them. */
const HELP = {
  detect: { does: 'tools on PATH and the cache settings', options: [] },
  extract: {
    does: 'read the repo into <cache>/graph.json, reused while HEAD, the tree and code-map are unchanged',
    options: [...GRAPH_SOURCE],
  },
  map: {
    does: 'the structure map of the groups in model.json',
    options: [
      ['--open a,b', 'open these groups to show what is inside'],
      ['--changes', 'overlay the last `changes` result: changed boxes, and the arrows the change added (new) and dropped (gone)'],
      ['--open-changes', 'overlay it and open every group it touches'],
      ['--summaries', 'add each group summary to its box'],
      ['--max-edges N', `warn above N arrows (default ${DEFAULT_MAX_EDGES})`],
      ['--model FILE', 'a model.json other than the cached one'],
      ...FILTER_OPTIONS, ...OUTPUT_OPTIONS, ...GRAPH_SOURCE,
    ],
  },
  changes: {
    does: 'record changed files and the dependencies the change adds and drops, for map --changes; prints counts by status and folder',
    options: [
      ['--pr N', 'a GitHub pull request (needs gh)'],
      ['--range A..B', 'a git range on a local clone'],
      ['--working', 'the working tree against HEAD'],
      ['--all', `list every file, not the first ${CHANGES_LISTED}, and every dependency, not the first ${DEPS_LISTED} added and dropped`],
      ...GRAPH_SOURCE,
    ],
  },
  focus: {
    does: 'who depends on a file, or who mentions a symbol',
    options: [
      ['--file PATH', 'a repo-relative file'],
      ['--symbol NAME', 'a name declared somewhere in the repo'],
      ['--depth N', `hops of importers to follow (default ${DEFAULT_FOCUS_DEPTH})`],
      ['--model FILE', 'a model.json other than the cached one, for group names'],
      KINDS_OPTION, ...FILTER_OPTIONS, COLLAPSE_OPTION, ...OUTPUT_OPTIONS, ...GRAPH_SOURCE,
    ],
  },
  related: {
    does: 'files to look at next from one file: the ones most closely joined to it by imports, either way',
    options: [
      ['--file PATH', 'a repo-relative file to start from'],
      ['--top N', `how many to list, most related first (default ${DEFAULT_TOP})`],
      ['--model FILE', 'a model.json other than the cached one, for group names'],
      ...FILTER_OPTIONS, ...OUTPUT_OPTIONS, ...GRAPH_SOURCE,
    ],
  },
  path: { does: 'the shortest chain of edges between two files, across integration links too', options: [['--from PATH', ''], ['--to PATH', ''], KINDS_OPTION, ...FILTER_OPTIONS, ...OUTPUT_OPTIONS, ...GRAPH_SOURCE] },
  skeleton: {
    does: 'a state model to start from: a region per group and an event at each end of every key whose integration links a flow from a file crosses; no rules',
    options: [
      ['--from PATH', 'the file the flow starts in'],
      ['--depth N', `hops of edges and links to follow (default ${DEFAULT_SKELETON_DEPTH})`],
      ['--out FILE', 'also write the model to FILE'],
      ['--model FILE', 'a model.json other than the cached one; its groups are the regions (top folders without one)'],
      ['--keep-barrels', 'walk through re-export-only files to everything they pass on; without it they are folded, as by --fold-barrels, unless --from is one'],
      KINDS_OPTION, ...FILTER_OPTIONS, ...GRAPH_SOURCE,
    ],
  },
  orphans: {
    does: 'keys of shared state that are written, invalidated or removed and that no read was found for: a misspelt key, or a write left over; the filters pick the writes, reads are looked for everywhere; actions and store paths are not looked at',
    options: [
      ['--format text|json', 'text by default'],
      ...FILTER_OPTIONS, ...GRAPH_SOURCE,
    ],
  },
  hubs: { does: 'files with the most incoming and outgoing edges', options: [['--top N', `how many of each (default ${DEFAULT_TOP})`], ...FILTER_OPTIONS, COLLAPSE_OPTION, ...OUTPUT_OPTIONS, ...GRAPH_SOURCE] },
  cycles: {
    does: `files that depend on each other in a circle, and up to ${CUTS_SHOWN} dependencies to cut to end each circle`,
    options: [
      ['--groups', 'cycles between the groups in model.json instead of files'],
      ['--open a,b', 'with --groups: open these groups, as map does'],
      ['--model FILE', 'with --groups: a model.json other than the cached one'],
      ['--top N', `how many cycles to list, largest first (default ${DEFAULT_CYCLES})`],
      ...FILTER_OPTIONS, COLLAPSE_OPTION, ...OUTPUT_OPTIONS, ...GRAPH_SOURCE,
    ],
  },
  check: {
    does: 'explore a state model (MODEL.mjs: one machine, or machines that message each other) for broken rules; exits 1 when one breaks',
    options: [
      ['--name NAME', 'name of the result folder (default: the model file name)'],
      ['--out DIR', 'write chart.mmd, report.txt and sequence-<rule>.mmd here (default: <cache>/states/<name>/)'],
      ['--region NAME', 'chart one parallel region, or one machine of a model of machines'],
      ['--max-states N', `stop exploring after N states (default: the model's maxStates, else ${DEFAULT_MAX_STATES})`],
      ['--per-rule N', `counterexamples kept per broken rule, one per state label (default ${DEFAULT_PER_RULE})`],
      ['--expect FILE', 'JSON of {"Rule": "holds"|"breaks"}; exit 1 only when a verdict differs from it'],
      ['--replay FILE', 'walk a JSON trace of events instead of exploring; writes replay.txt and sequence.mmd, exits 1 if it breaks a rule or leaves the model'],
      REPO_OPTION,
    ],
  },
  packs: {
    does: 'the rules by which state libraries are read (list, todo, check, try, add): a pack is a JSON file of them, and one kept on this machine reads a library code-map does not know',
    options: [
      ['list', 'the packs, whose they are, and whether this repository uses them'],
      ['todo', 'the packages no pack is about, and the functions called of the others that their pack does not name'],
      ['check FILE', 'what is wrong with a pack: its form, its examples (FILE with .examples.json for .json), the functions called here that it does not name; exits 1 when something is'],
      ['try FILE', 'the links a pack makes in this repository, a sample of them with the code of both ends; keeps nothing'],
      ['add FILE', 'check a pack and keep it on this machine, for every repository'],
      ['--package NAME', 'todo: the functions called of this package'],
      REPO_OPTION,
    ],
  },
  cache: { does: 'where the cache is, how big, and evict now', options: [] },
};

const EXIT_CODES = 'exit codes: 0 ok · 1 a check found a broken rule, or something wrong with a pack · 2 usage or input error · 3 a tool or file failed';

function helpText(cmd) {
  const optionLines = (options) => {
    const width = Math.max(0, ...options.map(([flag]) => flag.length)) + 2;
    return options.map(([flag, what]) => `  ${flag.padEnd(width)}${what}`.trimEnd());
  };
  if (cmd) {
    const h = HELP[cmd];
    return [`code-map ${cmd}${{ check: ' MODEL.mjs', packs: ' list|todo|check|try|add [FILE]' }[cmd] ?? ''} — ${h.does}`, ...(h.options.length ? ['', 'options:', ...optionLines(h.options)] : []), '', EXIT_CODES].join('\n');
  }
  const width = Math.max(...Object.keys(HELP).map((c) => c.length)) + 2;
  const taking = (option) => Object.keys(HELP).filter((c) => HELP[c].options.includes(option)).join(', ');
  return [
    'code-map <command> [options]   ·   code-map <command> --help for its options',
    '',
    'commands:',
    ...Object.entries(HELP).map(([c, h]) => `  ${c.padEnd(width)}${h.does}`),
    '',
    `output options (${taking(OUTPUT_OPTIONS[0])}):`,
    ...optionLines(OUTPUT_OPTIONS),
    '',
    `graph filters (${taking(FILTER_OPTIONS[0])}):`,
    ...optionLines(FILTER_OPTIONS),
    '',
    `--collapse (${taking(COLLAPSE_OPTION)}):`,
    ...optionLines([COLLAPSE_OPTION]),
    '',
    EXIT_CODES,
  ].join('\n');
}

// --- arguments ---

function parseArgs(argv) {
  const args = { _: [], argv };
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

const listArg = (v) => (typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : undefined);

/** `--env A=x,B=y` as an object; undefined when not given. */
function envArg(args) {
  if (args.env === undefined) return undefined;
  const pairs = listArg(args.env === true ? '' : args.env) ?? [];
  const bad = pairs.find((p) => !/^[A-Za-z_]\w*=/.test(p));
  if (bad !== undefined || !pairs.length) throw new UsageError(`--env needs NAME=value pairs separated by commas, got "${args.env}"`);
  return Object.fromEntries(pairs.map((p) => [p.slice(0, p.indexOf('=')), p.slice(p.indexOf('=') + 1)]));
}

const EDGE_KINDS = ['import', ...LINK_KINDS];

function kindsArg(args) {
  if (args.kinds === undefined) return undefined;
  const kinds = listArg(args.kinds === true ? '' : args.kinds) ?? [];
  const bad = kinds.find((k) => !EDGE_KINDS.includes(k));
  if (bad !== undefined || !kinds.length) throw new UsageError(`--kinds: "${bad ?? args.kinds}" is not one of ${EDGE_KINDS.join(', ')}`);
  return kinds;
}

/**
 * The graph a lens reads: the extracted one cut down by the filter options.
 * @param {{withCollapse?: boolean, joinLinks?: boolean}} [opts] whether --collapse folds this graph
 *   too; whether integration links join the edges, which --kinds then picks from
 */
function filtered(graph, args, { withCollapse = false, joinLinks = false } = {}) {
  for (const name of ['exclude', 'focus', 'reaches', ...(withCollapse ? ['collapse'] : [])]) checkPattern(args, name);
  if (!withCollapse && args.collapse !== undefined) throw new UsageError(`--collapse works in focus --file, hubs and cycles only`);
  if (!joinLinks && args.kinds !== undefined) throw new UsageError(`--kinds works in focus --file and path only`);
  return query(graph, {
    joinLinks,
    kinds: kindsArg(args),
    foldBarrels: Boolean(args['fold-barrels']),
    prefix: listArg(args.prefix),
    lang: listArg(args.lang),
    exclude: args.exclude,
    focus: args.focus,
    depth: args['focus-depth'] === '0' ? 0 : intArg(args['focus-depth'], 'focus-depth'),
    reaches: args.reaches,
    collapse: withCollapse ? args.collapse : undefined,
  });
}

function checkPattern(args, name) {
  if (args[name] === undefined) return;
  if (typeof args[name] !== 'string') throw new UsageError(`--${name} needs a value`);
  try { new RegExp(args[name]); } catch (err) { throw new UsageError(`--${name}: ${err.message}`); }
}

/**
 * An argument in single quotes, which bash and PowerShell both take literally; null for a value
 * holding a single quote, since the two shells escape it differently.
 */
const quoted = (s) => (s.includes("'") ? null : `'${s}'`);

/** A file the user named must survive the filters, or the lens would answer about nothing. */
function requireFile(view, file) {
  if (view.files.includes(file)) return;
  throw new UsageError(`${file} is not in the graph the filters leave (paths are repo-relative)`);
}

// --- process helpers ---

function run(cmd, argv, cwd, { allowFail = false, input, env } = {}) {
  // windowsHide: without it every git call flashes a console window when the host has none
  const r = spawnSync(cmd, argv, { cwd, input, env: env && { ...process.env, ...env }, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, windowsHide: true });
  if (r.error) throw new Error(`${cmd} could not start: ${r.error.message}`);
  if (r.status !== 0 && !allowFail) throw new Error(`${cmd} ${argv.join(' ')} failed (${r.status}): ${r.stderr.trim()}`);
  return r.status === 0 ? r.stdout : null;
}

/**
 * Start a command and collect its output, so independent git calls can run at the same time.
 * @param {{input?: string, raw?: boolean}} [opts] raw: give stdout as a Buffer, not text
 * @returns {Promise<{status: number|null, stdout: string|Buffer, stderr: string}>}
 */
function runAsync(cmd, argv, cwd, { input, raw = false } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, argv, { cwd, windowsHide: true });
    const out = [];
    const err = [];
    p.stdout.on('data', (b) => out.push(b));
    p.stderr.on('data', (b) => err.push(b));
    p.on('error', (e) => reject(new Error(`${cmd} could not start: ${e.message}`)));
    p.on('close', (status) => resolve({ status, stdout: raw ? Buffer.concat(out) : Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') }));
    if (input !== undefined) {
      // a command that fails before reading its input breaks the pipe; its status and stderr say why
      p.stdin.on('error', (e) => { if (e.code !== 'EPIPE' && e.code !== 'EOF') reject(e); });
      p.stdin.end(input);
    }
  });
}

const succeeded = (cmd, argv) => (r) => {
  if (r.status !== 0) throw new Error(`${cmd} ${argv.join(' ')} failed (${r.status}): ${r.stderr.trim()}`);
  return r.stdout;
};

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

const STATUS = ['status', '--porcelain', '-z', '--untracked-files=all'];
const STAGE = ['ls-files', '-s', '-z'];

/**
 * The repo a folder is in and its HEAD, with `git status` started alongside: porcelain status
 * names paths from the repo root whatever folder it runs in, so it need not wait for the root.
 * @returns {Promise<{root: string, git: boolean, head: string|null, status: Promise<string>|null, calls: number}>}
 *   status: the porcelain listing, null outside git; calls: git processes started
 */
async function openRepo(dir) {
  const status = runAsync('git', STATUS, dir);
  const top = await runAsync('git', ['rev-parse', '--show-toplevel', 'HEAD'], dir);
  if (top.status === 0) {
    const [root, head] = top.stdout.trim().split('\n');
    noteSubfolder(dir, root);
    return { root, git: true, head, status: status.then(succeeded('git', STATUS)), calls: 2 };
  }
  // HEAD names no commit yet, or the folder is in no repo — then status fails too
  const s = await status;
  if (s.status !== 0) return { root: path.resolve(dir), git: false, head: null, status: null, calls: 2 };
  const root = run('git', ['rev-parse', '--show-toplevel'], dir).trim();
  noteSubfolder(dir, root);
  return { root, git: true, head: 'no-head', status: Promise.resolve(s.stdout), calls: 3 };
}

/**
 * Warn when the folder is below the repo root: the whole repo is read anyway, so a subfolder
 * narrows nothing. Written straight to stderr because a JSON result drops its notes.
 */
function noteSubfolder(dir, root) {
  // git reports the root with links resolved, so the folder is resolved the same way
  let real;
  try { real = fs.realpathSync.native(path.resolve(dir)); } catch { return; }
  const sub = subfolderOf(real, root, { caseless: process.platform === 'win32' || process.platform === 'darwin' });
  if (sub) process.stderr.write(`note: code-map reads the whole repo ${root}, not ${sub} — narrow with --prefix ${sub}\n`);
}

/**
 * What a provenance line and the cached graph record of the tree: HEAD, and whether it is dirty.
 * @returns {Promise<{head: string, dirty: boolean, status: string}|null>} null outside git
 */
async function treeStamp(repo) {
  if (!repo.git) return null;
  const status = await repo.status;
  return { head: repo.head, dirty: status.length > 0, status };
}

const stagedFiles = (root) => runAsync('git', STAGE, root).then(succeeded('git', STAGE));

/**
 * Every file of the working tree, and the blob ids git holds for the unedited tracked ones.
 * @param {{status: string}|null} stamp from treeStamp; null outside git
 * @param {string|null} staged `git ls-files -s -z` of the repo; null outside git
 * @returns {{files: string[], oids: Map<string, string>}}
 */
function listFiles(root, stamp, staged) {
  if (stamp) return worktreeFiles(staged, stamp.status);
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

/**
 * Facts for every source file, parsing only those whose blob changed since the cached extract.
 * @param {Map<string, string>} known blob ids git already holds, by path
 * @param {{salt: string, choice: ReturnType<typeof choosePacks>, pool?: ReturnType<typeof openPool>|null, keep?: boolean}} opts salt: names the
 *   extractor build, from extractorSalt(); choice: the packs to read by; keep: false to leave the cached facts as they are
 * @returns {Promise<{facts: object[], extractors: Record<string, string>, stats: {parsed: number, reused: number}, work: Work}>}
 */
async function extractWithCache(root, files, known, cache, { salt, choice, pool = null, keep = true }) {
  try {
    return await extractWith(root, files, known, cache, { salt, choice, pool, keep });
  } finally {
    // a pool opened ahead and left unused, or a run that failed: its workers would keep the process alive
    await pool?.close();
  }
}

/**
 * Workers started while the files are listed and hashed, when every file is sure to be parsed —
 * no facts are cached — and there are enough of them to share.
 * @returns {ReturnType<typeof openPool>|null}
 */
function earlyPool(files, cache) {
  if (fs.existsSync(path.join(cache.dir, 'facts.json'))) return null;
  const threads = threadsFor(files.filter((f) => langOf(f)).length);
  return threads > 1 ? openPool(threads) : null;
}

/** A file with the packs that hold for it, where those are not all. */
const heldFor = (choice, file) => { const packs = choice.namesFor(file); return { path: file, ...(packs && { packs }) }; };

async function extractWith(root, files, known, cache, { salt, choice, pool, keep }) {
  const { packs } = choice;
  const small = (f) => fs.statSync(path.join(root, f)).size <= MAX_FILE_BYTES;
  const bytes = new Map();
  const read = (f) => {
    if (!bytes.has(f)) bytes.set(f, fs.readFileSync(path.join(root, f)));
    return bytes.get(f);
  };
  const keyed = [];
  for (const f of files) {
    if (!langOf(f)) continue;
    let oid = known.get(f);
    if (!oid) {
      if (!small(f)) continue;
      oid = blobOid(read(f));
    }
    keyed.push({ ...heldFor(choice, f), oid });
  }
  const factsFile = path.join(cache.dir, 'facts.json');
  const prev = readJson(factsFile);
  // a reused file had the same blob when it was parsed, so its size was checked then
  const { reused, toParse } = planFacts(keyed, prev, salt, { packs, textOf: (f) => read(f).toString('utf8') });
  // a file read already for its blob id goes as text; the rest are read, and the oversized ones
  // skipped, by the thread that parses them
  const sources = toParse.map((f) => ({ ...heldFor(choice, f), ...(bytes.has(f) ? { text: read(f).toString('utf8') } : { file: path.join(root, f) }) }));
  // the cached facts feed only the graph, so they leave out what it never reads
  const opts = { maxBytes: MAX_FILE_BYTES, forGraph: true, packs };
  const done = pool && sources.length ? await pool.extract(sources, opts) : await extractInParallel(sources, opts);
  const { facts: parsed, parser, workers } = done;
  const merged = mergeFacts(keyed, reused, parsed, salt, packs);
  const unchanged = !parsed.length && prev?.salt === salt && JSON.stringify(prev.packs) === JSON.stringify(merged.cache.packs) && Object.keys(prev.entries).length === merged.facts.length;
  // written before the graph is built, so nothing the graph adds to a fact is cached with it
  if (keep && !unchanged) writeAtomic(factsFile, JSON.stringify(merged.cache));
  return {
    facts: merged.facts,
    extractors: merged.extractors,
    stats: { parsed: parsed.length, reused: reused.size },
    work: { read: bytes.size + done.read, parsed: parsed.length, parser, workers },
  };
}

/**
 * What an extract cost, in steps rather than time, so a test can hold it without a clock.
 * @typedef {{read: number, parsed: number, parser: boolean, workers: number, git?: number}} Work
 *   read: source files read from disk; parsed: of those, parsed; parser: a parser runtime started;
 *   git: git processes the extract started
 */
const NO_WORK = { read: 0, parsed: 0, parser: false, workers: 0 };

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

/**
 * Where an output came from, for emit(): the command as typed, the commit, the graph it read, now.
 * @param {{_: string[], argv: string[]}} args
 * @param {{stamp: {head: string, dirty: boolean}|null, builtAt?: string, links?: object[], packs?: PacksOf}} graph
 * @returns {import('./lib/emit.mjs').Provenance}
 */
function provenanceOf(args, { stamp, builtAt, links = [], packs }) {
  const found = new Set(links.map((l) => l.by).filter(Boolean));
  const local = (packs?.held ?? []).filter((p) => found.has(p.name)).map(packId);
  return {
    version: PLUGIN_VERSION,
    command: args._[0],
    args: args.argv.slice(1),
    head: stamp?.head ?? null,
    dirty: stamp?.dirty ?? false,
    builtAt: builtAt ?? null,
    at: new Date().toISOString(),
    ...(local.length && { packs: local }),
  };
}

// --- packs ---

/** The packs of this machine, read once. */
let onMachine;
const PACKS_DIR = packsFolder(process.env, os.homedir());
const ownPacks = () => (onMachine ??= localPacks(PACKS_DIR));

/** What tells one choice of packs from another before the repository is read. */
const packsKey = ({ packs, broken }) => [...packs, ...BUILT_IN_PACKS].map(hashOfPack).concat(broken).join();

/**
 * What the graph keeps of the packs it was read by.
 * @typedef {{key: string, held: Array<{name: string, hash: string, local?: true, packages: string[], gaps?: string[]}>, replaced: string[], skipped: string[], broken: string[]}} PacksOf
 *   replaced, skipped, broken: what is to be said of packs not used, or not in full
 */
function packsOf({ packs, replaced, skipped }) {
  const own = ownPacks();
  return {
    key: packsKey(own),
    held: packs.map((p) => ({ name: p.name, hash: hashOfPack(p), ...(p.local && { local: true }), ...(p.gaps && { gaps: p.gaps }), packages: Object.keys(p.packages) })),
    replaced: replaced.map((r) => `${r.name}: ${r.by} takes its place for ${r.packages.join(', ')}`),
    skipped: skipped.map(skippedText),
    broken: own.broken,
  };
}

const packId = ({ name, hash }) => `${name}@${hash}`;

const gapNotes = (packs) => packs.filter((p) => p.gaps?.length).map((p) => `  ${p.name} does not see: ${p.gaps.join('; ')}`);

/** What a reader of links must know of the packs: which are of this machine, what those cannot say, and which were not used. */
function packNotes({ packs }, edges) {
  if (!packs) return [];
  const found = new Set(edges.map((e) => e.by).filter(Boolean));
  const local = packs.held.filter((p) => found.has(p.name));
  return [
    ...(local.length ? [`* found by a pack of this machine: ${local.map(packId).join(', ')}`] : []),
    ...gapNotes(local),
    ...[...packs.skipped, ...packs.broken].map((s) => `pack not used — ${s}`),
  ];
}

/** Print a result in the format asked for, and copy it to --out when given. */
function output(result, args, provenance, { defaultFormat = 'mermaid' } = {}) {
  let out;
  try {
    out = emit(result, { format: typeof args.format === 'string' ? args.format : defaultFormat, provenance });
  } catch (err) {
    if (err instanceof RangeError) throw new UsageError(`--format: ${err.message}`);
    throw err;
  }
  if (typeof args.out === 'string') writeAtomic(path.resolve(args.out), `${out.text}\n`);
  return out;
}

// --- commands ---

function cmdDetect() {
  const tools = Object.fromEntries(TOOLS.map((t) => [t, onPath(t)]));
  const cache = openRepoCache(process.cwd());
  return { tools, cache: { root: cache.root, maxBytes: cache.maxBytes } };
}

/** The text of every manifest among the files, by path. */
const manifestsOf = (root, files) => Object.fromEntries(files.filter(isManifest).map((f) => [f, fs.readFileSync(path.join(root, f), 'utf8')]));

const sameEnv = (a = {}, b = {}) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

/**
 * The cached graph, extracted again when the tree, code-map or the environment values differ.
 * @param {Record<string, string>} [given] `--env` values; the cached graph's when not given
 */
async function extract(repoDir, given) {
  const repo = await openRepo(repoDir);
  const { root, git } = repo;
  const cache = openRepoCache(root);
  const graphFile = path.join(cache.dir, 'graph.json');
  const prev = readJson(graphFile);
  let graph = prev;
  let reused = false;
  let factCache = null;
  let work = NO_WORK;
  let calls = repo.calls;
  const salt = extractorSalt();
  const env = given ?? prev?.env ?? {};
  // a graph from another build of code-map may hold edges this build would not draw
  const fits = prev && git && prev.stamp?.head === repo.head && !prev.stamp?.dirty && prev.salt === salt && prev.packs?.key === packsKey(ownPacks()) && sameEnv(prev.env, env);
  // only a dirty tree, which status has yet to tell, can still rule the cached graph out
  const listing = git && !fits ? stagedFiles(root) : null;
  const stamp = await treeStamp(repo);
  if (fits && !stamp.dirty) {
    reused = true;
  } else {
    const staged = git ? await (listing ?? stagedFiles(root)) : null;
    if (git) calls++;
    const { files, oids } = listFiles(root, stamp, staged);
    const pool = earlyPool(files, cache);
    const manifests = manifestsOf(root, files);
    const choice = choosePacks({ builtIn: BUILT_IN_PACKS, local: ownPacks().packs, manifests });
    const { stats, work: done, ...facts } = await extractWithCache(root, files, oids, cache, { salt, choice, pool });
    factCache = stats;
    work = done;
    const g = buildGraph(facts, makeContext(files, manifests), { env, packs: choice.packs });
    graph = { repo: root, stamp: stamp && { head: stamp.head, dirty: stamp.dirty }, salt, packs: packsOf(choice), env, builtAt: new Date().toISOString(), ...g, allFiles: files };
    writeAtomic(graphFile, JSON.stringify(graph));
  }
  touch(cache);
  const eviction = evict(cache);
  return { root, git, cache, graph, reused, factCache, work: { ...work, git: calls }, eviction };
}

async function cmdExtract(args) {
  const { root, cache, graph, reused, factCache, work, eviction } = await extract(args.repo ?? process.cwd(), envArg(args));
  const modelFile = path.join(cache.dir, 'model.json');
  const externals = Object.entries(graph.externals).sort((a, b) => b[1].length - a[1].length).slice(0, 20).map(([k, v]) => `${k} (${v.length})`);
  const folders = {};
  for (const f of graph.files) {
    const top = f.includes('/') ? f.split('/').slice(0, 2).join('/') : '.';
    folders[top] = (folders[top] ?? 0) + 1;
  }
  const { replaced, skipped, broken } = graph.packs;
  const local = graph.packs.held.filter((p) => p.local).map(packId);
  const packs = Object.fromEntries(Object.entries({ local, replaced, skipped, broken }).filter(([, said]) => said.length));
  return {
    repo: root,
    reused,
    factCache,
    work,
    sourceFiles: graph.files.length,
    langs: graph.langs,
    extractors: graph.extractors,
    edges: graph.edges.length,
    links: graph.links?.length ?? 0,
    unresolved: graph.unresolved?.length ?? 0,
    unsure: (graph.unsure ?? []).reduce((n, u) => n + u.count, 0),
    ...(Object.keys(packs).length && { packs }),
    folders: Object.fromEntries(Object.entries(folders).sort((a, b) => b[1] - a[1]).slice(0, 30)),
    topExternals: externals,
    // .NET projects and what each references: where the model's containers usually lie
    ...(Object.keys(graph.projects ?? {}).length && { projects: graph.projects }),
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
  const { cache, graph: extracted } = await extract(args.repo ?? process.cwd(), envArg(args));
  const { model } = loadModel(cache, args);
  const graph = filtered(extracted, args);
  const changes = args.changes || args['open-changes'] ? readJson(path.join(cache.dir, 'changes.json')) : null;
  if ((args.changes || args['open-changes']) && !changes) throw new UsageError('no changes recorded — run `changes` first');
  let open = typeof args.open === 'string' ? args.open.split(',').map((s) => s.trim()).filter(Boolean) : [];
  if (args['open-changes']) open = [...new Set([...open, ...groupsWithChanges(model, graph.files, changes.files.map((c) => c.path))])];
  const view = buildView(model, graph, { open });
  const folded = changes ? foldChanges(view, changes.files) : undefined;
  const compared = changes?.deps?.base ? changedArrows(changes, view, args) : null;
  const drawn = compared ? overlayDeps(view, compared.boxes) : view;
  const mermaid = renderStructure(drawn, { changes: folded, summaries: Boolean(args.summaries) });
  const nameOf = (n) => view.byId.get(n)?.group.name ?? [...(model.actors ?? []), ...(model.outside ?? [])].find((x) => x.id === n)?.name ?? n;
  const node = (n) => (n.startsWith('file:') ? { id: n.slice(5) } : { id: n, label: nameOf(n), count: view.fileCount.get(n) ?? 0 });
  const result = {
    title: model.name ?? 'System',
    mermaid,
    nodes: drawn.nodes.map(node),
    edges: drawn.edges.map((e) => ({
      from: node(e.from).id, to: node(e.to).id, ...(e.label ? { label: e.label } : {}), ...(e.change && { change: e.change, imports: e.deps.map(depLine) }),
    })),
  };
  const { text } = output(result, args, provenanceOf(args, graph));
  if (typeof args.format !== 'string' || args.format === 'mermaid') writeAtomic(path.join(cache.dir, 'map.mmd'), text);
  const maxEdges = intArg(args['max-edges'], 'max-edges') ?? DEFAULT_MAX_EDGES;
  const notes = viewWarnings(view, { maxEdges });
  if (view.edges.length > maxEdges) {
    // proposed, not drawn: one chart per answer keeps each one readable
    const keep = [...(args.model ? ['--model', args.model] : []), ...(typeof args.open === 'string' ? ['--open', args.open] : [])];
    for (const b of busiestBoxes(view)) {
      const argv = ['--focus', b.pattern, ...keep].map((a, i) => (i % 2 ? quoted(a) : a));
      if (!argv.includes(null)) notes.push(`  code-map map ${argv.join(' ')}  # ${b.name}: ${b.arrows} arrows`);
    }
  }
  if (view.unplaced.length) notes.push(`unplaced: ${view.unplaced.slice(0, 15).join(', ')}${view.unplaced.length > 15 ? ' …' : ''}`);
  const unmatched = Object.entries(view.unmatchedExternals).sort((a, b) => b[1] - a[1]).slice(0, 10);
  if (unmatched.length) notes.push(`outside packages not in the model: ${unmatched.map(([k, n]) => `${k}(${n})`).join(', ')}`);
  if (folded?.outside.length) notes.push(`changed files off the map (excluded or unplaced): ${folded.outside.slice(0, 20).join(', ')}${folded.outside.length > 20 ? ' …' : ''}`);
  if (changes) notes.push(`changes from ${changes.source}: ${changes.files.length} file(s)`);
  if (compared) {
    const { base, head } = changes.deps;
    const short = (commit) => commit?.slice(0, 7) ?? 'working tree';
    notes.push(...changeNotes(compared.boxes, compared.deps, { ends: `${short(base.commit)}..${short(head.commit)}`, nameOf: (n) => (n.startsWith('file:') ? n.slice(5) : nameOf(n)) }));
    // changes to the working tree are drawn from the tree they were recorded on: edits on their base
    const { head: at, dirty } = graph.stamp;
    if (head.commit ? at !== head.commit || dirty : at !== base.commit) {
      notes.push(`the map is drawn from ${short(at)}${dirty ? ' with edits' : ''}, but the changes end at ${head.commit ? short(head.commit) : `the working tree on ${short(base.commit)}`} — unmarked arrows and file counts are the former's`);
    }
  } else if (changes) {
    notes.push(`dependencies not compared: ${changes.deps?.unavailable ?? 'an older code-map recorded these changes — run `changes` again'}`);
  }
  return { text, notes };
}

/**
 * The arrows a recorded change added to and dropped from the map being drawn.
 * Differences are counted on the whole graphs: --focus and --reaches pick files by walking the
 * edges, so filtering first would turn a file that enters the walk into differences of its own.
 * They only choose which of the counted differences to show.
 * @returns {{boxes: ReturnType<typeof compareBoxes>, deps: ReturnType<typeof compareDeps>}}
 */
function changedArrows({ deps: { base, head, born, gone }, files }, view, args) {
  const renames = renamesOf(files);
  const folding = { 'fold-barrels': args['fold-barrels'] };
  const all = args['fold-barrels'] ? compareDeps(filtered(base.graph, folding), filtered(head.graph, folding), renames) : { born, gone };
  const keptIn = (graph) => {
    const kept = new Set(depsOf(filtered(graph, args)).map(depLine));
    return (d) => kept.has(depLine(d));
  };
  const deps = { born: all.born.filter(keptIn(head.graph)), gone: all.gone.filter(keptIn(base.graph)) };
  const picture = (graph) => filtered(graph, { ...args, focus: undefined, reaches: undefined });
  return { deps, boxes: compareBoxes({ base: picture(base.graph), head: picture(head.graph) }, deps, view.boxesOf, renames) };
}

async function cmdChanges(args) {
  const { root, git, cache, graph } = await extract(args.repo ?? process.cwd(), envArg(args));
  let files;
  let source;
  let ends;
  if (args.pr) {
    const n = intArg(args.pr, 'pr');
    if (!onPath('gh')) throw new UsageError('--pr needs the gh CLI; use --range BASE..HEAD on a local clone instead');
    // pulls/{n}/files pages to 3000 files; `gh pr view --json files` stops at 100
    const tsv = run('gh', ['api', '--paginate', `repos/{owner}/{repo}/pulls/${n}/files`, '--jq', '.[] | [.status, .filename, .additions, .deletions, (.previous_filename // "")] | @tsv'], root);
    files = ghChanges(tsv);
    source = `PR #${n} (gh)`;
    if (files.length >= 3000) process.stderr.write('warning: GitHub returns at most 3000 files for a pull request; the list may be cut\n');
    ends = prEnds(root, n);
  } else if (args.range) {
    if (!git) throw new UsageError('--range needs a git repository');
    ends = rangeCommits(root, args.range);
    files = diffFiles(root, args.range);
    source = `git ${args.range}`;
  } else if (args.working) {
    if (!git) throw new UsageError('--working needs a git repository');
    files = workingChanges(root, cache);
    ends = { base: commitOf(root, 'HEAD'), head: null };
    source = 'working tree vs HEAD';
  } else {
    throw new UsageError('changes needs --pr N, --range BASE..HEAD or --working');
  }
  const line = provenanceLine(provenanceOf(args, graph));
  const deps = ends.unavailable ? ends : await dependencyChanges(root, cache, graph, ends, files);
  writeAtomic(path.join(cache.dir, 'changes.json'), JSON.stringify({ provenance: line, source, files, deps }));
  const shown = args.all ? files : files.slice(0, CHANGES_LISTED);
  return {
    provenance: line,
    source,
    ...summarize(files),
    list: shown.map((f) => `${f.status} ${f.path} +${f.add} −${f.del}`),
    ...(shown.length < files.length ? { more: `${files.length - shown.length} more — pass --all to list every file` } : {}),
    deps: ends.unavailable ? deps : { base: ends.base.slice(0, 7), head: ends.head?.slice(0, 7) ?? 'working tree', ...summarizeDeps(deps, { all: Boolean(args.all) }) },
  };
}

// --- the two ends of a change ---

/**
 * @typedef {{base: string, head: string|null}|{unavailable: string}} Ends the commits a change is
 *   between, head null for the working tree; or why they cannot be compared and what to do
 */

const commitOf = (root, ref) => run('git', ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`], root).trim();

/** @returns {string|null} null when the two commits share no history this clone holds */
function mergeBaseOf(root, a, b) {
  const argv = ['merge-base', a, b];
  const r = spawnSync('git', argv, { cwd: root, encoding: 'utf8', windowsHide: true });
  if (r.error) throw new Error(`git could not start: ${r.error.message}`);
  // 1 is git's answer "there is none"; anything else is a failure
  return r.status === 1 ? null : succeeded('git', argv)(r).trim();
}

/** Why two commits have no merge base, and what to do when the clone is what lacks it. */
function noMergeBase(root, a, b) {
  const shallow = run('git', ['rev-parse', '--is-shallow-repository'], root).trim() === 'true';
  return `${a} and ${b} have no common ancestor${shallow ? ' in this shallow clone — run `git fetch --unshallow`, then `changes` again' : ''}`;
}

/**
 * The commits `git diff <range>` compares.
 * @returns {Ends}
 */
function rangeCommits(root, range) {
  const ends = rangeEnds(range);
  if (!ends) return { unavailable: `--range ${range} names one commit, so there are no two ends to compare — use --range ${range}...HEAD` };
  const [from, head] = [commitOf(root, ends.from), commitOf(root, ends.to)];
  const base = ends.mergeBase ? mergeBaseOf(root, from, head) : from;
  // without one the file list has no left end either
  if (!base) throw new Error(noMergeBase(root, ends.from, ends.to));
  return { base, head };
}

/**
 * The commits a pull request is between. Nothing is fetched: a missing commit is named with the
 * command that brings it.
 * @returns {Ends}
 */
function prEnds(root, n) {
  const [from, head] = run('gh', ['api', `repos/{owner}/{repo}/pulls/${n}`, '--jq', '[.base.sha, .head.sha] | @tsv'], root).trim().split('\t');
  const here = (sha) => run('git', ['cat-file', '-e', `${sha}^{commit}`], root, { allowFail: true }) !== null;
  if (!here(from) || !here(head)) {
    const remotes = run('git', ['remote'], root).split('\n').filter(Boolean);
    const remote = remotes.includes('origin') || !remotes.length ? 'origin' : remotes[0];
    return { unavailable: `the commits of PR #${n} are not in this clone — run \`git fetch ${remote} ${from} ${head}\`, then \`changes\` again` };
  }
  const base = mergeBaseOf(root, from, head);
  return base ? { base, head } : { unavailable: noMergeBase(root, from, head) };
}

/** @returns {Map<string, string>} old path → new path */
const renamesOf = (files) => new Map(files.filter((f) => f.status === 'R').map((f) => [f.from, f.path]));

/**
 * Both ends' graphs and what differs between them, as changes.json keeps them: map needs the whole
 * graphs, since only the groups and filters it is given decide which boxes an import joins.
 * @param {object} graph the extracted working tree
 * @param {{base: string, head: string|null}} ends
 * @param {import('./lib/changes.mjs').Change[]} files
 */
async function dependencyChanges(root, cache, graph, ends, files) {
  const { salt, env } = graph;
  const cached = readJson(path.join(cache.dir, 'facts.json'));
  const head = ends.head ? await commitGraph(root, ends.head, { cached, salt, env }) : { graph: workingGraph(root, graph, cached), cache: cached };
  // the base differs from the head in few files, so the head's facts serve most of it
  const base = await commitGraph(root, ends.base, { cached: head.cache, salt, env });
  const kept = ({ files: paths, edges, externals, barrels }) => ({
    files: paths, edges: edges.map(({ from, to, kind, via }) => ({ from, to, kind, ...(via && { via }) })), externals, barrels,
  });
  return {
    base: { commit: ends.base, graph: kept(base.graph) },
    head: { commit: ends.head, graph: kept(head.graph) },
    ...compareDeps(base.graph, head.graph, renamesOf(files)),
  };
}

const BLOBS_PER_CALL = 1000;

/** Blobs by id, read from git's objects in the order asked. */
async function readBlobs(root, oids) {
  const argv = ['cat-file', '--batch'];
  const blobs = [];
  for (let i = 0; i < oids.length; i += BLOBS_PER_CALL) {
    const input = oids.slice(i, i + BLOBS_PER_CALL).map((oid) => `${oid}\n`).join('');
    blobs.push(...parseBatch(succeeded('git', argv)(await runAsync('git', argv, root, { input, raw: true }))));
  }
  return blobs;
}

/**
 * The graph of a commit, read from git's objects, so nothing is checked out.
 * @param {{cached: import('./lib/fact-cache.mjs').FactCache|null, salt: string, env: Record<string, string>}} opts
 * @returns {Promise<{graph: object, cache: import('./lib/fact-cache.mjs').FactCache}>} cache: the
 *   commit's facts, for reading the other end; it is not stored
 */
async function commitGraph(root, commit, { cached, salt, env }) {
  const { files, oids } = parseTree(run('git', ['ls-tree', '-r', '-z', commit], root));
  const manifestFiles = files.filter((f) => oids.has(f) && isManifest(f));
  const texts = await readBlobs(root, manifestFiles.map((f) => oids.get(f)));
  const manifests = Object.fromEntries(manifestFiles.map((f, i) => [f, texts[i].toString('utf8')]));
  const choice = choosePacks({ builtIn: BUILT_IN_PACKS, local: ownPacks().packs, manifests });
  const { packs } = choice;
  const keyed = files.filter((f) => oids.has(f) && langOf(f)).map((f) => ({ ...heldFor(choice, f), oid: oids.get(f) }));
  const { reused, toParse } = planFacts(keyed, cached, salt, { packs });
  const blobs = await readBlobs(root, toParse.map((f) => oids.get(f)));
  const sources = toParse.map((f, i) => ({ path: f, bytes: blobs[i] })).filter((s) => s.bytes.length <= MAX_FILE_BYTES)
    .map((s) => ({ ...heldFor(choice, s.path), text: s.bytes.toString('utf8') }));
  const { facts: parsed } = await extractInParallel(sources, { forGraph: true, packs });
  const { cache, ...facts } = mergeFacts(keyed, reused, parsed, salt, packs);
  return { graph: buildGraph(facts, makeContext(files, manifests), { env, packs }), cache };
}

/**
 * The working tree's graph as a commit of it would give. Extract reads through symbolic links and
 * lists submodules as files; a commit holds a link's path but not its content, and no file for a
 * submodule, so where the tree has either the graph is built again without them.
 */
function workingGraph(root, graph, cached) {
  const stats = new Map(graph.allFiles.map((f) => [f, fs.lstatSync(path.join(root, f))]));
  const regular = (f) => stats.get(f).isFile();
  if (graph.allFiles.every(regular)) return graph;
  const files = graph.allFiles.filter((f) => !stats.get(f).isDirectory());
  const facts = graph.files.filter(regular).map((f) => unpackFact(f, cached.entries[f].fact));
  const manifests = manifestsOf(root, files.filter(regular));
  const { packs } = choosePacks({ builtIn: BUILT_IN_PACKS, local: ownPacks().packs, manifests });
  return buildGraph({ facts, extractors: graph.extractors }, makeContext(files, manifests), { env: graph.env, packs });
}

/** What `git diff` lists against a range or commit, renames paired. */
const diffFiles = (root, against, env) => {
  const diff = (listing) => run('git', ['diff', listing, '-M', '-z', against], root, { env });
  return gitChanges(diff('--name-status'), diff('--numstat'));
};

/**
 * The working tree against HEAD, new files included. git pairs a rename only with a file its index
 * names, so new files are named in a copy of the index; the repo's own index and objects stay as
 * they are.
 */
function workingChanges(root, cache) {
  const pathOf = (name) => path.resolve(root, run('git', ['rev-parse', '--git-path', name], root).trim());
  const added = run('git', ['ls-files', '--others', '--exclude-standard', '-z'], root)
    // a repository nested in this one is listed as a folder, and is not this repo's change
    .split('\0').filter((f) => f && !f.endsWith('/'));
  if (!added.length) return diffFiles(root, 'HEAD');
  fs.mkdirSync(cache.dir, { recursive: true });
  const dir = fs.mkdtempSync(path.join(cache.dir, 'index-'));
  try {
    const env = { GIT_INDEX_FILE: path.join(dir, 'index'), GIT_OBJECT_DIRECTORY: dir, GIT_ALTERNATE_OBJECT_DIRECTORIES: pathOf('objects') };
    fs.copyFileSync(pathOf('index'), env.GIT_INDEX_FILE);
    run('git', ['add', '--intent-to-add', '--pathspec-from-file=-', '--pathspec-file-nul'], root, { env, input: added.join('\0') });
    return diffFiles(root, 'HEAD', env);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The model group that owns each file. Group names are a help, not a need: without --model a
 * missing or broken cached model leaves every file without one.
 * @returns {{groupOf: (file: string) => {id: string, name: string}|null, groupName: (file: string) => string|null}}
 */
function modelGroups(cache, args, files) {
  const model = args.model ? loadModel(cache, args).model : readJson(path.join(cache.dir, 'model.json'));
  const assigned = model && !validateModel(model).length ? assignFiles(model, files) : { owner: new Map(), excluded: [] };
  const { owner } = assigned;
  const excluded = new Set(assigned.excluded);
  const nameOf = new Map();
  const index = (groups, chainNames = []) => {
    for (const g of groups ?? []) { nameOf.set(g.id, [...chainNames, g.name].join(' / ')); index(g.children, [...chainNames, g.name]); }
  };
  index(model?.groups);
  const groupOf = (f) => {
    const id = owner.get(f)?.at(-1);
    return id ? { id, name: nameOf.get(id) } : null;
  };
  const groupName = (f) => groupOf(f)?.name ?? (excluded.has(f) ? 'Off the map (excluded, e.g. tests)' : null);
  return { groupOf, groupName };
}

async function cmdFocus(args) {
  const { root, cache, graph } = await extract(args.repo ?? process.cwd(), envArg(args));
  const { groupName } = modelGroups(cache, args, graph.files);
  const notes = [];
  const provenance = provenanceOf(args, graph);
  if (onPath('codegraph')) notes.push('codegraph is installed — for call-level answers run `codegraph callers|impact <symbol> --json` (after `codegraph init`)');
  if (args.file) {
    if (!graph.files.includes(args.file)) throw new UsageError(`${args.file} is not a source file in the graph (paths are repo-relative)`);
    checkPattern(args, 'collapse');
    // the focus file must stay a node of its own, so folding comes after the lens
    const view = filtered(graph, { ...args, collapse: undefined }, { joinLinks: true });
    requireFile(view, args.file);
    const { nodes, edges: reached } = fileFocus(view, args.file, intArg(args.depth, 'depth'));
    const edges = reached.map((e) => (e.conf ? shownLink(e) : e));
    const roleOf = (hop) => (hop === 0 ? 'focus' : hop < 0 ? 'dependency' : 'user');
    let list = [...nodes].sort((a, b) => a[1] - b[1]).map(([file, hop]) => ({ id: file, role: roleOf(hop), group: groupName(file) }));
    let shown = edges;
    if (args.collapse) {
      const folded = query({ files: list.map((n) => n.id), edges }, { collapse: args.collapse, unfolded: [args.file] });
      const byId = new Map(list.map((n) => [n.id, n]));
      list = Object.entries(folded.members).map(([id, files]) => {
        const roles = files.map((f) => byId.get(f).role);
        const groups = new Set(files.map((f) => byId.get(f).group));
        return { id, role: ['focus', 'user', 'dependency'].find((r) => roles.includes(r)), group: groups.size === 1 ? [...groups][0] : null, count: files.length };
      });
      shown = folded.edges;
    }
    const { text, dropped } = output({ title: `Who depends on ${args.file}`, nodes: list, edges: shown }, args, provenance);
    if (dropped) notes.push(`${dropped} file(s) left off the chart`);
    notes.push(`importers by hop: ${[...nodes].filter(([, h]) => h > 0).length}, imported by it: ${[...nodes].filter(([, h]) => h < 0).length}`);
    notes.push(...packNotes(graph, edges));
    if (kindsArg(args)?.includes(DI_KIND) ?? true) notes.push(...injectionNotes(graph, args.file));
    return { text, notes };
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
    const view = filtered(graph, args);
    const kept = new Set(view.files);
    const found = symbolFocus(facts, name, view);
    const defs = found.defs.filter((f) => kept.has(f));
    const users = found.users.filter((u) => kept.has(u.file));
    const approximate = facts.some((f) => f.extractor === 'regex');
    if (!defs.length) notes.push(`no declaration of "${name}" found`);
    const edges = users.flatMap((u) => defs.map((d) => ({ from: u.file, to: d, label: u.suspect ? 'no import — same name?' : undefined })));
    const nodes = [...defs.map((file) => ({ id: file, role: 'definition', group: groupName(file) })), ...users.map((u) => ({ id: u.file, role: 'user', group: groupName(u.file) }))];
    const { text, dropped } = output({ title: `Who mentions ${name}${approximate ? ' (some files by text match)' : ''}`, nodes, edges }, args, provenance);
    if (dropped) notes.push(`${dropped} file(s) left off the chart`);
    const suspects = users.filter((u) => u.suspect);
    notes.push(`declared in: ${defs.join(', ') || 'none'}; mentioned in ${users.length} file(s), ${suspects.length} with no edge to a declaring file`);
    if (suspects.length) notes.push(`no edge (maybe a different ${name}): ${suspects.slice(0, 15).map((u) => u.file).join(', ')}${suspects.length > 15 ? ' …' : ''}`);
    return { text, notes };
  }
  throw new UsageError('focus needs --file PATH or --symbol NAME');
}

async function cmdRelated(args) {
  if (typeof args.file !== 'string') throw new UsageError('related needs --file PATH');
  const top = intArg(args.top, 'top');
  const { cache, graph } = await extract(args.repo ?? process.cwd(), envArg(args));
  if (!graph.files.includes(args.file)) throw new UsageError(`${args.file} is not a source file in the graph (paths are repo-relative)`);
  const view = filtered(graph, args);
  requireFile(view, args.file);
  const { groupName } = modelGroups(cache, args, graph.files);
  const { files, between, edges, reached } = relatedFiles(view, args.file, top);
  const nodes = [{ file: args.file, role: 'focus', hop: 0 }, ...files, ...between].map(({ file, role, hop }) => ({ id: file, role, group: groupName(file), hop }));
  const title = reached ? `Files to look at next from ${args.file}` : `No file is joined to ${args.file} by imports`;
  const { text, dropped } = output({ title, nodes, edges }, args, provenanceOf(args, graph), { defaultFormat: 'text' });
  const notes = [];
  if (dropped) notes.push(`${dropped} file(s) left off the chart`);
  if (reached > files.length) notes.push(`${files.length} of ${reached} files reached by imports, most related first — --top N lists more`);
  const kept = new Set(view.files);
  const links = reached ? 0 : (view.links ?? []).filter((l) => l.from !== l.to && [l.from, l.to].includes(args.file) && kept.has(l.from) && kept.has(l.to)).length;
  if (links) notes.push(`${links} integration link(s) join it to other files — focus --file ${args.file} shows them`);
  return { text, notes };
}

/** A link as a chart edge: labelled by its kind and key, `?` when another end tied with it, `*` when a pack of this machine found it. */
const shownLink = ({ from, to, kind, key, conf, lines, ambiguous, by }) => ({
  from, to, label: `${kind} ${key}${ambiguous ? ' ?' : ''}${by ? ' *' : ''}`, kind, key, conf, lines, ...(ambiguous && { ambiguous }), ...(by && { by }),
});

async function cmdPath(args) {
  if (typeof args.from !== 'string' || typeof args.to !== 'string') throw new UsageError('path needs --from PATH --to PATH');
  const { graph } = await extract(args.repo ?? process.cwd(), envArg(args));
  for (const f of [args.from, args.to]) {
    if (!graph.files.includes(f)) throw new UsageError(`${f} is not a source file in the graph (paths are repo-relative)`);
  }
  const view = filtered(graph, args, { joinLinks: true });
  for (const f of [args.from, args.to]) requireFile(view, f);
  let steps = pathBetween(view, args.from, args.to);
  const notes = [];
  if (!steps) {
    steps = pathBetween(view, args.to, args.from);
    if (!steps) return { text: '', notes: [`no chain of edges joins ${args.from} and ${args.to} in either direction`] };
    notes.push(`no chain from ${args.from} to ${args.to}; showing the reverse, ${args.to} depends on ${args.from}`);
  }
  const files = steps.length ? [steps[0].from, ...steps.map((s) => s.to)] : [args.from];
  const nodes = files.map((file, i) => ({ id: file, role: i === 0 || i === files.length - 1 ? 'focus' : 'dependency' }));
  const edges = steps.map((s) => (s.conf ? shownLink(s) : { from: s.from, to: s.to, ...(s.kind === 'import' ? {} : { label: s.kind }) }));
  const { text } = output({ title: `Path ${files[0]} → ${files[files.length - 1]}`, nodes, edges, maxFiles: files.length }, args, provenanceOf(args, graph));
  notes.push(`${steps.length} step(s)`, ...packNotes(graph, steps));
  return { text, notes };
}

async function cmdSkeleton(args) {
  if (typeof args.from !== 'string') throw new UsageError('skeleton needs --from PATH');
  const { cache, graph } = await extract(args.repo ?? process.cwd(), envArg(args));
  if (!graph.files.includes(args.from)) throw new UsageError(`${args.from} is not a source file in the graph (paths are repo-relative)`);
  const barrels = Object.keys(graph.barrels ?? {});
  const view = filtered(graph, { ...args, 'fold-barrels': !args['keep-barrels'] && !barrels.includes(args.from) }, { joinLinks: true });
  requireFile(view, args.from);
  const { groupOf } = modelGroups(cache, args, graph.files);
  // without a model, a file's top folder is its region
  const regionOf = (f) => groupOf(f) ?? (f.includes('/') ? { id: f.split('/')[0], name: `${f.split('/')[0]}/` } : { id: 'root', name: '.' });
  const depth = intArg(args.depth, 'depth') ?? DEFAULT_SKELETON_DEPTH;
  const { regions, text } = skeletonOf(view, args.from, {
    groupOf: regionOf,
    depth,
    header: provenanceLine(provenanceOf(args, graph)),
    unresolved: graph.unresolved ?? [],
  });
  if (typeof args.out === 'string') writeAtomic(path.resolve(args.out), `${text}\n`);
  const events = regions.reduce((n, r) => n + r.events.length, 0);
  const crossed = new Set(regions.flatMap((r) => r.events.map((e) => e.by)));
  return { text, notes: [...packNotes(graph, [...crossed].map((by) => ({ by }))), events ? `${regions.length} region(s), ${events} event(s)` : `no integration link within ${depth} hop(s) of ${args.from} — try a larger --depth`] };
}

async function cmdOrphans(args) {
  const format = args.format ?? 'text';
  if (!['text', 'json'].includes(format)) throw new UsageError(`--format: orphans takes text or json, got "${format}"`);
  const { graph } = await extract(args.repo ?? process.cwd(), envArg(args));
  const kept = new Set(filtered(graph, args).files);
  const found = graph.unheard.filter((u) => kept.has(u.file));
  const keys = [...Map.groupBy(found, (u) => u.key)].map(([key, us]) => ({ key, places: [...new Set(us.map((u) => `${u.file}:${u.line}`))] }));
  const unread = [...new Set(graph.unresolved.filter((u) => u.kind === 'state' && u.role === 'read').map((u) => `${u.file}:${u.line}`))];
  const some = `${unread.slice(0, UNREAD_SHOWN).join(', ')}${unread.length > UNREAD_SHOWN ? ' …' : ''}`;
  const all = new Set(graph.unheard.map((u) => u.key)).size;
  // a hook handed the key of every query hides them all at once
  const doubt = unread.length && all * 2 > graph.written
    ? `WARNING ${all} of the ${countOf(graph.written, 'key')} written ${all === 1 ? 'is' : 'are'} without a read found, so the reads are likely made where their key is not written; look there before trusting this list: ${some}` : null;
  const used = graph.packs.held.filter((p) => p.packages.some((n) => Object.hasOwn(graph.externals, n)));
  const provenance = provenanceLine(provenanceOf(args, graph));
  const notes = [
    'no read found is not proof that none is: read the code before calling it a mistake',
    ...(unread.length ? [`${unread.length} read(s) whose key could not be read, any of which may be of a key listed here: ${some}`] : []),
    ...gapNotes(used),
    ...[...graph.packs.skipped, ...graph.packs.broken].map((s) => `pack not used — ${s}`),
  ];
  if (format === 'json') return { text: JSON.stringify({ provenance, ...(doubt && { doubt }), keys, unread }, null, 2), notes };
  const places = keys.reduce((n, k) => n + k.places.length, 0);
  const title = keys.length ? `${countOf(keys.length, 'key')} written that no read was found for, in ${countOf(places, 'place')}` : 'no key written that no read was found for';
  return { text: [`# ${provenance}`, ...(doubt ? [doubt] : []), title, ...keys.flatMap((k) => ['', k.key, ...k.places.map((p) => `  ${p}`)])].join('\n'), notes };
}

async function cmdHubs(args) {
  const { graph } = await extract(args.repo ?? process.cwd(), envArg(args));
  const top = hubs(filtered(graph, args, { withCollapse: true }), intArg(args.top, 'top'));
  const nodes = [...top.in.map((h) => ({ id: h.file, role: 'in', count: h.count })), ...top.out.map((h) => ({ id: h.file, role: 'out', count: h.count }))];
  const barrels = new Set(Object.keys(graph.barrels ?? {}));
  const shown = [...new Set(nodes.map((n) => n.id).filter((f) => barrels.has(f)))];
  const { text } = output({ title: 'Files most depended on (in) and depending on most (out)', nodes, edges: [] }, args, provenanceOf(args, graph), { defaultFormat: 'json' });
  // a barrel is a hub only because every importer passes through it
  const notes = shown.length ? [`barrel (re-exports only): ${shown.join(', ')} — --fold-barrels counts its importers at the files they reach`] : [];
  return { text, notes };
}

async function cmdCycles(args) {
  if (!args.groups) for (const name of ['open', 'model']) if (args[name] !== undefined) throw new UsageError(`--${name} needs --groups`);
  if (args.groups && args.collapse !== undefined) throw new UsageError('--groups and --collapse both say what a node is; give one');
  const top = intArg(args.top, 'top') ?? DEFAULT_CYCLES;
  const { cache, graph: extracted } = await extract(args.repo ?? process.cwd(), envArg(args));
  const graph = filtered(extracted, args, { withCollapse: true });
  if (!graph.files.length) throw new UsageError('the filters leave no files to look at');
  const { unit, among, edges, nodes, notes } = args.groups
    ? groupGraph(graph, loadModel(cache, args).model, listArg(args.open))
    : { unit: args.collapse === undefined ? 'files' : 'folders', among: graph.files.length, edges: graph.edges.map((e) => ({ from: e.from, to: e.to, n: e.count ?? 1 })), nodes: [], notes: [] };
  const found = findCycles(edges);
  const inside = new Set(found.flatMap((c) => c.nodes));
  const cycles = { unit, among, total: found.length, involved: inside.size, shown: found.slice(0, top) };
  const { text, dropped } = output({ title: `Dependency cycles between ${unit}`, nodes, cycles }, args, provenanceOf(args, extracted), { defaultFormat: 'text' });
  if (dropped) notes.push(`${dropped} listed cycle(s) not drawn, to keep the chart readable — --format text lists them`);
  const asFiles = unit === 'folders' ? graph.files.filter((f) => langOf(f)).length : 0;
  if (asFiles) notes.push(`${asFiles} of the ${among} are files --collapse left as they are`);
  if (args.focus !== undefined) notes.push('--focus drops the edges between its outermost neighbours: a cycle through them is not seen');
  // a box or a folder hides its files, so any script file among them may be behind the cycle
  if (found.length && (unit === 'files' ? [...inside] : extracted.files).some((f) => langOf(f) === 'js')) {
    notes.push('imports used only for types count too: a cycle made of them ties the design together but does no harm at run time');
  }
  const barrels = Object.keys(graph.barrels ?? {}).filter((f) => inside.has(f));
  if (barrels.length) notes.push(`barrel (re-exports only) in a cycle: ${barrels.slice(0, 5).join(', ')}${barrels.length > 5 ? ' …' : ''} — --fold-barrels looks past it`);
  return { text, notes };
}

/** What `cycles --groups` looks at: the boxes map would draw and the imports between them. */
function groupGraph(graph, model, open = []) {
  const view = buildView(model, graph, { open });
  const quiet = [...view.byId.values()].filter((e) => e.group.quiet).map((e) => e.group.name);
  const isQuiet = (box) => view.byId.get(box)?.chain.some((g) => g.quiet);
  const boxes = [...view.fileCount.keys()].filter((b) => !isQuiet(b));
  const notes = [];
  if (quiet.length) notes.push(`quiet groups are left out, as on the map: ${quiet.join(', ')}`);
  if (view.unplaced.length) notes.push(`${view.unplaced.length} file(s) unplaced — a cycle through them is not seen`);
  return {
    unit: 'boxes', among: boxes.length, edges: boxEdges(graph.edges, view.boxesOf), notes,
    nodes: boxes.map((b) => ({ id: b, label: b.startsWith('file:') ? b.slice(5) : view.byId.get(b).group.name })),
  };
}

async function cmdCheck(args) {
  const file = args._[1];
  if (!file) throw new UsageError('check needs a model file: check path/to/flow.model.mjs');
  const abs = path.resolve(file);
  const mod = await import(`${pathToFileURL(abs).href}?t=${Date.now()}`);
  const spec = mod.default ?? mod;
  const xstate = await loadXstate();
  const def = typeof spec === 'function' && xstate ? spec(xstate) : spec;
  if (xstate && !def?.machine && !def?.machines) throw new UsageError(`${file} has no machine (or machines) — write the model as references/states-model.md shows`);
  const model = def?.machines ? fromChannels(xstate, def) : fromMachine(xstate, def);
  if (args.replay !== undefined) return replayCheck(args, abs, model);
  const result = explore(model, { maxStates: intArg(args['max-states'], 'max-states'), perRule: intArg(args['per-rule'], 'per-rule') });
  const shown = regionOf(model, args.region);
  const chart = chartOf(shown, result);
  const repo = await openRepo(args.repo ?? process.cwd());
  const { root } = repo;
  // a model is read from its file, not from the graph, so no graph time goes in the line
  const provenance = provenanceOf(args, { stamp: await treeStamp(repo) });
  const { text } = emit({ mermaid: renderStates(chart) }, { provenance });
  const sequences = [...result.broken].map(([rule, id]) => [rule, sequenceOf(model, pathTo(result, id))]).filter(([, seq]) => seq?.rows.length);
  const expected = args.expect === undefined ? null : readExpect(args.expect);
  const verdicts = expected && compareExpect(model, result, expected);
  const expectLines = !verdicts ? [] : verdicts.mismatches.length
    ? verdicts.mismatches.map((m) => `expect: ${m}`)
    : [`expect: ${verdicts.total} of ${verdicts.total} verdict(s) as written`];
  const summary = [report(model, result), ...expectLines].join('\n');
  const name = args.name ?? path.basename(abs).replace(/\.model\.mjs$|\.mjs$/, '');
  const cache = openRepoCache(root);
  const outDir = typeof args.out === 'string' ? path.resolve(args.out) : path.join(cache.dir, 'states', name);
  writeAtomic(path.join(outDir, 'chart.mmd'), text);
  writeAtomic(path.join(outDir, 'report.txt'), `# ${provenanceLine(provenance)}\n${summary}`);
  const seqFiles = sequences.map(([rule, seq]) => {
    const f = path.join(outDir, `sequence-${rule.replace(/[^\w.-]+/g, '_')}.mmd`);
    writeAtomic(f, emit({ mermaid: renderSequence(seq) }, { provenance }).text);
    return f;
  });
  touch(cache);
  evict(cache);
  const notes = [summary, `chart and report: ${outDir}`];
  if (seqFiles.length) notes.push(`each broken rule's path as a message sequence: ${seqFiles.map((f) => path.basename(f)).join(', ')}`);
  if (chart.onlyBugPaths) notes.push(`more than 500 states — the chart draws only the paths to broken rules`);
  if (chart.arrows.length > 20) {
    // one picture at a time: the other regions are offered as commands, not drawn
    const lanes = shown === model ? (model.view?.lanes ?? []) : [];
    notes.push(`${chart.arrows.length} arrows (> 20) — coarsen view.state or return null from view.step for steps the reader does not need${lanes.length > 1 ? `, or draw one region: ${lanes.map((l) => `--region ${l}`).join(' | ')}` : ''}`);
  }
  if (result.limitReached && onPath('fizz')) notes.push('state limit reached and FizzBee is installed — consider moving this model to a FizzBee spec');
  // with an expect file a known break is the expected answer; only a changed verdict fails
  return { text, notes, broken: verdicts ? verdicts.mismatches.length > 0 : result.broken.size > 0 };
}

function regionOf(model, region) {
  if (region === undefined) return model;
  if (typeof region !== 'string') throw new UsageError('--region needs the name of a parallel region (or of a machine, for a model of machines)');
  try {
    return projectOnto(model, region);
  } catch (err) {
    throw new UsageError(err.message);
  }
}

function readExpect(file) {
  if (typeof file !== 'string') throw new UsageError('--expect needs a JSON file of verdicts: {"RuleName": "holds" | "breaks", …}');
  let expected;
  try {
    expected = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
  } catch (err) {
    throw new UsageError(`--expect could not read ${file}: ${err.message}`);
  }
  const ok = expected && typeof expected === 'object' && !Array.isArray(expected) && Object.values(expected).every((v) => v === 'holds' || v === 'breaks');
  if (!ok) throw new UsageError(`--expect needs {"RuleName": "holds" | "breaks", …}; ${file} is not one`);
  return expected;
}

function readTrace(file) {
  if (typeof file !== 'string') throw new UsageError('--replay needs a JSON array file of events: [{"type": "PAY", …}, …]');
  let trace;
  try {
    trace = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
  } catch (err) {
    throw new UsageError(`--replay could not read ${file}: ${err.message}`);
  }
  if (!Array.isArray(trace) || !trace.every((e) => e && typeof (e.type ?? e.action) === 'string')) {
    throw new UsageError(`--replay needs a JSON array of events ({"type": …}) or steps ({"action": …, "pick"?: n}); ${file} is not one`);
  }
  return trace;
}

async function replayCheck(args, abs, model) {
  const trace = readTrace(args.replay);
  const result = replay(model, trace);
  const summary = replayReport(model, result, trace.length);
  const repo = await openRepo(args.repo ?? process.cwd());
  const { root } = repo;
  const provenance = provenanceOf(args, { stamp: await treeStamp(repo) });
  const name = args.name ?? path.basename(abs).replace(/\.model\.mjs$|\.mjs$/, '');
  const cache = openRepoCache(root);
  const outDir = typeof args.out === 'string' ? path.resolve(args.out) : path.join(cache.dir, 'states', name);
  writeAtomic(path.join(outDir, 'replay.txt'), `# ${provenanceLine(provenance)}\n${summary}`);
  const seq = sequenceOf(model, result.steps);
  if (seq?.rows.length) writeAtomic(path.join(outDir, 'sequence.mmd'), emit({ mermaid: renderSequence(seq) }, { provenance }).text);
  touch(cache);
  evict(cache);
  // a trace that leaves the model is a finding, like a broken rule
  return { text: summary, notes: [`replay: ${outDir}`], broken: result.broken.length > 0 || result.diverged !== undefined };
}

// --- the packs commands ---

/** Shows a place of the repository: `src/a.ts:3  the line there`. */
const codeAt = (root) => {
  const texts = new Map();
  return ({ file, line }) => {
    if (!texts.has(file)) texts.set(file, fs.readFileSync(path.join(root, file), 'utf8').split(/\r?\n/));
    return `${file}:${line}  ${(texts.get(file)[line - 1] ?? '').trim().slice(0, 150)}`;
  };
};
const countOf = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** The packs that would hold with a draft kept on this machine. */
const withDraft = (pack) => [pack, ...ownPacks().packs.filter((p) => p.name !== pack.name)];

/**
 * The repository read by other packs than those kept, with what the calls taken are of; nothing of it is stored.
 * @param {import('./lib/pack-scope.mjs').Pack[]} local
 * @param {{calls?: boolean}} [opts] calls: list every call of a library of the packs, for which each script file is read again
 */
async function readBy(repoDir, local, { calls = false } = {}) {
  const repo = await openRepo(repoDir);
  const { root } = repo;
  const cache = openRepoCache(root);
  const stamp = await treeStamp(repo);
  const { files, oids } = listFiles(root, stamp, repo.git ? await stagedFiles(root) : null);
  const manifests = manifestsOf(root, files);
  const choice = choosePacks({ builtIn: BUILT_IN_PACKS, local, manifests });
  const { packs } = choice;
  let facts;
  if (calls) {
    const sources = files.filter((f) => langOf(f) === 'js').map((f) => ({ ...heldFor(choice, f), file: path.join(root, f) }));
    facts = await extractInParallel(sources, { maxBytes: MAX_FILE_BYTES, forGraph: true, packs, calls });
  } else facts = await extractWithCache(root, files, oids, cache, { salt: extractorSalt(), choice, keep: false });
  const env = readJson(path.join(cache.dir, 'graph.json'))?.env ?? {};
  return { root, choice, graph: buildGraph(facts, makeContext(files, manifests), { env, packs, detail: true }) };
}

const unnamedLines = (found, code) => found.map((c) => `  ${c.name}  ${c.count}x  ${c.package}  e.g. ${code(c)}`);

async function packsList(repoDir) {
  const { graph } = await extract(repoDir);
  const { held, replaced, skipped, broken } = graph.packs;
  const rowOf = (p) => {
    const links = (graph.links ?? []).filter((l) => l.by === p.name).length;
    const said = skipped.filter((s) => s.startsWith(`${p.name}: `)).map((s) => `not used here: ${s.slice(p.name.length + 2)}`);
    const used = p.packages.some((n) => Object.hasOwn(graph.externals, n));
    return [packId(p), p.local ? 'local' : 'built in', said.join('; ') || (used ? 'used' : 'not used'), p.local && used ? countOf(links, 'link') : ''];
  };
  // one out of its versions everywhere is not among those held
  const out = ownPacks().packs.filter((p) => !held.some((h) => h.name === p.name)).map((p) => ({ name: p.name, hash: hashOfPack({ ...p, local: true }), local: true, packages: Object.keys(p.packages) }));
  const rows = [...held, ...out].map(rowOf);
  const widths = [0, 1, 2].map((i) => Math.max(...rows.map((r) => (r[i].length < 40 ? r[i].length : 0))));
  return { text: [...rows.map((r) => r.map((c, i) => c.padEnd(widths[i] ?? 0)).join('  ').trimEnd()), ...replaced, ...broken.map((b) => `not read: ${b}`), `packs of this machine: ${PACKS_DIR}`].join('\n') };
}

const MOST_PACKAGES = 30;

async function packsTodo(repoDir, name) {
  const own = ownPacks().packs;
  // a package no pack is about is read by one that says nothing yet
  const isKnown = (n) => [...own, ...BUILT_IN_PACKS].some((p) => Object.hasOwn(p.packages, n));
  const blank = name && !isKnown(name) ? [{ name: 'todo', packages: { [name]: '*' }, points: [] }] : [];
  const { root, choice, graph } = await readBy(repoDir, [...blank, ...own], { calls: true });
  if (name && !Object.hasOwn(graph.externals, name)) throw new UsageError(`no script file here imports ${name}`);
  const code = codeAt(root);
  // of two packs about one package each leaves to the other what that one names
  const about = (n) => choice.packs.filter((p) => Object.hasOwn(p.packages, n));
  const unnamed = choice.packs.flatMap((p) => unnamedCalls(graph.calls, p))
    .filter((c) => (!name || c.package === name) && about(c.package).every((p) => unnamedCalls(graph.calls, p).some((o) => o.name === c.name)));
  const found = [...new Map(unnamed.map((c) => [`${c.package} ${c.name}`, c])).values()];
  const aside = name ? graph.calls.filter((c) => packageOf(c.spec) === name && !isOfApp(c.file)) : [];
  const onlyAside = aside.length > 0 && !graph.calls.some((c) => packageOf(c.spec) === name && isOfApp(c.file));
  const out = onlyAside ? [`${aside.length === 1 ? '1 call' : `${aside.length} calls`} of ${name} ${aside.length === 1 ? 'is' : 'are'} in tests and what stands in for the application there: ${code(aside[0])}`]
    : found.length ? ['called here, and in none of points, values and ignores of a pack:', ...unnamedLines(found, code)]
    : [`every function called here${name ? ` of ${name}` : ' of a package with a pack'} is in points, values or ignores`];
  if (!name) {
    const others = Object.entries(graph.externals).map(([n, files]) => [n, files.filter(isOfApp)]).filter(([n, files]) => files.length && !isKnown(n) && !isBuiltin(n) && n !== 'node').sort((a, b) => b[1].length - a[1].length);
    out.push('', 'packages no pack is about (most keep no shared state): --package NAME lists what is called of one', ...others.slice(0, MOST_PACKAGES).map(([n, files]) => `  ${n}  ${countOf(files.length, 'file')}`));
    if (others.length > MOST_PACKAGES) out.push(`  and in fewer: ${others.slice(MOST_PACKAGES).map(([n]) => n).join(', ')}`);
  }
  return { text: out.join('\n') };
}

/** A draft and its examples, or what is wrong with their form. */
function openDraft(file) {
  if (typeof file !== 'string') throw new UsageError('this needs the file of a pack: packs check|try|add FILE');
  const abs = path.resolve(file);
  if (!fs.existsSync(abs)) throw new UsageError(`there is no ${file}`);
  return { abs, ...readPack(abs) };
}

/** @returns {Promise<{text: string, broken: boolean, pack?: object, examples?: object[]}>} */
async function packsCheck(repoDir, file) {
  const { abs, pack, errors } = openDraft(file);
  if (errors) return { text: [...errors, 'check failed'].join('\n'), broken: true };
  const beside = examplesOf(abs);
  let examples;
  try { examples = JSON.parse(fs.readFileSync(beside, 'utf8')); } catch (err) { return { text: `the examples, ${path.basename(beside)}, cannot be read: ${err.message}\ncheck failed`, broken: true }; }
  const wrong = exampleErrors(examples);
  if (wrong.length) return { text: [...wrong, 'check failed'].join('\n'), broken: true };
  const { root, choice, graph } = await readBy(repoDir, withDraft(pack), { calls: true });
  // the examples say nothing of versions
  const { packs } = choosePacks({ builtIn: BUILT_IN_PACKS, local: withDraft(pack) });
  const { failed, lines } = await runExamples(pack, examples, { packs, grammars: await openGrammars() });
  const here = [
    ...choice.skipped.filter((s) => s.name === pack.name).map((s) => `FAIL ${skippedText(s)}`),
    ...(Object.keys(pack.packages).some((n) => Object.hasOwn(graph.externals, n)) ? [] : [`FAIL this repository does not use ${Object.keys(pack.packages).join(', ')}: run it in one that does (--repo DIR)`]),
  ];
  const unnamed = unnamedCalls(graph.calls, pack);
  if (unnamed.length) here.push('FAIL called here, and in none of points, values and ignores:', ...unnamedLines(unnamed, codeAt(root)));
  const broken = failed > 0 || here.length > 0;
  return { text: [...lines, ...here, broken ? 'check failed' : 'check passed'].join('\n'), broken, pack, examples };
}

const UNREAD_SHOWN = 8;

async function packsTry(repoDir, file) {
  const { pack, errors } = openDraft(file);
  if (errors) return { text: errors.join('\n'), broken: true };
  const { links: before = [] } = (await extract(repoDir)).graph;
  const { root, choice, graph } = await readBy(repoDir, withDraft(pack));
  const code = codeAt(root);
  const links = graph.links.filter((l) => l.by === pack.name);
  // by its two ends: a pack of another name spells the same key in its own way
  const id = (l) => [l.kind, l.from, l.lines[0], l.to, l.lines[1]].join('\0');
  const were = new Set(before.map(id));
  const are = new Set(graph.links.map(id));
  const gone = before.filter((l) => !are.has(id(l)));
  const mine = graph.taken.filter((p) => p.pack === pack.name);
  const placesOf = (roles) => new Set(mine.filter((p) => roles.includes(p.role)).map((p) => `${p.file}:${p.line}`)).size;
  const reads = placesOf(['read']);
  const unread = graph.unresolved.filter((u) => u.kind === 'state' && mine.some((p) => p.file === u.file && p.line === u.line));
  const unsure = graph.unsure.filter((u) => u.library === pack.name);
  const both = (l) => `${l.key}\n   write ${code({ file: l.from, line: l.lines[0] })}\n   read  ${code({ file: l.to, line: l.lines[1] })}`;
  const sample = sampleOf(links);
  const out = [
    ...choice.skipped.filter((s) => s.name === pack.name).map((s) => `WARNING ${skippedText(s)}`),
    `${countOf(links.length, 'link')} (${links.filter((l) => !were.has(id(l))).length} new), ${countOf(placesOf(['write']), 'write')} and ${countOf(reads, 'read')} taken, ${countOf(unread.length, 'call')} not read`,
    ...wideWrites(links, reads).map((w) => `WARNING a write reaches ${w.reached} of ${reads} reads: ${code(w)}`),
    ...(sample.length ? ['', `${sample.length} of the links — does each write change what its read shows?`, ...sample.map(both)] : []),
    ...(gone.length ? ['', `${countOf(gone.length, 'link')} made without this pack and not with it:`, ...sampleOf(gone, UNREAD_SHOWN).map(both)] : []),
    ...(unread.length ? ['', 'not read:', ...unread.slice(0, UNREAD_SHOWN).map((u) => `   ${u.why}  ${code(u)}`)] : []),
    ...(unsure.length ? ['', 'nothing says what these are of:', ...unsure.map((u) => `   ${u.call}  ${u.count}x  e.g. ${code(u)}`)] : []),
  ];
  return { text: out.join('\n') };
}

async function packsAdd(repoDir, file) {
  const { text, broken, pack, examples } = await packsCheck(repoDir, file);
  if (broken) return { text, broken };
  const at = path.join(PACKS_DIR, `${pack.name}.json`);
  const again = fs.existsSync(at);
  writeAtomic(at, `${JSON.stringify(pack, null, 2)}\n`);
  writeAtomic(examplesOf(at), `${JSON.stringify(examples, null, 2)}\n`);
  return { text, notes: [`${again ? 'replaced' : 'kept'} ${at} — every repository on this machine is read by it from now on`] };
}

const PACKS_COMMANDS = { list: packsList, todo: (dir, _, args) => packsTodo(dir, args.package), check: packsCheck, try: packsTry, add: packsAdd };

async function cmdPacks(args) {
  const [, what, file] = args._;
  if (!Object.hasOwn(PACKS_COMMANDS, what ?? '')) throw new UsageError(`packs needs one of ${Object.keys(PACKS_COMMANDS).join(', ')}`);
  if (args.package === true) throw new UsageError('--package needs the name of a package');
  return PACKS_COMMANDS[what](args.repo ?? process.cwd(), file, args);
}

function cmdCache() {
  const cache = openRepoCache(process.cwd());
  touch(cache);
  const e = evict(cache);
  return { root: cache.root, maxBytes: cache.maxBytes, totalBytes: e.totalBytes, evicted: e.evicted, overCap: e.overCap ?? false, note: e.skipped };
}

// --- main ---

/**
 * HELP is the list of options a command takes: one it does not list would otherwise be read by
 * nothing, and a typo such as --prefx would quietly widen the answer.
 */
function refuseUnknownOptions(cmd, argv) {
  const known = new Set(['help', ...HELP[cmd].options.filter(([flag]) => flag.startsWith('--')).map(([flag]) => flag.split(' ')[0].slice(2))]);
  const unknown = argv.filter((a) => a.startsWith('--') && !known.has(a.slice(2)));
  if (unknown.length) throw new UsageError(`${cmd} takes no ${unknown.join(', ')} — see \`code-map ${cmd} --help\``);
}

async function main(argv) {
  const args = parseArgs(argv);
  const cmd = args._[0];
  if (cmd === 'help' || (args.help && !cmd)) { process.stdout.write(`${helpText()}\n`); return 0; }
  if (!cmd) { process.stderr.write(`${helpText()}\n`); return 2; }
  if (args.help && Object.hasOwn(HELP, cmd)) { process.stdout.write(`${helpText(cmd)}\n`); return 0; }
  if (Object.hasOwn(HELP, cmd)) refuseUnknownOptions(cmd, argv);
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
    case 'related': print(await cmdRelated(args)); return 0;
    case 'path': print(await cmdPath(args)); return 0;
    case 'orphans': print(await cmdOrphans(args)); return 0;
    case 'hubs': print(await cmdHubs(args)); return 0;
    case 'cycles': print(await cmdCycles(args)); return 0;
    case 'skeleton': print(await cmdSkeleton(args)); return 0;
    case 'check': { const out = await cmdCheck(args); print(out); return out.broken ? 1 : 0; }
    case 'packs': { const out = await cmdPacks(args); print(out); return out.broken ? 1 : 0; }
    case 'cache': print(cmdCache()); return 0;
    default: throw new UsageError(`unknown command "${cmd}" — ${Object.keys(HELP).join(' | ')} (--help for more)`);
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
