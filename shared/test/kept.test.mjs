// A result is used again only while everything it was worked out from is the same.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

import { codeOf, keep } from '../import-accuracy/kept.mjs';

function scratch(t, files = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kept-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
  return dir;
}

test('the same inputs give the kept value, maps and sets included; any other input works it out again', async (t) => {
  const dir = scratch(t);
  let runs = 0;
  const get = (inputs) => keep('truth', inputs, () => { runs++; return { edges: new Map([['a', new Set(['b'])]]), run: runs }; }, { dir });
  const one = await get({ commit: 'c1', sources: ['a', 'b'] });
  assert.deepEqual(await get({ commit: 'c1', sources: ['a', 'b'] }), one);
  assert.equal(runs, 1);
  assert.equal((await get({ commit: 'c2', sources: ['a', 'b'] })).run, 2);
  assert.equal((await get({ commit: 'c1', sources: ['a'] })).run, 3);
});

test('a failure is not kept, and a damaged file is worked out again', async (t) => {
  const dir = scratch(t);
  await assert.rejects(keep('truth', { a: 1 }, () => { throw new Error('no'); }, { dir }), /no/);
  assert.equal(await keep('truth', { a: 1 }, () => 'first', { dir }), 'first');
  const [file] = fs.readdirSync(dir);
  fs.writeFileSync(path.join(dir, file), 'x');
  assert.equal(await keep('truth', { a: 1 }, () => 'again', { dir }), 'again');
});

test('KEPT_RESULTS=off works everything out and keeps nothing', async (t) => {
  const dir = scratch(t);
  const env = { KEPT_RESULTS: 'off' };
  assert.equal(await keep('truth', {}, () => 1, { dir, env }), 1);
  assert.equal(await keep('truth', {}, () => 2, { dir, env }), 2);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('the code of a module is its own text and that of every file it imports, however far', (t) => {
  const dir = scratch(t, {
    'a.mjs': "import { b } from './lib/b.mjs';\nimport ts from 'typescript';", 'lib/b.mjs': "export * from '../c.mjs';",
    'c.mjs': "const d = await import('./d.mjs');", 'd.mjs': "import './a.mjs';", 'other.mjs': '',
  });
  const of = () => codeOf(pathToFileURL(path.join(dir, 'a.mjs')));
  const was = of();
  fs.writeFileSync(path.join(dir, 'other.mjs'), 'changed');
  assert.equal(of(), was);
  for (const f of ['a.mjs', 'lib/b.mjs', 'c.mjs', 'd.mjs']) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    fs.writeFileSync(path.join(dir, f), `${text}\n// changed`);
    assert.notEqual(of(), was, f);
    fs.writeFileSync(path.join(dir, f), text);
  }
  assert.equal(of(), was);
});
