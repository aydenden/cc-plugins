import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { evict, openRepoCache, readJson, touch, writeAtomic } from '../lib/cache.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cache-'));

test('a repo gets a stable folder under the cache root and a meta.json on touch', () => {
  const root = tmp();
  const repo = tmp();
  const env = { CODE_MAP_CACHE_DIR: root };
  const a = openRepoCache(repo, { env });
  const b = openRepoCache(repo, { env });
  assert.equal(a.dir, b.dir);
  assert.ok(a.dir.startsWith(root));
  touch(a);
  assert.equal(readJson(path.join(a.dir, 'meta.json')).repoPath, fs.realpathSync(repo));
});

test('🚨 eviction drops the least recently used other repo and keeps the current one', () => {
  const root = tmp();
  const env = { CODE_MAP_CACHE_DIR: root, CODE_MAP_CACHE_MAX: '50K' };
  const old = path.join(root, 'old0000000000000');
  writeAtomic(path.join(old, 'graph.json'), 'x'.repeat(40 * 1024));
  writeAtomic(path.join(old, 'meta.json'), JSON.stringify({ lastUsed: 1 }));
  const cur = openRepoCache(tmp(), { env });
  writeAtomic(path.join(cur.dir, 'graph.json'), 'y'.repeat(30 * 1024));
  touch(cur);
  const r = evict(cur);
  assert.deepEqual(r.evicted, ['old0000000000000']);
  assert.ok(!fs.existsSync(old));
  assert.ok(fs.existsSync(path.join(cur.dir, 'graph.json')));
  assert.equal(r.overCap, false);
});

test('a fresh eviction lock held by another session skips eviction instead of racing it', () => {
  const root = tmp();
  const cur = openRepoCache(tmp(), { env: { CODE_MAP_CACHE_DIR: root, CODE_MAP_CACHE_MAX: '1K' } });
  fs.mkdirSync(path.join(root, '.evict.lock'));
  assert.match(evict(cur).skipped, /lock/);
});
