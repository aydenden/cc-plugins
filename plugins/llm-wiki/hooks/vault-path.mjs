/**
 * vault-path.mjs — path identity shared by the vault hooks.
 *
 * A tool payload names a file however the caller typed it: `C:\dev\…` and
 * `C:/dev/…` both occur in real sessions, and so does a different drive-letter
 * case. Every hook that asks "is this the vault's file?" has to answer through
 * the same normalisation, or one of them silently stops matching.
 */

import fs from 'node:fs';
import path from 'node:path';

/** Absolute, symlink-resolved path for comparison; falls back to the plain resolve. */
export function canonical(p) {
  const abs = path.resolve(p);
  try {
    return fs.realpathSync.native(abs);
  } catch {
    return abs;
  }
}

/** The vault path from the environment, or null when unset or missing. */
export function vaultFromEnv(env = process.env) {
  const vault = env.WIKI_PATH || env.OBSIDIAN_VAULT_PATH;
  return vault && fs.existsSync(vault) ? vault : null;
}

/** `filePath` relative to the vault root, both sides canonicalised. */
export function vaultRelative(vault, filePath) {
  return path.relative(canonical(vault), canonical(filePath));
}
