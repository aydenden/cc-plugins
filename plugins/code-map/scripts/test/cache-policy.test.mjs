import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import { cacheSettings, isInside, parseSize, planEviction } from '../lib/cache-policy.mjs';

// --- parseSize ---

test('sizes with units become bytes', () => {
  assert.equal(parseSize('2G'), 2 * 1024 ** 3);
  assert.equal(parseSize('500M'), 500 * 1024 ** 2);
  assert.equal(parseSize('1.5g'), Math.floor(1.5 * 1024 ** 3));
  assert.equal(parseSize('10GB'), 10 * 1024 ** 3);
  assert.equal(parseSize('64KiB'), 64 * 1024);
  assert.equal(parseSize('1073741824'), 1073741824);
});

test('🚨 a malformed or zero size throws instead of falling back', () => {
  for (const bad of ['', 'big', '2X', '-1G', '0', 'G2']) assert.throws(() => parseSize(bad), /size/);
});

// --- cacheSettings ---

// joined paths use the platform separator; compare them in '/' form so the test runs on Windows too
const slashed = (p) => p.split(path.sep).join('/');

test('the cache defaults to the Claude config folder with a 2G cap', () => {
  const s = cacheSettings({}, '/home/u');
  assert.deepEqual({ ...s, root: slashed(s.root) }, { root: '/home/u/.claude/code-map/cache', maxBytes: 2 * 1024 ** 3 });
});

test('CLAUDE_CONFIG_DIR moves the default, CODE_MAP_CACHE_DIR overrides it, CODE_MAP_CACHE_MAX sets the cap', () => {
  assert.equal(slashed(cacheSettings({ CLAUDE_CONFIG_DIR: '/cfg' }, '/home/u').root), '/cfg/code-map/cache');
  const s = cacheSettings({ CLAUDE_CONFIG_DIR: '/cfg', CODE_MAP_CACHE_DIR: '/tmp/cm', CODE_MAP_CACHE_MAX: '300M' }, '/home/u');
  assert.deepEqual(s, { root: '/tmp/cm', maxBytes: 300 * 1024 ** 2 });
});

test('🚨 an invalid CODE_MAP_CACHE_MAX is an error', () => {
  assert.throws(() => cacheSettings({ CODE_MAP_CACHE_MAX: 'lots' }, '/home/u'), /size/);
});

// --- planEviction ---

const e = (key, bytes, lastUsed) => ({ key, bytes, lastUsed });

test('nothing is evicted under the cap', () => {
  assert.deepEqual(planEviction([e('a', 10, 1), e('b', 10, 2)], 20), []);
});

test('least recently used entries go first until the total fits', () => {
  assert.deepEqual(planEviction([e('new', 10, 3), e('old', 10, 1), e('mid', 10, 2)], 15), ['old', 'mid']);
});

test('🚨 the entry in use is never evicted, even when it alone exceeds the cap', () => {
  assert.deepEqual(planEviction([e('cur', 100, 1), e('other', 5, 2)], 50, 'cur'), ['other']);
});

test('equal timestamps evict in key order so the plan is deterministic', () => {
  assert.deepEqual(planEviction([e('b', 10, 1), e('a', 10, 1)], 10), ['a']);
});

// --- isInside ---

test('only paths strictly inside the root pass the delete guard', () => {
  assert.equal(isInside('/c/root', '/c/root/abc'), true);
  assert.equal(isInside('/c/root', '/c/root'), false);
  assert.equal(isInside('/c/root', '/c/root/../other'), false);
  assert.equal(isInside('/c/root', '/c/rootx/abc'), false);
});
