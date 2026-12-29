/**
 * Cache adapter: the filesystem side of cache-policy.mjs. One folder per repository under the
 * cache root, keyed by the repo's real path, with a meta.json that records when it was last used.
 * Writes go to a temp file and are renamed into place; eviction runs under a mkdir lock so two
 * sessions never delete at once.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { cacheSettings, isInside, planEviction } from './cache-policy.mjs';

const LOCK = '.evict.lock';
const STALE_LOCK_MS = 10 * 60 * 1000;
const LIB_DIR = fileURLToPath(new URL('./', import.meta.url));
const PACKS_DIR = fileURLToPath(new URL('../packs/', import.meta.url));
const NODE_MODULES = fileURLToPath(new URL('../../node_modules/', import.meta.url));

/**
 * Open the cache entry for one repository.
 * @param {string} repoRoot
 * @param {{env?: Record<string, string|undefined>, home?: string}} [opts]
 * @returns {{root: string, maxBytes: number, key: string, dir: string}}
 */
export function openRepoCache(repoRoot, { env = process.env, home = os.homedir() } = {}) {
  const { root, maxBytes } = cacheSettings(env, home);
  const real = fs.realpathSync(repoRoot);
  const key = createHash('sha256').update(real).digest('hex').slice(0, 16);
  const dir = path.join(root, key);
  fs.mkdirSync(dir, { recursive: true });
  return { root, maxBytes, key, dir, repoPath: real };
}

/**
 * Write a file atomically (temp + rename) inside the cache.
 * @param {string} file
 * @param {string} content
 */
export function writeAtomic(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, file);
}

/**
 * Read a JSON file, or null when it does not exist. A file that exists but does not parse is an error.
 * @param {string} file
 */
export function readJson(file) {
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** Names the extractor that writes facts: its own code, the packs it reads by and the parser packages it loads. */
export function extractorSalt() {
  const h = createHash('sha256');
  for (const [dir, ext] of [[LIB_DIR, '.mjs'], [PACKS_DIR, '.json']]) {
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(ext)).sort()) h.update(f).update(fs.readFileSync(path.join(dir, f)));
  }
  for (const pkg of ['web-tree-sitter', 'tree-sitter-wasm']) {
    h.update(`${pkg}@${readJson(path.join(NODE_MODULES, pkg, 'package.json'))?.version ?? 'none'}`);
  }
  return h.digest('hex').slice(0, 16);
}

/** Total bytes of every file under a directory. */
function dirBytes(dir) {
  let total = 0;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) total += dirBytes(p);
    else if (ent.isFile()) total += fs.statSync(p).size;
  }
  return total;
}

/**
 * Mark the entry as used now and record its repo path.
 * @param {{dir: string, repoPath: string}} cache
 */
export function touch(cache) {
  writeAtomic(path.join(cache.dir, 'meta.json'), JSON.stringify({ repoPath: cache.repoPath, lastUsed: Date.now() }, null, 2));
}

/** Take the eviction lock; a lock older than STALE_LOCK_MS is left over from a crash and is replaced. */
function takeLock(root) {
  const lock = path.join(root, LOCK);
  try {
    fs.mkdirSync(lock);
    return lock;
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
    if (Date.now() - fs.statSync(lock).mtimeMs < STALE_LOCK_MS) return null;
    fs.rmSync(lock, { recursive: true, force: true });
    fs.mkdirSync(lock);
    return lock;
  }
}

/**
 * Drop least recently used repo entries until the cache fits its cap.
 * @param {{root: string, maxBytes: number, key: string}} cache
 * @returns {{evicted: string[], totalBytes: number, skipped?: string, overCap?: boolean}}
 */
export function evict(cache) {
  const lock = takeLock(cache.root);
  if (!lock) return { evicted: [], totalBytes: 0, skipped: 'another session holds the eviction lock' };
  try {
    const entries = fs
      .readdirSync(cache.root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name !== LOCK)
      .map((d) => {
        const dir = path.join(cache.root, d.name);
        const meta = readJson(path.join(dir, 'meta.json'));
        return { key: d.name, bytes: dirBytes(dir), lastUsed: meta?.lastUsed ?? 0 };
      });
    const victims = planEviction(entries, cache.maxBytes, cache.key);
    for (const key of victims) {
      const target = path.join(cache.root, key);
      if (!isInside(cache.root, target)) throw new Error(`refusing to delete outside the cache: ${target}`);
      fs.rmSync(target, { recursive: true, force: true });
    }
    const totalBytes = entries.filter((e) => !victims.includes(e.key)).reduce((s, e) => s + e.bytes, 0);
    return { evicted: victims, totalBytes, overCap: totalBytes > cache.maxBytes };
  } finally {
    fs.rmSync(lock, { recursive: true, force: true });
  }
}
