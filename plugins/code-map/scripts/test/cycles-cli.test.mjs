import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../code-map.mjs', import.meta.url));

const uses = (...paths) => paths.map((p, i) => `import { v as v${i} } from '${p}';\n`).join('') + 'export const v = 1;\n';
/** web and db import each other, through different files; web/a and web/b import each other too. */
const TANGLED = {
  'web/a.ts': uses('./b', '../db/read'), 'web/b.ts': uses('./a', '../db/read'), 'web/c.ts': uses(),
  'db/read.ts': uses(), 'db/write.ts': uses('../web/c'), 'log/log.ts': uses('../db/read'),
};
const TIDY = { 'web/a.ts': uses('../db/read'), 'db/read.ts': uses() };

/** A git repository holding the files, and `cycles` run on it with a cache of its own. */
function setup(t, files) {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cycles-')));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repo = path.join(tmp, 'repo');
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), text);
  }
  for (const argv of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'c']]) {
    assert.equal(spawnSync('git', argv, { cwd: repo }).status, 0);
  }
  const model = path.join(tmp, 'model.json');
  fs.writeFileSync(model, JSON.stringify({ name: 'glorp', groups: [
    { id: 'web', name: 'Web app', paths: ['web/**'] }, { id: 'db', name: 'Data', paths: ['db/**'] }, { id: 'log', name: 'Logs', paths: ['log/**'], quiet: true },
  ] }));
  const cycles = (...argv) => {
    const r = spawnSync(process.execPath, [CLI, 'cycles', ...argv, '--repo', repo], { encoding: 'utf8', env: { ...process.env, CODE_MAP_CACHE_DIR: path.join(tmp, 'cache') } });
    return { ...r, body: r.stdout.trimEnd().split('\n').slice(1) };
  };
  return { cycles, model };
}

test('cycles lists files that import each other and what to cut, and is not a failed check', (t) => {
  const { cycles } = setup(t, TANGLED);
  const r = cycles();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^# code-map@\S+ cycles /);
  assert.deepEqual(r.body, [
    '1 cycle among 6 files (2 files in them)', 'paths under web/', '',
    '1. 2 files: cut 1 and it is gone', '   b.ts -> a.ts', '     back: a.ts -> b.ts',
  ]);
  assert.match(r.stderr, /only for types/);
});

test('cycles says there are none, and says nothing about types then', (t) => {
  const { cycles } = setup(t, TIDY);
  const r = cycles();
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.body, ['no cycles among 2 files']);
  assert.equal(r.stderr, '');
  assert.deepEqual(JSON.parse(cycles('--format', 'json').stdout).cycles, []);
  assert.match(cycles('--format', 'mermaid').stdout, /no cycles among 2 files/);
});

test('--groups finds boxes that depend on each other through different files, with the imports behind the cut', (t) => {
  const { cycles, model } = setup(t, { ...TANGLED, 'loose.ts': uses() });
  const r = cycles('--groups', '--model', model);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.body, [
    '1 cycle among 2 boxes (2 boxes in them)', '',
    '1. 2 boxes: cut 1 and it is gone', '   Data -> Web app  (1 import)', '     db/write.ts -> web/c.ts', '     back: Web app -> Data',
  ]);
  assert.match(r.stderr, /quiet[^\n]*Logs/);
  assert.match(r.stderr, /1 file\(s\) unplaced/);
  const opened = cycles('--groups', '--model', model, '--open', 'web');
  assert.match(opened.stdout, /web\/b\.ts -> web\/a\.ts {2}\(1 import\)/, 'an open group shows the files inside');
});

test('--groups without a model asks for one instead of answering about files', (t) => {
  const r = setup(t, TANGLED).cycles('--groups');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /no model at/);
});

test('filters come first: a cycle through a dropped file is gone, and no files left is an error', (t) => {
  const { cycles } = setup(t, TANGLED);
  assert.deepEqual(cycles('--exclude', 'web/b').body, ['no cycles among 5 files']);
  const none = cycles('--prefix', 'nowhere/');
  assert.equal(none.status, 2);
  assert.match(none.stderr, /leave no files/);
  assert.match(cycles('--focus', 'web/a').stderr, /--focus/);
});

test('--collapse finds cycles between folders without a model', (t) => {
  const { cycles } = setup(t, TANGLED);
  assert.deepEqual(cycles('--collapse', '1').body, [
    '1 cycle among 3 folders (2 folders in them)', '', '1. 2 folders: cut 1 and it is gone', '   db/ -> web/  (1 import)', '     back: web/ -> db/',
  ]);
  assert.doesNotMatch(cycles('--collapse', '1').stderr, /left as they are/);
  assert.match(cycles('--collapse', '2').stderr, /6 of the 6 are files --collapse left as they are/);
});

test('options that say nothing together are refused', (t) => {
  const { cycles, model } = setup(t, TIDY);
  for (const argv of [['--open', 'web'], ['--model', model], ['--groups', '--model', model, '--collapse', '1'], ['--top', '0']]) {
    const r = cycles(...argv);
    assert.equal(r.status, 2, argv.join(' '));
    assert.notEqual(r.stderr, '');
  }
});

test('the word about types is only for cycles with script files in them', (t) => {
  const { cycles } = setup(t, { ...TIDY, 'pkg/a.py': 'from pkg.b import g\n', 'pkg/b.py': 'from pkg.a import f\n' });
  const r = cycles();
  assert.equal(r.body[0], '1 cycle among 4 files (2 files in them)');
  assert.equal(r.stderr, '');
});

test('--top bounds the cycles listed and the counts still cover them all', (t) => {
  const pairs = Object.fromEntries([1, 2, 3].flatMap((i) => [[`p${i}/a.ts`, uses('./b')], [`p${i}/b.ts`, uses('./a')]]));
  const { cycles } = setup(t, pairs);
  const r = cycles('--top', '2');
  assert.equal(r.body[0], '3 cycles among 6 files (6 files in them)');
  assert.equal(r.body.at(-1), '1 more cycle: --top 3 lists them all');
  const json = JSON.parse(cycles('--top', '2', '--format', 'json').stdout);
  assert.deepEqual([json.total, json.cycles.length], [3, 2]);
});

test('a barrel in a cycle is named, since folding it may end the cycle', (t) => {
  const { cycles } = setup(t, { 'lib/index.ts': "export { v } from './a';\nexport { w, x, y } from './b';\n", 'lib/a.ts': "import { w } from './index';\nexport const v = w;\n", 'lib/b.ts': 'export const w = 1;\nexport const x = 1;\nexport const y = 1;\n' });
  assert.match(cycles().stderr, /lib\/index\.ts[^\n]*--fold-barrels/);
  assert.deepEqual(cycles('--fold-barrels').body, ['no cycles among 2 files']);
});
