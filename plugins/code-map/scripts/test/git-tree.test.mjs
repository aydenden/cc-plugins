import assert from 'node:assert/strict';
import test from 'node:test';

import { parseBatch, parseTree, rangeEnds } from '../lib/git-tree.mjs';

const oid = (c) => c.repeat(40);

test('a tree lists files and links; only regular files have a blob to read, and a submodule is no file', () => {
  const z = [
    `100644 blob ${oid('a')}\tsrc/a.ts`,
    `100755 blob ${oid('b')}\tbin/run`,
    `120000 blob ${oid('c')}\tsrc/link.ts`,
    `160000 commit ${oid('d')}\tvendor/lib`,
    `100644 blob ${oid('e')}\tsrc/한글 이름\t탭.ts`,
  ].map((l) => `${l}\0`).join('');
  const { files, oids } = parseTree(z);
  assert.deepEqual(files, ['src/a.ts', 'bin/run', 'src/link.ts', 'src/한글 이름\t탭.ts']);
  assert.deepEqual([...oids], [['src/a.ts', oid('a')], ['bin/run', oid('b')], ['src/한글 이름\t탭.ts', oid('e')]]);
  assert.deepEqual(parseTree(''), { files: [], oids: new Map() });
});

test('a batch gives back each blob byte for byte, in order: empty, ending in newlines, or holding a header-like line', () => {
  const blobs = ['', 'one\n\n', `${oid('f')} blob 3\nabc`, '한글'].map((s) => Buffer.from(s));
  const out = Buffer.concat(blobs.flatMap((b) => [Buffer.from(`${oid('a')} blob ${b.length}\n`), b, Buffer.from('\n')]));
  assert.deepEqual(parseBatch(out), blobs);
  assert.deepEqual(parseBatch(Buffer.alloc(0)), []);
});

test('🚨 a missing object, or one that is not a blob, is an error rather than an empty file', () => {
  assert.throws(() => parseBatch(Buffer.from(`${oid('a')} missing\n`)), /a{40} missing/);
  assert.throws(() => parseBatch(Buffer.from(`${oid('a')} tree 0\n\n`)), /tree/);
});

test('the ends of a range are the ones git diff compares: `...` from the merge base, an empty end is HEAD', () => {
  assert.deepEqual(rangeEnds('main..topic'), { from: 'main', to: 'topic', mergeBase: false });
  assert.deepEqual(rangeEnds('main...topic'), { from: 'main', to: 'topic', mergeBase: true });
  assert.deepEqual(rangeEnds('v1.2...'), { from: 'v1.2', to: 'HEAD', mergeBase: true });
  assert.deepEqual(rangeEnds('..topic'), { from: 'HEAD', to: 'topic', mergeBase: false });
  assert.equal(rangeEnds('main'), null);
});
