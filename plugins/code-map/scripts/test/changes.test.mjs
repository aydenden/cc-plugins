import assert from 'node:assert/strict';
import test from 'node:test';

import { ghChanges, gitChanges, parseNameStatus, parseNumstat, summarize } from '../lib/changes.mjs';

test('a summary counts files and lines by status and by folder two levels deep, biggest folder first', () => {
  const s = summarize([
    { path: 'src/app/a.ts', status: 'M', add: 3, del: 1 },
    { path: 'src/app/deep/b.ts', status: 'A', add: 10, del: 0 },
    { path: 'src/lib/c.ts', status: 'D', add: 0, del: 7 },
    { path: 'src/app/d.ts', status: 'R', add: 0, del: 0, from: 'src/app/old.ts' },
    { path: 'README.md', status: 'M', add: 1, del: 1 },
  ]);
  assert.deepEqual(s.total, { files: 5, add: 14, del: 9, A: 1, M: 2, D: 1, R: 1 });
  assert.deepEqual(s.folders, [
    { folder: 'src/app', files: 3, add: 13, del: 1, A: 1, M: 1, R: 1 },
    { folder: '.', files: 1, add: 1, del: 1, M: 1 },
    { folder: 'src/lib', files: 1, add: 0, del: 7, D: 1 },
  ]);
});

test('a summary of no changes is all zeros and no folders', () => {
  assert.deepEqual(summarize([]), { total: { files: 0, add: 0, del: 0 }, folders: [] });
});

// `git diff -z` ends every field with a NUL and never quotes a path
const z = (...fields) => fields.map((f) => `${f}\0`).join('');

test('name-status: adds, modifies, deletes, type changes, renames and copies', () => {
  const m = parseNameStatus(z('A', 'src/new.ts', 'D', 'src/old.ts', 'R087', 'src/x.ts', 'src/y.ts', 'T', 'src/link', 'C100', 'src/a.ts', 'src/copy.ts'));
  assert.deepEqual([...m], [
    ['src/new.ts', { status: 'A' }],
    ['src/old.ts', { status: 'D' }],
    ['src/y.ts', { status: 'R', from: 'src/x.ts' }],
    ['src/link', { status: 'M' }],
    ['src/copy.ts', { status: 'A' }],
  ]);
});

test('numstat: counts, binary files as zero, and a rename under its new path', () => {
  const m = parseNumstat(z('3\t1\tsrc/a.ts', '-\t-\timg.png', '2\t2\t', 'src/x.ts', 'src/y.ts', '1\t0\tlast.md'));
  assert.deepEqual([...m], [
    ['src/a.ts', { add: 3, del: 1 }],
    ['img.png', { add: 0, del: 0 }],
    ['src/y.ts', { add: 2, del: 2 }],
    ['last.md', { add: 1, del: 0 }],
  ]);
});

test('git changes join both outputs, keeping paths as they are on disk', () => {
  const c = gitChanges(z('M', 'src/한글.ts', 'R090', 'src/x.ts', 'src/a => b.ts'), z('3\t1\tsrc/한글.ts', '2\t2\t', 'src/x.ts', 'src/a => b.ts'));
  assert.deepEqual(c, [
    { path: 'src/a => b.ts', status: 'R', add: 2, del: 2, from: 'src/x.ts' },
    { path: 'src/한글.ts', status: 'M', add: 3, del: 1 },
  ]);
});

test('gh pull request files map GitHub statuses', () => {
  const c = ghChanges('added\tb.ts\t5\t0\t\nrenamed\tc.ts\t1\t1\told-c.ts\nremoved\ta.ts\t0\t7\t\n');
  assert.deepEqual(c, [
    { path: 'a.ts', status: 'D', add: 0, del: 7 },
    { path: 'b.ts', status: 'A', add: 5, del: 0 },
    { path: 'c.ts', status: 'R', add: 1, del: 1, from: 'old-c.ts' },
  ]);
});

test('🚨 an unknown GitHub status is an error, not a silent modify', () => {
  assert.throws(() => ghChanges('weird\ta.ts\t1\t1\t'), /unknown file status/);
});
