/**
 * Fact extraction spread over worker threads — the adapter that turns extractFacts() parallel.
 *
 * Parsing is CPU-bound wasm, so a thread per core shortens it, but each worker pays its own start
 * and grammar loading; small inputs therefore stay on the calling thread. Sources go out in
 * batches to whichever worker is idle and come back in input order, so the result equals one
 * extractFacts() call over the same list. A source may be given by its file: the thread that
 * extracts it reads it, so reading is spread over the workers and overlaps parsing.
 */

import fs from 'node:fs';
import os from 'node:os';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';

import { extractFacts, extractorsOf } from './facts.mjs';
import { openGrammars } from './grammars.mjs';
import { BUILT_IN_PACKS } from './library-packs.mjs';

const WORKER = new URL('./fact-worker.mjs', import.meta.url);
// each worker compiles its own grammars (~0.3 s); below this many files per worker that start
// costs more than the parsing it takes over
const FILES_PER_WORKER = 100;
const PLUGIN_NODE_MODULES = fileURLToPath(new URL('../../node_modules', import.meta.url));

/**
 * @typedef {{path: string, packs?: string[]} & ({text: string}|{file: string})} Source a file's text, or the
 *   absolute file to read it from; packs: as extractFacts() has them
 */

/**
 * How many workers a run over this many sources repays.
 * @param {number} count
 * @returns {number} 1 or less keeps the run on the calling thread
 */
export function threadsFor(count) {
  return Math.min(os.availableParallelism() - 1, Math.ceil(count / FILES_PER_WORKER));
}

/**
 * The sources with their text: one given by file is read here, unless it is over `maxBytes`, in
 * which case it is dropped unread.
 * @param {Source[]} list
 * @param {number} [maxBytes]
 * @returns {{sources: Array<{path: string, text: string}>, read: number}} read: files read from disk
 */
export function loadSources(list, maxBytes = Infinity) {
  const sources = [];
  let read = 0;
  for (const s of list) {
    if (!('file' in s)) {
      sources.push(s);
      continue;
    }
    if (fs.statSync(s.file).size > maxBytes) continue;
    const { file, ...source } = s;
    sources.push({ ...source, text: fs.readFileSync(file, 'utf8') });
    read++;
  }
  return { sources, read };
}

/**
 * Workers started ahead of the run that uses them, so their start and grammar loading overlap the
 * work that decides what to parse and by which packs. `extract` may be called once; it closes the pool when done.
 * @param {number} threads
 * @param {{nodeModules?: string}} [opts]
 * @returns {{extract: (sources: Source[], opts?: {batch?: number, maxBytes?: number, forGraph?: boolean, packs?: import('./pack-scope.mjs').Pack[], calls?: boolean}) => Promise<PoolResult>, close: () => Promise<void>}}
 *
 * @typedef {{facts: import('./facts.mjs').Fact[], extractors: Record<string, string>, parser: boolean, workers: number, read: number}} PoolResult
 *   parser: whether a parser runtime was started, here or in a worker; workers: how many were
 *   started; read: source files read from disk
 */
export function openPool(threads, { nodeModules = PLUGIN_NODE_MODULES } = {}) {
  let failed = null;
  const workers = Array.from({ length: threads }, () => new Worker(WORKER, { workerData: { nodeModules } }));
  const exited = workers.map((w) => new Promise((resolve) => {
    w.on('error', (err) => { failed ??= err; });
    w.on('exit', (code) => {
      if (code !== 0) failed ??= new Error(`fact worker exited (${code})`);
      resolve();
    });
  }));
  // closing the port ends a worker by itself; terminate() from outside can abort Node on Windows
  const close = async () => {
    for (const w of workers) w.postMessage(null);
    await Promise.all(exited);
  };

  async function extract(sources, { batch = 32, maxBytes = Infinity, forGraph = false, packs = BUILT_IN_PACKS, calls = false } = {}) {
    // once for all batches: what is worked out of the packs is kept for as long as they are the same array
    for (const w of workers) w.postMessage({ packs });
    const batches = [];
    for (let i = 0; i < sources.length; i += batch) batches.push(sources.slice(i, i + batch));
    const results = new Array(batches.length);
    let read = 0;
    let next = 0;
    const drain = (w, i) => new Promise((resolve) => {
      const send = () => {
        if (failed || next >= batches.length) {
          w.off('message', onMessage);
          return resolve();
        }
        const id = next++;
        w.postMessage({ id, sources: batches[id], maxBytes, forGraph, calls });
      };
      const onMessage = ({ id, facts, read: n, error }) => {
        if (error) failed ??= new Error(`fact worker failed: ${error}`);
        else {
          results[id] = facts;
          read += n;
        }
        send();
      };
      w.on('message', onMessage);
      // a worker that dies mid-batch answers no more
      exited[i].then(resolve);
      send();
    });
    await Promise.all(workers.map(drain));
    await close();
    if (failed) throw failed;
    const lost = results.findIndex((r) => r === undefined);
    if (lost >= 0) throw new Error(`fact workers left batch ${lost} unread`);
    const facts = results.flat();
    return { facts, extractors: extractorsOf(facts), parser: true, workers: threads, read };
  }

  return { extract, close };
}

/**
 * Extract facts, in parallel when the input is large enough to repay starting workers.
 * @param {Source[]} sources
 * @param {{threads?: number, batch?: number, nodeModules?: string, maxBytes?: number, forGraph?: boolean, packs?: import('./pack-scope.mjs').Pack[], calls?: boolean}} [opts]
 *   threads: workers at most (1 keeps everything on this thread); batch: sources per message;
 *   maxBytes: a source given by file and larger than this is skipped; forGraph, packs, calls: as extractFacts()
 * @returns {Promise<PoolResult>}
 */
export async function extractInParallel(sources, {
  threads = threadsFor(sources.length),
  batch = 32,
  nodeModules = PLUGIN_NODE_MODULES,
  maxBytes = Infinity,
  forGraph = false,
  packs = BUILT_IN_PACKS,
  calls = false,
} = {}) {
  // starting the parser runtime costs more than an extract that reuses every fact
  if (!sources.length) return { facts: [], extractors: {}, parser: false, workers: 0, read: 0 };
  const count = Math.min(threads, Math.ceil(sources.length / batch));
  if (count <= 1) {
    const { sources: loaded, read } = loadSources(sources, maxBytes);
    if (!loaded.length) return { facts: [], extractors: {}, parser: false, workers: 0, read };
    return { ...await extractFacts(loaded, { grammars: await openGrammars(nodeModules), forGraph, packs, calls }), parser: true, workers: 0, read };
  }
  return openPool(count, { nodeModules }).extract(sources, { batch, maxBytes, forGraph, packs, calls });
}
