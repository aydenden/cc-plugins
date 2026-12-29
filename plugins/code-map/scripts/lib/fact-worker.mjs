/**
 * One worker of fact-pool.mjs: opens the grammars once, then reads each batch of sources it is
 * sent — from disk for those given by file — and answers with their facts.
 */

import { parentPort, workerData } from 'node:worker_threads';

import { loadSources } from './fact-pool.mjs';
import { extractFacts } from './facts.mjs';
import { openGrammars } from './grammars.mjs';

const grammars = await openGrammars(workerData.nodeModules);

parentPort.on('message', async (msg) => {
  // closing the port ends the worker by itself; terminate() from outside can abort Node on Windows
  if (msg === null) return parentPort.close();
  const { id, sources: given, maxBytes, forGraph, calls } = msg;
  try {
    const { sources, read } = loadSources(given, maxBytes ?? Infinity);
    const { facts } = await extractFacts(sources, { grammars, forGraph, packs: workerData.packs, calls });
    parentPort.postMessage({ id, facts, read });
  } catch (err) {
    parentPort.postMessage({ id, error: err.stack ?? String(err) });
  }
});
