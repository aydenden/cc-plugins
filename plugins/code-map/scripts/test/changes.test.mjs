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

test('name-status: adds, modifies, deletes and renames', () => {
  const m = parseNameStatus('A\tsrc/new.ts\nM\tsrc/a.ts\nD\tsrc/old.ts\nR087\tsrc/x.ts\tsrc/y.ts\nT\tsrc/link\n');
  assert.deepEqual(m.get('src/new.ts'), { status: 'A' });
  assert.deepEqual(m.get('src/old.ts'), { status: 'D' });
  assert.deepEqual(m.get('src/y.ts'), { status: 'R', from: 'src/x.ts' });
  assert.deepEqual(m.get('src/link'), { status: 'M' });
});

test('numstat: counts, binary files as zero, and both rename shorthands', () => {
  const m = parseNumstat('3\t1\tsrc/a.ts\n-\t-\timg.png\n2\t2\tsrc/{x.ts => y.ts}\n1\t0\told.md => new.md\n');
  assert.deepEqual(m.get('src/a.ts'), { add: 3, del: 1 });
  assert.deepEqual(m.get('img.png'), { add: 0, del: 0 });
  assert.deepEqual(m.get('src/y.ts'), { add: 2, del: 2 });
  assert.deepEqual(m.get('new.md'), { add: 1, del: 0 });
});

test('git changes join both outputs and add untracked files', () => {
  const c = gitChanges('M\tsrc/a.ts\nR090\tsrc/x.ts\tsrc/y.ts', '3\t1\tsrc/a.ts\n2\t2\tsrc/{x.ts => y.ts}', ['notes/todo.md', 'src/a.ts']);
  assert.deepEqual(c, [
    { path: 'notes/todo.md', status: 'A', add: 0, del: 0 },
    { path: 'src/a.ts', status: 'M', add: 3, del: 1 },
    { path: 'src/y.ts', status: 'R', add: 2, del: 2, from: 'src/x.ts' },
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
