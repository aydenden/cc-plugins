// What code-map draws on real repositories built on a DI framework, held to the committed baseline. As in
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
const guarded = Object.entries(json('di-corpus.json').repos).filter(([, r]) => r.guard);

const check = (tool, repo, framework, env = {}) => new Promise((done) => {
  execFile(process.execPath, [path.join(tool, `${framework}-di.mjs`), '--repo', repo, '--check', '--no-fetch'],
    { env: { ...process.env, ...env } }, (e, stdout, stderr) => done({ code: e ? e.code : 0, stderr }));
});
const scratch = (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'di-corpus-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

describe('edges and injected classes match the baseline', { concurrency: true }, () => {
  for (const [repo, { framework }] of guarded) {
    test(repo, async () => {
      const { code, stderr } = await check(TOOL, repo, framework);
      assert.equal(code, 0, stderr);
    });
  }
});

test('the baseline holds every guarded repo and no other', () => {
  assert.deepEqual(Object.keys(json('di-baseline.json')).sort(), guarded.map(([n]) => n).sort());
});

describe('a check that cannot pass says what to do', { concurrency: true }, () => {
  const [repo, { framework }] = guarded[0];

  test('no clone, and nothing is fetched', async (t) => {
    const cache = scratch(t);
    const { code, stderr } = await check(TOOL, repo, framework, { IMPORT_ACCURACY_CACHE: cache });
    assert.equal(code, 2);
    assert.match(stderr, new RegExp(`node shared/import-accuracy/${framework}-di\\.mjs`));
    assert.deepEqual(fs.readdirSync(cache), []);
  });

  test('a difference names the repo and the file', async (t) => {
    // the same tool, beside the same plugin, with one more disagreement expected than there is
    const dir = scratch(t);
    fs.mkdirSync(path.join(dir, 'shared'));
    fs.symlinkSync(path.join(TOOL, '../../plugins'), path.join(dir, 'plugins'), 'junction');
    fs.cpSync(TOOL, path.join(dir, 'shared/import-accuracy'), { recursive: true });
    const base = json('di-baseline.json');
    base[repo].known['missed src/a → src/b'] = 'made up';
    fs.writeFileSync(path.join(dir, 'shared/import-accuracy/di-baseline.json'), JSON.stringify(base));
    const { code, stderr } = await check(path.join(dir, 'shared/import-accuracy'), repo, framework);
    assert.equal(code, 1, stderr);
    assert.match(stderr, new RegExp(`${repo}: no longer happens, still listed: missed src/a → src/b`));
  });
});
