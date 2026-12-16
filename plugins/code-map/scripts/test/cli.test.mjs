import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../code-map.mjs', import.meta.url));

function writeTree(root, files) {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
}

test('extract reads package.json and tsconfig from the repo so workspace packages and aliases become edges', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repo = path.join(tmp, 'repo');
  writeTree(repo, {
    'packages/ui/package.json': '{ "name": "@fx/ui", "main": "./dist/index.js" }',
    'packages/ui/src/index.ts': 'export const ui = 1;\n',
    'apps/web/tsconfig.json': '{\n  // app alias\n  "compilerOptions": { "paths": { "@/*": ["./src/*"], }, },\n}\n',
    'apps/web/src/util.ts': 'export const u = 1;\n',
    'apps/web/src/main.ts': "import { ui } from '@fx/ui';\nimport { u } from '@/util';\nimport logo from '/vite.svg';\n",
  });
  const r = spawnSync(process.execPath, [CLI, 'extract', '--repo', repo], {
    encoding: 'utf8',
    env: { ...process.env, CODE_MAP_CACHE_DIR: path.join(tmp, 'cache') },
  });
  assert.equal(r.status, 0, r.stderr);
  const graph = JSON.parse(fs.readFileSync(path.join(JSON.parse(r.stdout).cache.dir, 'graph.json'), 'utf8'));
  const edges = graph.edges.map((e) => `${e.from} -> ${e.to}`).sort();
  assert.deepEqual(edges, ['apps/web/src/main.ts -> apps/web/src/util.ts', 'apps/web/src/main.ts -> packages/ui/src/index.ts']);
  assert.deepEqual(graph.externals, {});
});

function git(repo, ...argv) {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...argv], { cwd: repo, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
}

function extractIn(repo, cacheDir) {
  const r = spawnSync(process.execPath, [CLI, 'extract', '--repo', repo], { encoding: 'utf8', env: { ...process.env, CODE_MAP_CACHE_DIR: cacheDir } });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  return { out, graph: JSON.parse(fs.readFileSync(path.join(out.cache.dir, 'graph.json'), 'utf8')) };
}

test('extract after editing one file parses only that file and builds the graph a full extract would', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repo = path.join(tmp, 'repo');
  writeTree(repo, {
    'src/a.ts': "import { b } from './b';\n",
    'src/b.ts': 'export const b = 1;\n',
    'src/c.ts': 'export const c = 1;\n',
  });
  git(repo, 'init', '-q');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');

  const cache = path.join(tmp, 'cache');
  assert.deepEqual(extractIn(repo, cache).out.factCache, { parsed: 3, reused: 0 });
  fs.writeFileSync(path.join(repo, 'src/a.ts'), "import { c } from './c';\n");
  const warm = extractIn(repo, cache);
  assert.deepEqual(warm.out.factCache, { parsed: 1, reused: 2 });

  const cold = extractIn(repo, path.join(tmp, 'cold-cache'));
  const edges = (g) => g.edges.map((e) => `${e.from} -> ${e.to}`).sort();
  assert.deepEqual(edges(warm.graph), ['src/a.ts -> src/c.ts']);
  assert.deepEqual(edges(warm.graph), edges(cold.graph));
});

test('a dirty tree lists edited, renamed and untracked files, drops deleted ones, and reuses only what is untouched', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repo = path.join(tmp, 'repo');
  writeTree(repo, { 'a.ts': '', 'b.ts': '', 'c.ts': '', 'z.ts': '' });
  git(repo, 'init', '-q');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');
  const cache = path.join(tmp, 'cache');
  extractIn(repo, cache);

  fs.writeFileSync(path.join(repo, 'a.ts'), "import './z';\n");
  fs.rmSync(path.join(repo, 'c.ts'));
  git(repo, 'mv', 'b.ts', 'bb.ts');
  writeTree(repo, { 'd.ts': '', 'e/f.ts': '', '한 글.ts': '' });
  const { out, graph } = extractIn(repo, cache);
  assert.deepEqual([...graph.files].sort(), ['a.ts', 'bb.ts', 'd.ts', 'e/f.ts', 'z.ts', '한 글.ts']);
  assert.deepEqual(out.factCache, { parsed: 5, reused: 1 });
});

test('extract ends cleanly after reading a grammar whose wasm breaks a forced exit on Windows', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repo = path.join(tmp, 'repo');
  writeTree(repo, { 'web/site.css': "@import './base.css';\n", 'web/base.css': 'a { color: red; }\n' });
  extractIn(repo, path.join(tmp, 'cache'));
});

test('check explores a statechart model, saves its chart and report, and exits 1 when a rule breaks', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  writeTree(tmp, {
    'pay.model.mjs': `export default ({ assign }) => ({
  machine: {
    initial: 'cart',
    context: { charges: 0 },
    states: {
      cart: { on: { PAY: { target: 'paying', actions: assign({ charges: ({ context }) => context.charges + 1 }) } } },
      paying: { on: { RETRY: { guard: ({ context }) => context.charges < 2, actions: assign({ charges: ({ context }) => context.charges + 1 }) }, OK: 'paid' } },
      paid: { type: 'final' },
    },
  },
  invariants: { ChargedOnce: (s) => s.context.charges <= 1 },
  view: { title: 'Checkout', state: (s) => (s.matches('paid') ? 'Paid' : s.matches('paying') ? 'Paying' : 'Cart') },
});
`,
  });
  const r = spawnSync(process.execPath, [CLI, 'check', path.join(tmp, 'pay.model.mjs'), '--repo', tmp], {
    encoding: 'utf8',
    env: { ...process.env, CODE_MAP_CACHE_DIR: path.join(tmp, 'cache') },
  });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /^stateDiagram-v2/m);
  assert.match(r.stdout, /Paying/);
  assert.match(r.stderr, /- ChargedOnce: BREAKS in 2 step\(s\)\n {2}0\. start[^\n]*\n {2}1\. PAY[^\n]*\n {2}2\. RETRY/);
  const saved = fs.readdirSync(path.join(tmp, 'cache'), { recursive: true }).map((p) => p.replaceAll('\\', '/'));
  assert.ok(saved.some((p) => p.endsWith('states/pay/report.txt')), saved.join(', '));
});

test('🚨 check rejects a model without a machine and names the shape it wants', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  writeTree(tmp, { 'old.model.mjs': 'export default { init: { n: 0 }, actions: { inc: (s) => ({ n: s.n + 1 }) } };\n' });
  const r = spawnSync(process.execPath, [CLI, 'check', path.join(tmp, 'old.model.mjs'), '--repo', tmp], {
    encoding: 'utf8',
    env: { ...process.env, CODE_MAP_CACHE_DIR: path.join(tmp, 'cache') },
  });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /machine/);
  assert.match(r.stderr, /states-model\.md/);
});

const VERSION = JSON.parse(fs.readFileSync(new URL('../../.claude-plugin/plugin.json', import.meta.url), 'utf8')).version;

function cm(argv, cacheDir) {
  return spawnSync(process.execPath, [CLI, ...argv], { encoding: 'utf8', env: { ...process.env, CODE_MAP_CACHE_DIR: cacheDir } });
}

test('every chart says which code-map drew it from which commit of which repo, right under its diagram line', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repo = path.join(tmp, 'shop');
  writeTree(repo, { 'a.ts': "import './b';\n", 'b.ts': '' });
  git(repo, 'init', '-q');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');
  const head = spawnSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd: repo, encoding: 'utf8' }).stdout.trim();
  const cache = path.join(tmp, 'cache');
  const stamp = (dirty) => new RegExp(`^%% code-map ${VERSION.replaceAll('.', '\\.')} · shop @ ${head}${dirty ? '\\+dirty' : ''} · \\d{4}-\\d{2}-\\d{2}$`);
  const lineAfterDiagram = (stdout) => {
    const lines = stdout.split('\n');
    return lines[lines.findIndex((l) => /^(flowchart|stateDiagram-v2)\b/.test(l)) + 1];
  };

  const focus = cm(['focus', '--file', 'b.ts', '--repo', repo], cache);
  assert.equal(focus.status, 0, focus.stderr);
  assert.match(lineAfterDiagram(focus.stdout), stamp(false));

  fs.writeFileSync(path.join(repo, 'b.ts'), 'export const b = 1;\n');
  const route = cm(['path', '--from', 'a.ts', '--to', 'b.ts', '--repo', repo], cache);
  assert.equal(route.status, 0, route.stderr);
  assert.match(lineAfterDiagram(route.stdout), stamp(true));

  writeTree(repo, { 'flow.model.mjs': "export default { machine: { initial: 'a', states: { a: { on: { GO: 'b' } }, b: { type: 'final' } } } };\n" });
  const check = cm(['check', path.join(repo, 'flow.model.mjs'), '--repo', repo], cache);
  assert.equal(check.status, 0, check.stderr);
  assert.match(lineAfterDiagram(check.stdout), stamp(true));
});

test('outside git, an unchanged file is recognised by its content', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repo = path.join(tmp, 'repo');
  writeTree(repo, { 'a.ts': "import './b';\n", 'b.ts': '' });
  const cache = path.join(tmp, 'cache');
  extractIn(repo, cache);
  assert.deepEqual(extractIn(repo, cache).out.factCache, { parsed: 0, reused: 2 });
});
