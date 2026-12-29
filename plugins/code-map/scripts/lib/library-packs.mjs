/**
 * The packs code-map comes with, read from scripts/packs — the filesystem side of pack-schema.mjs and pack-rows.mjs.
 */

import fs from 'node:fs';

import { pointRows, valueRows } from './pack-rows.mjs';
import { errorsOf } from './pack-schema.mjs';

const DIR = new URL('../packs/', import.meta.url);

function opened(file) {
  const pack = JSON.parse(fs.readFileSync(new URL(file, DIR), 'utf8'));
  const errors = errorsOf(pack);
  if (errors.length) throw new Error(`${file} is no pack code-map can read:\n${errors.join('\n')}`);
  return pack;
}

const PACKS = fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).sort().map(opened);

/** The rows of every pack's points, in the form of point-packs.mjs. */
export const LIBRARY_ROWS = PACKS.flatMap(pointRows);
/** What functions of the libraries make. */
export const VALUE_ROWS = PACKS.flatMap(valueRows);
/** Every package a pack is about. */
export const LIBRARY_PACKAGES = new Set(PACKS.flatMap((p) => Object.keys(p.packages)));
