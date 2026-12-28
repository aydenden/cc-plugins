import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { filesOf } from '../import-accuracy/clones.mjs';

test('the files of a clone leave out links and submodules, also where a link was checked out as text', (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'clones-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  git('init', '-q');
  fs.mkdirSync(path.join(dir, 'src'));
  for (const [f, text] of [['src/a.js', 'export {};'], ['src/run.js', '#!/usr/bin/env node'], ['src/한글 이름.js', ''], ['src/link.js', './a.js']]) fs.writeFileSync(path.join(dir, f), text);
  git('add', '.');
  git('update-index', '--chmod=+x', 'src/run.js');
  // the index says link; on disk stands the text a system without links writes
  git('update-index', '--cacheinfo', `120000,${git('hash-object', '-w', 'src/link.js')},src/link.js`);
  git('update-index', '--add', '--cacheinfo', `160000,${'d'.repeat(40)},vendor/lib`);
  assert.deepEqual(filesOf(dir), ['src/a.js', 'src/run.js', 'src/한글 이름.js']);
});
