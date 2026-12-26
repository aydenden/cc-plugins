// code-map's import edges on real repositories, held to the committed baseline. The clones must be there
// already: a missing one fails with the command that fetches it, since a skip would hide the lost check.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const TOOL = 'shared/import-accuracy';
const { repos } = JSON.parse(fs.readFileSync(path.join(ROOT, TOOL, 'corpus.json'), 'utf8'));

/** Run the measurement of one repo from a checkout of this repository, without the network. */
const measure = (root, repo, env = {}) => new Promise((done) => {
  execFile(process.execPath, [path.join(root, TOOL, 'import-accuracy.mjs'), '--repo', repo, '--no-fetch'],
    { env: { ...process.env, ...env } }, (e, stdout, stderr) => done({ code: e ? e.code : 0, stderr }));
});

const scratch = (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'import-accuracy-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

/** This repository's tool and the code it measures, without the packages of the folders named. */
function copyWithout(dir, ...bare) {
  for (const folder of [TOOL, 'plugins/code-map']) {
    fs.cpSync(path.join(ROOT, folder), path.join(dir, folder), {
      recursive: true, filter: (f) => !(bare.includes(folder) && path.basename(f) === 'node_modules'),
    });
  }
}

describe('import edges match the baseline', { concurrency: true }, () => {
  for (const repo of Object.keys(repos)) {
    test(repo, async () => {
      const { code, stderr } = await measure(ROOT, repo);
      assert.equal(code, 0, stderr);
    });
  }
});

describe('a check that cannot run fails and names the command to run', { concurrency: true }, () => {
  const repoOf = (lang) => Object.keys(repos).find((r) => repos[r].lang === lang);
  const repo = repoOf(undefined);

  test('no clone, and nothing is fetched', async (t) => {
    const cache = scratch(t);
    const { code, stderr } = await measure(ROOT, repo, { IMPORT_ACCURACY_CACHE: cache });
    assert.equal(code, 2);
    assert.match(stderr, /node shared\/import-accuracy\/import-accuracy\.mjs/);
    assert.deepEqual(fs.readdirSync(cache), []);
  });

  test('no go', async (t) => {
    const { code, stderr } = await measure(ROOT, repoOf('go'), { PATH: scratch(t) });
    assert.equal(code, 2);
    assert.match(stderr, /go is missing: install it from https:\/\/go\.dev\/dl/);
  });

  test('no typescript', async (t) => {
    const dir = scratch(t);
    copyWithout(dir, TOOL);
    const { code, stderr } = await measure(dir, repo);
    assert.equal(code, 2);
    assert.match(stderr, /cd shared\/import-accuracy && npm ci --ignore-scripts/);
  });

  test('no parser', async (t) => {
    const dir = scratch(t);
    copyWithout(dir, 'plugins/code-map');
    const { code, stderr } = await measure(dir, repo);
    assert.equal(code, 2);
    assert.match(stderr, /cd plugins\/code-map && npm ci --ignore-scripts/);
  });
});
