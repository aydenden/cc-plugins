/**
 * One worker of fact-pool.mjs: opens the grammars once and is sent the packs, then reads each batch of sources
 * it is sent — from disk for those given by file — and answers with their facts.
 */

import { parentPort, workerData } from 'node:worker_threads';

import { loadSources } from './fact-pool.mjs';
import { extractFacts } from './facts.mjs';
import { openGrammars } from './grammars.mjs';

const grammars = await openGrammars(workerData.nodeModules);
let packs;

parentPort.on('message', async (msg) => {
  // closing the port ends the worker by itself; terminate() from outside can abort Node on Windows
  if (msg === null) return parentPort.close();
  if (msg.packs) { packs = msg.packs; return undefined; }
  const { id, sources: given, maxBytes, forGraph, calls } = msg;
  try {
    const { sources, read } = loadSources(given, maxBytes ?? Infinity);
    const { facts } = await extractFacts(sources, { grammars, forGraph, packs, calls });
    parentPort.postMessage({ id, facts, read });
  } catch (err) {
    parentPort.postMessage({ id, error: err.stack ?? String(err) });
  }
});
