/**
 * One worker of fact-pool.mjs: opens the grammars once, then reads each batch of sources it is
 * sent and answers with their facts.
 */

import { parentPort, workerData } from 'node:worker_threads';

import { extractFacts } from './facts.mjs';
import { openGrammars } from './grammars.mjs';

const grammars = await openGrammars(workerData.nodeModules);

parentPort.on('message', async (msg) => {
  // closing the port ends the worker by itself; terminate() from outside can abort Node on Windows
  if (msg === null) return parentPort.close();
  const { id, sources } = msg;
  try {
    const { facts } = await extractFacts(sources, { grammars });
    parentPort.postMessage({ id, facts });
  } catch (err) {
    parentPort.postMessage({ id, error: err.stack ?? String(err) });
  }
});
