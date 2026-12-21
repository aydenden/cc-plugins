import assert from 'node:assert/strict';
import test from 'node:test';
import { subfolderOf } from '../lib/repo.mjs';

test('a folder below the repo root is named by its path from the root, with a trailing slash', () => {
  assert.equal(subfolderOf('/work/wumpus/web/app', '/work/wumpus', { caseless: false }), 'web/app/');
});

test('the root itself, or a folder outside it, is no subfolder', () => {
  assert.equal(subfolderOf('/work/wumpus', '/work/wumpus', { caseless: false }), null);
  assert.equal(subfolderOf('/work/wumpus/', '/work/wumpus', { caseless: false }), null);
  assert.equal(subfolderOf('/work/glorp', '/work/wumpus', { caseless: false }), null);
  assert.equal(subfolderOf('/work/wumpus-old/web', '/work/wumpus', { caseless: false }), null);
});

test('on a caseless file system, drive letter case and slash direction do not matter', () => {
  assert.equal(subfolderOf('c:\\Work\\Wumpus\\Web', 'C:/work/wumpus', { caseless: true }), 'Web/');
  assert.equal(subfolderOf('C:\\work\\wumpus', 'C:/work/wumpus', { caseless: true }), null);
});

test('on a case-sensitive file system, a folder that differs only in case is another folder', () => {
  assert.equal(subfolderOf('/work/Wumpus/web', '/work/wumpus', { caseless: false }), null);
});
