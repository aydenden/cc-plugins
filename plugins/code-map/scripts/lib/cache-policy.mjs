/**
 * Cache policy for code-map: where the cache lives, how big it may grow, and which repo
 * entries to drop when it grows past that. Pure — every input arrives as an argument, so the
 * adapter (cache.mjs) owns the filesystem and this file owns the decisions.
 */

import path from 'node:path';

export const DEFAULT_MAX = '2G';

const UNITS = { '': 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 };

/**
 * Parse a human size such as "2G", "500M", "1.5g", "10GB" or a plain byte count.
 * @param {string} text
 * @returns {number} bytes
 * @throws {Error} when the text is not a positive size — a typo must not silently become the default
 */
export function parseSize(text) {
  const m = /^\s*(\d+(?:\.\d+)?)\s*([kmgt]?)(?:i?b)?\s*$/i.exec(String(text));
  if (!m) throw new RangeError(`not a size: "${text}" (use e.g. 2G, 500M, 1073741824)`);
  const bytes = Math.floor(Number(m[1]) * UNITS[m[2].toUpperCase()]);
  if (bytes <= 0) throw new RangeError(`size must be positive: "${text}"`);
  return bytes;
}

/**
 * Resolve the cache root and size cap from the environment.
 * CODE_MAP_CACHE_DIR wins; otherwise the cache sits under the Claude Code config folder.
 * @param {Record<string, string|undefined>} env
 * @param {string} home the user's home directory
 * @returns {{root: string, maxBytes: number}}
 */
export function cacheSettings(env, home) {
  const config = env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
  const root = env.CODE_MAP_CACHE_DIR || path.join(config, 'code-map', 'cache');
  const maxBytes = parseSize(env.CODE_MAP_CACHE_MAX || DEFAULT_MAX);
  return { root, maxBytes };
}

/**
 * Where the packs of this machine lie: outside the cache, which is cut down to size.
 * CODE_MAP_PACKS_DIR wins; otherwise under the Claude Code config folder.
 * @param {Record<string, string|undefined>} env
 * @param {string} home the user's home directory
 */
export const packsFolder = (env, home) => env.CODE_MAP_PACKS_DIR || path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'code-map', 'packs');

/**
 * Choose repo entries to delete so the cache fits under the cap. Least recently used goes first;
 * the entry in use right now is never chosen, even when it alone is over the cap.
 * @param {Array<{key: string, bytes: number, lastUsed: number}>} entries
 * @param {number} maxBytes
 * @param {string} [currentKey]
 * @returns {string[]} keys to delete, oldest first
 */
export function planEviction(entries, maxBytes, currentKey) {
  let total = entries.reduce((sum, e) => sum + e.bytes, 0);
  const victims = [];
  const candidates = entries
    .filter((e) => e.key !== currentKey)
    .sort((a, b) => a.lastUsed - b.lastUsed || a.key.localeCompare(b.key));
  for (const e of candidates) {
    if (total <= maxBytes) break;
    victims.push(e.key);
    total -= e.bytes;
  }
  return victims;
}

/**
 * True when `target` is strictly inside `root` — the guard every delete passes through.
 * @param {string} root
 * @param {string} target
 * @returns {boolean}
 */
export function isInside(root, target) {
  const rel = path.relative(path.resolve(root), path.resolve(target));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}
