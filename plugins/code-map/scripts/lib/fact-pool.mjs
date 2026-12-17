/**
 * Fact extraction spread over worker threads — the adapter that turns extractFacts() parallel.
 *
 * Parsing is CPU-bound wasm, so a thread per core shortens it, but each worker pays its own start
 * and grammar loading; small inputs therefore stay on the calling thread. Sources go out in
 * batches to whichever worker is idle and come back in input order, so the result equals one
 * extractFacts() call over the same list.
 */

import os from 'node:os';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';

import { extractFacts, extractorsOf } from './facts.mjs';
import { openGrammars } from './grammars.mjs';

const WORKER = new URL('./fact-worker.mjs', import.meta.url);
// each worker compiles its own grammars (~0.3 s); below this many files per worker that start
// costs more than the parsing it takes over
const FILES_PER_WORKER = 100;
const PLUGIN_NODE_MODULES = fileURLToPath(new URL('../../node_modules', import.meta.url));

/**
 * Extract facts, in parallel when the input is large enough to repay starting workers.
 * @param {Array<{path: string, text: string}>} sources
 * @param {{threads?: number, batch?: number, nodeModules?: string}} [opts]
 *   threads: workers at most (1 keeps everything on this thread); batch: sources per message
 * @returns {Promise<{facts: import('./facts.mjs').Fact[], extractors: Record<string, string>, parser: boolean, workers: number}>}
 *   parser: whether a parser runtime was started, here or in a worker; workers: how many were started
 */
export async function extractInParallel(sources, {
  threads = Math.min(os.availableParallelism() - 1, Math.ceil(sources.length / FILES_PER_WORKER)),
  batch = 32,
  nodeModules = PLUGIN_NODE_MODULES,
} = {}) {
  // starting the parser runtime costs more than an extract that reuses every fact
  if (!sources.length) return { facts: [], extractors: {}, parser: false, workers: 0 };
  const batches = [];
  for (let i = 0; i < sources.length; i += batch) batches.push(sources.slice(i, i + batch));
  const count = Math.min(threads, batches.length);
  if (count <= 1) return { ...await extractFacts(sources, { grammars: await openGrammars(nodeModules) }), parser: true, workers: 0 };

  const results = new Array(batches.length);
  let next = 0;
  let failed = null;
  const runWorker = () => new Promise((resolve) => {
    const w = new Worker(WORKER, { workerData: { nodeModules } });
    const send = () => {
      if (failed || next >= batches.length) return w.postMessage(null);
      const id = next++;
      w.postMessage({ id, sources: batches[id] });
    };
    w.on('message', ({ id, facts, error }) => {
      if (error) failed ??= new Error(`fact worker failed: ${error}`);
      else results[id] = facts;
      send();
    });
    w.on('error', (err) => { failed ??= err; });
    w.on('exit', (code) => {
      if (code !== 0) failed ??= new Error(`fact worker exited (${code})`);
      resolve();
    });
    send();
  });
  await Promise.all(Array.from({ length: count }, runWorker));
  if (failed) throw failed;
  const lost = results.findIndex((r) => r === undefined);
  if (lost >= 0) throw new Error(`fact workers left batch ${lost} unread`);
  const facts = results.flat();
  return { facts, extractors: extractorsOf(facts), parser: true, workers: count };
}
