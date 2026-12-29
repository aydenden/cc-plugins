/**
 * The packs code-map comes with, read from scripts/packs, and those of this machine — the filesystem side of
 * pack-schema.mjs and pack-rows.mjs.
 */

import fs from 'node:fs';
import path from 'node:path';

import { errorsOf } from './pack-schema.mjs';

const DIR = new URL('../packs/', import.meta.url);

function opened(file) {
  const pack = JSON.parse(fs.readFileSync(new URL(file, DIR), 'utf8'));
  const errors = errorsOf(pack);
  if (errors.length) throw new Error(`${file} is no pack code-map can read:\n${errors.join('\n')}`);
  return pack;
}

/** @type {import('./pack-scope.mjs').Pack[]} */
export const BUILT_IN_PACKS = fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).sort().map(opened);

const EXAMPLES = '.examples.json';
/** The file with the examples of a pack, beside it. */
export const examplesOf = (file) => file.replace(/\.json$/, EXAMPLES);

/**
 * Read a pack someone wrote.
 * @param {string} file
 * @returns {{pack: import('./pack-scope.mjs').Pack}|{errors: string[]}}
 */
export function readPack(file) {
  let pack;
  try { pack = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) { return { errors: [`cannot be read: ${err.message}`] }; }
  const errors = errorsOf(pack);
  return errors.length ? { errors } : { pack };
}

/**
 * The packs of this machine. One that cannot be read is left out, so that it does not stop every answer.
 * @param {string} dir it need not be there
 * @returns {{packs: import('./pack-scope.mjs').Pack[], broken: string[]}} broken: why each of the others is not read
 */
export function localPacks(dir) {
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json') && !f.endsWith(EXAMPLES)).sort() : [];
  const packs = [];
  const broken = [];
  for (const f of files) {
    const { pack, errors } = readPack(path.join(dir, f));
    const twice = pack && packs.some((p) => p.name === pack.name);
    if (pack && !twice) packs.push(pack);
    else broken.push(`${f}: ${twice ? `another file is the pack ${pack.name}` : errors.join('; ')}`);
  }
  return { packs, broken };
}
