// What code-map's integration links add up to on real repositories, held to the committed totals: links and
// open points, state links against TypeScript's symbols, routes against an OpenAPI document. As in
// import-accuracy-corpus.test.mjs, a missing clone fails with the command that fetches it.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const TOOL = fileURLToPath(new URL('../import-accuracy/', import.meta.url));
const json = (name) => JSON.parse(fs.readFileSync(path.join(TOOL, name), 'utf8'));
const { repos } = json('link-corpus.json');

const run = (script, args, env = {}) => new Promise((done) => {
  execFile(process.execPath, [path.join(TOOL, script), '--no-fetch', ...args], { env: { ...process.env, ...env }, maxBuffer: 1 << 26 },
    (e, stdout, stderr) => done({ code: e ? e.code : 0, stderr }));
});

describe('the totals are the committed ones', { concurrency: true }, () => {
  for (const [what, script, args] of [
    ['links and open points of the guarded repos', 'link-measure.mjs', ['--group', 'guard']],
    ...Object.keys(json('state-corpus.json').repos).map((repo) => [`state links of ${repo} against the symbols`, 'state-measure.mjs', ['--repo', repo]]),
    ['routes of Kavita against its document', 'route-measure.mjs', ['--target', 'Kavita']],
    ['calls of the Kavita web client against the document', 'route-measure.mjs', ['--target', 'Kavita web']],
  ]) {
    test(what, async () => {
      const { code, stderr } = await run(script, args);
      assert.equal(code, 0, stderr);
    });
  }
});

test('every pinned repo has its totals, and no other', () => {
  assert.deepEqual(Object.keys(json('link-baseline.json')).sort(), Object.keys(repos).sort());
});

test('a repo two measurements read is pinned to one commit', () => {
  const pinned = new Map();
  for (const file of ['link-corpus.json', 'state-corpus.json', 'route-corpus.json', 'di-corpus.json', 'corpus.json']) {
    for (const [name, { url, commit }] of Object.entries(json(file).repos)) {
      const was = pinned.get(name) ?? pinned.set(name, { url, commit, file }).get(name);
      assert.deepEqual({ url, commit }, { url: was.url, commit: was.commit }, `${name}: ${file} differs from ${was.file}, and both use one clone`);
    }
  }
});

test('no clone: the command that fetches it is named, and nothing is fetched', async (t) => {
  const cache = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'link-corpus-')));
  t.after(() => fs.rmSync(cache, { recursive: true, force: true }));
  for (const [script, args] of [['link-measure.mjs', ['--repo', 'dub']], ['state-measure.mjs', ['--repo', 'tensorboard']], ['route-measure.mjs', ['--target', 'Novu']]]) {
    const { code, stderr } = await run(script, args, { IMPORT_ACCURACY_CACHE: cache });
    assert.equal(code, 2, stderr);
    assert.match(stderr, new RegExp(`run node shared/import-accuracy/${script.replace('.', '\\.')}`));
  }
  assert.deepEqual(fs.readdirSync(cache), []);
});
