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

const needsInstall = fs.existsSync(fileURLToPath(new URL('../../node_modules/web-tree-sitter', import.meta.url)))
  ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

test('extract reads .csproj files: project references become a fact and bound which C# types a file sees', needsInstall, (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repo = path.join(tmp, 'repo');
  const project = (ref) => `<Project Sdk="Microsoft.NET.Sdk">\n  <ItemGroup>${ref ? `\n    <ProjectReference Include="${ref}" />` : ''}\n  </ItemGroup>\n</Project>\n`;
  writeTree(repo, {
    'src/Web/Web.csproj': project('..\\Core\\Core.csproj'),
    'src/Web/Api.cs': 'namespace Acme.Web;\npublic class Api { Invoice Load() => new Invoice(); Fake F() => null; }\n',
    'src/Core/Core.csproj': project(),
    'src/Core/Invoice.cs': 'namespace Acme.Web;\npublic class Invoice { }\n',
    'tests/Web.Tests/Web.Tests.csproj': project('..\\..\\src\\Web\\Web.csproj'),
    'tests/Web.Tests/Fake.cs': 'namespace Acme.Web;\npublic class Fake { }\n',
  });
  const r = spawnSync(process.execPath, [CLI, 'extract', '--repo', repo], {
    encoding: 'utf8',
    env: { ...process.env, CODE_MAP_CACHE_DIR: path.join(tmp, 'cache') },
  });
  assert.equal(r.status, 0, r.stderr);
  const summary = JSON.parse(r.stdout);
  assert.deepEqual(summary.projects, {
    'src/Web/Web.csproj': ['src/Core/Core.csproj'],
    'src/Core/Core.csproj': [],
    'tests/Web.Tests/Web.Tests.csproj': ['src/Web/Web.csproj'],
  });
  const graph = JSON.parse(fs.readFileSync(path.join(summary.cache.dir, 'graph.json'), 'utf8'));
  assert.deepEqual(graph.projects, {
    'src/Web/Web.csproj': ['src/Core/Core.csproj'],
    'src/Core/Core.csproj': [],
    'tests/Web.Tests/Web.Tests.csproj': ['src/Web/Web.csproj'],
  });
  assert.deepEqual(graph.edges.map((e) => `${e.from} -> ${e.to}`), ['src/Web/Api.cs -> src/Core/Invoice.cs']);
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

test('extract does only the work a change calls for: none at an unchanged commit, no parser without a changed file', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const { repo } = committedRepo(tmp, { 'src/a.ts': "import { b } from './b';\n", 'src/b.ts': 'export const b = 1;\n' });
  const cache = path.join(tmp, 'cache');
  const first = extractIn(repo, cache);
  // git: root and HEAD in one process, status, and the file list only when the graph is rebuilt
  assert.deepEqual(first.out.work, { read: 2, parsed: 2, parser: true, workers: 0, git: 3 });

  const again = extractIn(repo, cache);
  assert.equal(again.out.reused, true);
  assert.deepEqual(again.out.work, { read: 0, parsed: 0, parser: false, workers: 0, git: 2 });

  fs.rmSync(path.join(first.out.cache.dir, 'graph.json'));
  const rebuilt = extractIn(repo, cache);
  assert.equal(rebuilt.out.reused, false);
  assert.deepEqual(rebuilt.out.work, { read: 0, parsed: 0, parser: false, workers: 0, git: 3 });

  fs.writeFileSync(path.join(repo, 'src/a.ts'), '');
  assert.deepEqual(extractIn(repo, cache).out.work, { read: 1, parsed: 1, parser: true, workers: 0, git: 3 });
});

test('extract given a folder inside the repo reads the whole repo and reuses that graph next time', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const { repo } = committedRepo(tmp, { 'src/a.ts': "import { b } from '../lib/b';\n", 'lib/b.ts': 'export const b = 1;\n' });
  writeTree(repo, { 'lib/new.ts': '' });
  const cache = path.join(tmp, 'cache');
  const inner = extractIn(path.join(repo, 'src'), cache);
  assert.deepEqual([...inner.graph.files].sort(), ['lib/b.ts', 'lib/new.ts', 'src/a.ts']);
  assert.deepEqual(inner.graph.edges.map((e) => `${e.from} -> ${e.to}`), ['src/a.ts -> lib/b.ts']);

  fs.rmSync(path.join(repo, 'lib/new.ts'));
  assert.equal(extractIn(path.join(repo, 'src'), cache).out.reused, false);
  assert.equal(extractIn(path.join(repo, 'src'), cache).out.reused, true);
});

test('extract in a repo with no commit yet stamps the graph with no HEAD', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repo = path.join(tmp, 'repo');
  writeTree(repo, { 'a.ts': "import './b';\n", 'b.ts': '' });
  git(repo, 'init', '-q');
  const { graph } = extractIn(repo, path.join(tmp, 'cache'));
  assert.deepEqual(graph.stamp, { head: 'no-head', dirty: true });
  assert.deepEqual(graph.edges.map((e) => `${e.from} -> ${e.to}`), ['a.ts -> b.ts']);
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

test('check --per-rule sets how many counterexamples each broken rule shows', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  // the rule breaks while paying and again once paid, two labels apart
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
});
`,
  });
  const cache = path.join(tmp, 'cache');
  const all = cm(['check', path.join(tmp, 'pay.model.mjs'), '--repo', tmp], cache);
  assert.equal(all.status, 1, all.stderr);
  assert.match(all.stderr, /also: paid in 3 step\(s\)/);
  const one = cm(['check', path.join(tmp, 'pay.model.mjs'), '--per-rule', '1', '--repo', tmp], cache);
  assert.equal(one.status, 1, one.stderr);
  assert.doesNotMatch(one.stderr, /also:/);
  assert.match(one.stderr, /2 breaking state\(s\) in all/);
});

test('check --replay walks a recorded trace instead of exploring, and exits 1 when it breaks a rule or leaves the model', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  writeTree(tmp, {
    'wallet.model.mjs': `export default ({ assign }) => ({
  machine: {
    initial: 'open',
    context: { spent: 0 },
    states: {
      open: { on: { PAY: { actions: assign({ spent: ({ context, event }) => context.spent + event.amount }) }, CLOSE: 'closed' } },
      closed: { type: 'final' },
    },
  },
  events: { PAY: [{ amount: 1 }] },
  invariants: { Budget: (s) => s.context.spent <= 5 },
});
`,
    'ok.json': JSON.stringify([{ type: 'PAY', amount: 2 }, { type: 'CLOSE' }]),
    'over.json': JSON.stringify([{ type: 'PAY', amount: 4 }, { type: 'PAY', amount: 4 }]),
    'off.json': JSON.stringify([{ type: 'CLOSE' }, { type: 'PAY', amount: 1 }]),
  });
  const cache = path.join(tmp, 'cache');
  const run = (trace) => cm(['check', path.join(tmp, 'wallet.model.mjs'), '--replay', path.join(tmp, trace), '--out', path.join(tmp, 'out'), '--repo', tmp], cache);

  const ok = run('ok.json');
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /Replayed 2 of 2 step\(s\)/);
  assert.match(ok.stdout, /- Budget: holds along the trace/);

  const over = run('over.json');
  assert.equal(over.status, 1, over.stderr);
  assert.match(over.stdout, /2\. PAY → open \{spent: 8\}/);
  assert.match(over.stdout, /- Budget: BREAKS at step 2/);
  assert.match(fs.readFileSync(path.join(tmp, 'out', 'replay.txt'), 'utf8'), /^# code-map@.* check .*--replay/);
  assert.match(fs.readFileSync(path.join(tmp, 'out', 'sequence.mmd'), 'utf8'), /^sequenceDiagram\n%% code-map@[^]*Note over L0: 2\. PAY/);

  const off = run('off.json');
  assert.equal(off.status, 1, off.stderr);
  assert.match(off.stdout, /Replayed 1 of 2 step\(s\) — step 2 left the model: PAY gives no next state here/);

  fs.writeFileSync(path.join(tmp, 'bad.json'), '{"type": "PAY"}');
  const bad = run('bad.json');
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--replay needs a JSON array/);
});

test('check --expect turns the model into a regression test: exit 0 when every verdict is as written, 1 when one differs', (t) => {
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
  invariants: { ChargedOnce: (s) => s.context.charges <= 1, NeverNegative: (s) => s.context.charges >= 0 },
});
`,
    'known.expect.json': JSON.stringify({ ChargedOnce: 'breaks', NeverNegative: 'holds' }),
    'fixed.expect.json': JSON.stringify({ ChargedOnce: 'holds', NeverNegative: 'holds' }),
    'typo.expect.json': JSON.stringify({ ChargedTwice: 'holds' }),
  });
  const cache = path.join(tmp, 'cache');
  const run = (expect) => cm(['check', path.join(tmp, 'pay.model.mjs'), '--expect', path.join(tmp, expect), '--repo', tmp], cache);

  const known = run('known.expect.json');
  assert.equal(known.status, 0, known.stderr);
  assert.match(known.stderr, /expect: 2 of 2 verdict\(s\) as written/);

  const fixed = run('fixed.expect.json');
  assert.equal(fixed.status, 1, fixed.stderr);
  assert.match(fixed.stderr, /expect: ChargedOnce should hold but breaks/);

  const typo = run('typo.expect.json');
  assert.equal(typo.status, 1, typo.stderr);
  assert.match(typo.stderr, /expect: ChargedTwice is not a rule of this model/);
});

test('the checkout model in states-model.md prints the report the text shows and passes the expect file it shows', (t) => {
  const doc = fs.readFileSync(new URL('../../skills/code-map/references/states-model.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const model = /```js\n([\s\S]*?)```/.exec(doc)[1];
  const shown = /```text\n([\s\S]*?)```/.exec(doc.slice(doc.indexOf('## 출력')))[1];
  const expect = /```json\n([\s\S]*?)```/.exec(doc.slice(doc.indexOf('--expect')))[1];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  writeTree(tmp, { 'checkout.model.mjs': model, 'checkout.expect.json': expect });
  const cache = path.join(tmp, 'cache');
  const r = cm(['check', path.join(tmp, 'checkout.model.mjs'), '--repo', tmp], cache);
  assert.equal(r.status, 1, r.stderr);
  assert.ok(r.stderr.includes(shown), `report:\n${r.stderr}\ndoc shows:\n${shown}`);
  const e = cm(['check', path.join(tmp, 'checkout.model.mjs'), '--expect', path.join(tmp, 'checkout.expect.json'), '--repo', tmp], cache);
  assert.equal(e.status, 0, e.stderr);
});

test('the request template in states-model.md runs and breaks its rule the way the text says', (t) => {
  const doc = fs.readFileSync(new URL('../../skills/code-map/references/states-model.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const section = doc.slice(doc.indexOf('## 요청·응답·취소 템플릿'));
  const code = /```js\n([\s\S]*?)```/.exec(section)[1];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  writeTree(tmp, { 'request.model.mjs': code });
  const r = cm(['check', path.join(tmp, 'request.model.mjs'), '--repo', tmp], path.join(tmp, 'cache'));
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /LateReplyDoesNotOverwrite: BREAKS in 6 step\(s\)\n {2}0\. start[^\n]*\n {2}1\. SEND[^\n]*\n {2}2\. CLIENT_TIMEOUT[^\n]*\n {2}3\. RECEIVE[^\n]*\n {2}4\. SEND[^\n]*\n {2}5\. SAVE_OK[^\n]*\n {2}6\. DELIVER/);
  assert.doesNotMatch(r.stderr, /NoDeadlock/);
  assert.doesNotMatch(r.stderr, /vacuously/);
});

test('the search model of machines in states-model.md breaks the way the text shows, as a report and as a sequence', (t) => {
  const doc = fs.readFileSync(new URL('../../skills/code-map/references/states-model.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const section = doc.slice(doc.indexOf('## 모듈 사이의 메시지'));
  const code = /```js\n([\s\S]*?)```/.exec(section)[1];
  const shown = /```text\n([\s\S]*?)```/.exec(section)[1];
  const drawn = /```mermaid\n([\s\S]*?)```/.exec(section)[1];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  writeTree(tmp, { 'search.model.mjs': code });
  const out = path.join(tmp, 'out');
  const r = cm(['check', path.join(tmp, 'search.model.mjs'), '--out', out, '--repo', tmp], path.join(tmp, 'cache'));
  assert.equal(r.status, 1, r.stderr);
  assert.ok(r.stderr.includes(shown), `report:\n${r.stderr}\ndoc shows:\n${shown}`);
  const seq = fs.readFileSync(path.join(out, 'sequence-ShowsLatest.mmd'), 'utf8').split('\n').filter((l) => !l.startsWith('%%')).join('\n');
  assert.equal(`${seq}\n`, drawn);

  // the fix the text names makes the rule hold
  writeTree(tmp, { 'fixed.model.mjs': code.replace("RESULT: { target: '.idle',", "RESULT: { guard: ({ context, event }) => event.id === context.req, target: '.idle',") });
  const fixed = cm(['check', path.join(tmp, 'fixed.model.mjs'), '--repo', tmp], path.join(tmp, 'cache'));
  assert.equal(fixed.status, 0, fixed.stderr);
  assert.match(fixed.stderr, /ShowsLatest: holds\n/);
});

test('the job model in states-model.md is trapped the way the text shows, and the way out the text names frees it', (t) => {
  const doc = fs.readFileSync(new URL('../../skills/code-map/references/states-model.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const section = doc.slice(doc.indexOf('## 목표로 갈 길이 남아 있는가'));
  const code = /```js\n([\s\S]*?)```/.exec(section)[1];
  const shown = /```text\n([\s\S]*?)```/.exec(section)[1];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  writeTree(tmp, {
    'job.model.mjs': code,
    'fixed.model.mjs': code.replace('retrying: { on: { ', "retrying: { on: { GIVE_UP: 'idle', "),
    'bare.model.mjs': code.replace('{ CanFinish: (s) => s.matches({ job: \'done\' }) }', "(s) => s.matches({ job: 'done' })"),
  });
  const run = (name) => cm(['check', path.join(tmp, name), '--out', path.join(tmp, 'out'), '--repo', tmp], path.join(tmp, 'cache'));
  const r = run('job.model.mjs');
  assert.equal(r.status, 1, r.stderr);
  assert.ok(r.stderr.includes(shown), `report:\n${r.stderr}\ndoc shows:\n${shown}`);
  assert.doesNotMatch(r.stderr, /NoDeadlock/);
  assert.ok(fs.existsSync(path.join(tmp, 'out', 'sequence-CanFinish.mmd')));

  const fixed = run('fixed.model.mjs');
  assert.equal(fixed.status, 0, fixed.stderr);
  assert.match(fixed.stderr, /CanFinish: holds\n/);

  // a goal that is not named is an input error, not a model with no rules
  const bare = run('bare.model.mjs');
  assert.equal(bare.status, 2, bare.stderr);
  assert.match(bare.stderr, /alwaysReachable must be an object/);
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

test('check explores machines that message each other, writes each broken rule as a sequence, and --region narrows the chart', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  writeTree(tmp, {
    'ping.model.mjs': `export default ({ sendTo }) => ({
  machines: {
    client: { outside: ['GO'], machine: { initial: 'idle', states: { idle: { on: { GO: { target: 'waiting', actions: sendTo('server', { type: 'PING' }) } } }, waiting: { on: { PONG: 'done' } }, done: { type: 'final' } } } },
    server: { machine: { initial: 'up', states: { up: { on: { PING: { target: 'served', actions: sendTo('client', { type: 'PONG' }) } } }, served: { type: 'final' } } } },
  },
  lossy: true,
});
`,
  });
  const cache = path.join(tmp, 'cache');
  const out = path.join(tmp, 'out');
  const r = cm(['check', path.join(tmp, 'ping.model.mjs'), '--out', out, '--repo', tmp], cache);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /NoDeadlock: BREAKS in 2 step\(s\)/);
  const seq = fs.readFileSync(path.join(out, 'sequence-NoDeadlock.mmd'), 'utf8');
  assert.match(seq, /^sequenceDiagram\n%% code-map@/);
  assert.match(seq, /L0-xL1: 2\. PING lost/);
  assert.match(r.stderr, /sequence-NoDeadlock\.mmd/);

  const narrowed = cm(['check', path.join(tmp, 'ping.model.mjs'), '--region', 'client', '--out', out, '--repo', tmp], cache);
  assert.equal(narrowed.status, 1, narrowed.stderr);
  assert.match(narrowed.stdout, /state "waiting"/);
  assert.doesNotMatch(narrowed.stdout, /served/);

  const typo = cm(['check', path.join(tmp, 'ping.model.mjs'), '--region', 'clinet', '--repo', tmp], cache);
  assert.equal(typo.status, 2, typo.stderr);
  assert.match(typo.stderr, /clinet.*client, server/);
});

const VERSION = JSON.parse(fs.readFileSync(new URL('../../.claude-plugin/plugin.json', import.meta.url), 'utf8')).version;

function cm(argv, cacheDir) {
  return spawnSync(process.execPath, [CLI, ...argv], { encoding: 'utf8', env: { ...process.env, CODE_MAP_CACHE_DIR: cacheDir } });
}

function committedRepo(tmp, files) {
  const repo = path.join(tmp, 'shop');
  writeTree(repo, files);
  git(repo, 'init', '-q');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');
  const head = spawnSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd: repo, encoding: 'utf8' }).stdout.trim();
  return { repo, head };
}

const ISO = '\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z';
const header = (command, head, dirty, graph = true) => new RegExp(
  `^code-map@${VERSION.replaceAll('.', '\\.')} ${command} \\| HEAD ${head}${dirty ? '\\(dirty\\)' : ''} \\| graph ${graph ? ISO : 'none'} \\| at ${ISO}$`,
);
const lineAfterDiagram = (stdout) => {
  const lines = stdout.split('\n');
  return lines[lines.findIndex((l) => /^(flowchart|stateDiagram-v2)\b/.test(l)) + 1];
};

test('every chart names the command, commit, graph time and run time right under its diagram line', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const { repo, head } = committedRepo(tmp, { 'a.ts': "import './b';\n", 'b.ts': '' });
  const cache = path.join(tmp, 'cache');

  const focus = cm(['focus', '--file', 'b.ts', '--repo', repo], cache);
  assert.equal(focus.status, 0, focus.stderr);
  assert.match(lineAfterDiagram(focus.stdout), withMarker('%%', header('focus --file b\\.ts --repo .+', head, false)));

  fs.writeFileSync(path.join(repo, 'b.ts'), 'export const b = 1;\n');
  const route = cm(['path', '--from', 'a.ts', '--to', 'b.ts', '--repo', repo], cache);
  assert.equal(route.status, 0, route.stderr);
  assert.match(lineAfterDiagram(route.stdout), withMarker('%%', header('path --from a\\.ts --to b\\.ts --repo .+', head, true)));

  writeTree(repo, { 'flow.model.mjs': "export default { machine: { initial: 'a', states: { a: { on: { GO: 'b' } }, b: { type: 'final' } } } };\n" });
  const check = cm(['check', path.join(repo, 'flow.model.mjs'), '--repo', repo], cache);
  assert.equal(check.status, 0, check.stderr);
  assert.match(lineAfterDiagram(check.stdout), withMarker('%%', header('check .+', head, true, false)));
});

test('a subfolder as --repo or as the working folder reads the whole repo and says to narrow with --prefix', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const { repo } = committedRepo(tmp, { 'wumpus/web/a.ts': "import '../../glorp/b';\n", 'glorp/b.ts': '' });
  const cache = path.join(tmp, 'cache');
  const note = /reads the whole repo .+ — narrow with --prefix wumpus\/web\//;

  const given = cm(['extract', '--repo', path.join(repo, 'wumpus', 'web')], cache);
  assert.equal(given.status, 0, given.stderr);
  assert.match(given.stderr, note);
  assert.equal(JSON.parse(given.stdout).sourceFiles, 2);

  const inside = spawnSync(process.execPath, [CLI, 'hubs', '--format', 'text'], {
    cwd: path.join(repo, 'wumpus', 'web'), encoding: 'utf8', env: { ...process.env, CODE_MAP_CACHE_DIR: cache },
  });
  assert.equal(inside.status, 0, inside.stderr);
  assert.match(inside.stderr, note);

  const atRoot = cm(['extract', '--repo', repo], cache);
  assert.equal(atRoot.status, 0, atRoot.stderr);
  assert.doesNotMatch(atRoot.stderr, /--prefix/);
});

function withMarker(marker, re) {
  return new RegExp(`^${marker} ${re.source.slice(1)}`);
}

test('--format text and json carry the same provenance as their first line, and --out writes what stdout shows', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const { repo, head } = committedRepo(tmp, { 'src/app/a.ts': "import '../lib/b';\n", 'src/lib/b.ts': '' });
  const cache = path.join(tmp, 'cache');

  const text = cm(['focus', '--file', 'src/lib/b.ts', '--format', 'text', '--repo', repo], cache);
  assert.equal(text.status, 0, text.stderr);
  const lines = text.stdout.split('\n');
  assert.match(lines[0], withMarker('#', header('focus .+', head, false)));
  assert.ok(lines.includes('paths under src/'), text.stdout);
  assert.ok(lines.includes('app/a.ts -> lib/b.ts'), text.stdout);

  const out = path.join(tmp, 'saved', 'path.json');
  const json = cm(['path', '--from', 'src/app/a.ts', '--to', 'src/lib/b.ts', '--format', 'json', '--out', out, '--repo', repo], cache);
  assert.equal(json.status, 0, json.stderr);
  const parsed = JSON.parse(json.stdout);
  assert.match(parsed.provenance.line, header('path .+', head, false));
  assert.deepEqual(parsed.edges.map((e) => [e.from, e.to]), [['src/app/a.ts', 'src/lib/b.ts']]);
  assert.equal(fs.readFileSync(out, 'utf8'), json.stdout);

  const hubs = cm(['hubs', '--format', 'text', '--repo', repo], cache);
  assert.equal(hubs.status, 0, hubs.stderr);
  assert.match(hubs.stdout, /^in +1 {2}lib\/b\.ts$/m);
  assert.match(hubs.stdout, /^out +1 {2}app\/a\.ts$/m);

  const bad = cm(['focus', '--file', 'src/lib/b.ts', '--format', 'svg', '--repo', repo], cache);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /mermaid \| text \| json/);
});

test('changes prints counts by status and folder, lists 50 files unless --all, and stamps its output', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const { repo, head } = committedRepo(tmp, { 'keep.ts': '' });
  writeTree(repo, Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`pkg/mod/f${String(i).padStart(2, '0')}.ts`, 'x\n'])));
  const cache = path.join(tmp, 'cache');

  const some = cm(['changes', '--working', '--repo', repo], cache);
  assert.equal(some.status, 0, some.stderr);
  const out = JSON.parse(some.stdout);
  assert.deepEqual(out.total, { files: 60, add: 60, del: 0, A: 60 });
  assert.deepEqual(out.folders, [{ folder: 'pkg/mod', files: 60, add: 60, del: 0, A: 60 }]);
  assert.equal(out.list.length, 50);
  assert.match(out.more, /10 more.*--all/);
  assert.match(out.provenance, header('changes .+', head, true));

  const all = JSON.parse(cm(['changes', '--working', '--all', '--repo', repo], cache).stdout);
  assert.equal(all.list.length, 60);
  assert.equal(all.more, undefined);
});

test('changes --working sees an unstaged move as a rename, whatever the name, and leaves the repo as it was', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const body = Array.from({ length: 8 }, (_, i) => `export const v${i} = ${i};\n`).join('');
  const { repo } = committedRepo(tmp, { 'src/a.ts': body, 'src/한글.ts': `${body}// k\n`, 'src/gone.ts': 'let g;\n' });
  fs.renameSync(path.join(repo, 'src/a.ts'), path.join(repo, 'src/b.ts'));
  fs.renameSync(path.join(repo, 'src/한글.ts'), path.join(repo, 'src/새 이름.ts'));
  fs.rmSync(path.join(repo, 'src/gone.ts'));
  writeTree(repo, { 'src/새로.ts': 'one\ntwo\n' });
  // a repository inside this one is listed as a folder, and git refuses to add it without a commit
  fs.mkdirSync(path.join(repo, 'inner'));
  git(path.join(repo, 'inner'), 'init', '-q');
  const state = () => [
    spawnSync('git', ['ls-files', '-s'], { cwd: repo, encoding: 'utf8' }).stdout,
    fs.readdirSync(path.join(repo, '.git/objects'), { recursive: true }).sort(),
  ];
  const before = state();

  const r = cm(['changes', '--working', '--repo', repo], path.join(tmp, 'cache'));
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual([...out.list].sort(), ['A src/새로.ts +2 −0', 'D src/gone.ts +0 −1', 'R src/b.ts +0 −0', 'R src/새 이름.ts +0 −0']);
  assert.deepEqual(state(), before);
});

test('check --out puts the chart and report where asked, the report opening with the provenance', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const { repo, head } = committedRepo(tmp, { 'flow.model.mjs': "export default { machine: { initial: 'a', states: { a: { on: { GO: 'b' } }, b: { type: 'final' } } } };\n" });
  const dir = path.join(tmp, 'evidence', 'flow');
  const r = cm(['check', path.join(repo, 'flow.model.mjs'), '--out', dir, '--repo', repo], path.join(tmp, 'cache'));
  assert.equal(r.status, 0, r.stderr);
  const report = fs.readFileSync(path.join(dir, 'report.txt'), 'utf8').split('\n');
  assert.match(report[0], withMarker('#', header('check .+', head, false, false)));
  assert.match(lineAfterDiagram(fs.readFileSync(path.join(dir, 'chart.mmd'), 'utf8')), withMarker('%%', header('check .+', head, false, false)));
});

test('help lists every command; a command with --help lists its own options; no command is a usage error that still shows help', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const cache = path.join(tmp, 'cache');
  const help = cm(['--help'], cache);
  assert.equal(help.status, 0, help.stderr);
  for (const c of ['detect', 'extract', 'map', 'changes', 'focus', 'path', 'hubs', 'check', 'cache']) assert.match(help.stdout, new RegExp(`^ {2}${c}\\b`, 'm'));
  assert.match(help.stdout, /--format/);

  const focus = cm(['focus', '--help'], cache);
  assert.equal(focus.status, 0, focus.stderr);
  assert.match(focus.stdout, /--file/);
  assert.match(focus.stdout, /--symbol/);
  assert.doesNotMatch(focus.stdout, /--max-states/);

  const none = cm([], cache);
  assert.equal(none.status, 2);
  assert.match(none.stderr, /^ {2}extract\b/m);
});

test('the commands the overview names for a shared option are the commands whose own help lists it', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const cache = path.join(tmp, 'cache');
  const overview = cm(['--help'], cache).stdout;
  const commands = [...overview.matchAll(/^ {2}([a-z]+) {2,}/gm)].map((m) => m[1]).filter((c) => !c.startsWith('-'));
  const taking = (flag) => commands.filter((c) => new RegExp(`^ {2}${flag} `, 'm').test(cm([c, '--help'], cache).stdout));
  const named = (section) => overview.match(new RegExp(`^${section} \\(([^)]*)\\):`, 'm'))?.[1];
  // orphans has a --format of its own: a list has no chart
  assert.equal(named('output options'), taking('--format mermaid\\|text\\|json').join(', '));
  assert.equal(named('graph filters'), taking('--prefix').join(', '));
  assert.equal(named('--collapse'), taking('--collapse').join(', '));
});

test('an option the command does not list in its help is a usage error, not a silent no-op', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const { repo } = committedRepo(tmp, { 'src/a.ts': "import './b';\n", 'src/b.ts': '' });
  const cache = path.join(tmp, 'cache');

  const typo = cm(['hubs', '--prefx', 'src/', '--repo', repo], cache);
  assert.equal(typo.status, 2);
  assert.match(typo.stderr, /--prefx/);
  assert.match(typo.stderr, /hubs --help/);
  assert.equal(typo.stdout, '');

  const otherCommand = cm(['check', 'x.model.mjs', '--format', 'text', '--repo', repo], cache);
  assert.equal(otherCommand.status, 2);
  assert.match(otherCommand.stderr, /--format/);

  // every command that reads the graph takes the values the graph is built with
  const env = cm(['hubs', '--env', 'WUMPUS_API=/api', '--prefix', 'src/', '--repo', repo], cache);
  assert.equal(env.status, 0, env.stderr);
  assert.match(cm(['hubs', '--help'], cache).stdout, /--env/);
});

test('a default the help states is the value the code falls back to, read from where it is defined', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const cache = path.join(tmp, 'cache');
  const { DEFAULT_MAX_STATES, DEFAULT_PER_RULE } = await import('../lib/check.mjs');
  const { DEFAULT_FOCUS_DEPTH, DEFAULT_TOP } = await import('../lib/focus.mjs');
  const { DEFAULT_MAX_EDGES } = await import('../lib/model.mjs');
  const { DEFAULT_NEIGHBOUR_DEPTH } = await import('../lib/query.mjs');
  const { DEFAULT_SKELETON_DEPTH } = await import('../lib/skeleton.mjs');
  const { CHANGES_LISTED } = await import('../lib/changes.mjs');
  const option = (cmd, flag) => cm([cmd, '--help'], cache).stdout.split('\n').find((l) => l.trimStart().startsWith(`${flag} `)) ?? '';
  const expected = [
    ['map', '--max-edges', DEFAULT_MAX_EDGES],
    ['map', '--focus-depth', DEFAULT_NEIGHBOUR_DEPTH],
    ['changes', '--all', CHANGES_LISTED],
    ['focus', '--depth', DEFAULT_FOCUS_DEPTH],
    ['skeleton', '--depth', DEFAULT_SKELETON_DEPTH],
    ['hubs', '--top', DEFAULT_TOP],
    ['check', '--per-rule', DEFAULT_PER_RULE],
    ['check', '--max-states', DEFAULT_MAX_STATES],
  ];
  for (const [cmd, flag, value] of expected) assert.match(option(cmd, flag), new RegExp(`\\b${value}\\b`), `${cmd} ${flag}`);
});

test('hubs, focus and path read the graph through the shared filters, and --collapse folds what they show', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const { repo } = committedRepo(tmp, {
    'src/app/main.ts': "import '../lib/util';\nimport '../lib/fmt';\n",
    'src/lib/util.ts': "import './fmt';\n",
    'src/lib/fmt.ts': '',
    'src/lib/util.spec.ts': "import './util';\n",
    'tools/gen.ts': "import '../src/lib/util';\n",
  });
  const cache = path.join(tmp, 'cache');
  const json = (argv) => {
    const r = cm([...argv, '--format', 'json', '--repo', repo], cache);
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const ins = (out) => Object.fromEntries(out.nodes.filter((n) => n.role === 'in').map((n) => [n.id, n.count]));

  assert.deepEqual(ins(json(['hubs'])), { 'src/lib/util.ts': 3, 'src/lib/fmt.ts': 2 });
  assert.deepEqual(ins(json(['hubs', '--prefix', 'src/', '--exclude', '\\.spec\\.'])), { 'src/lib/fmt.ts': 2, 'src/lib/util.ts': 1 });
  // src/app/ -> src/lib/ stands for two file edges, tools/gen.ts -> src/lib/ for one
  assert.deepEqual(ins(json(['hubs', '--collapse', '2'])), { 'src/lib/': 3 });

  const focus = json(['focus', '--file', 'src/lib/util.ts', '--exclude', '\\.spec\\.|^tools/']);
  assert.deepEqual(focus.nodes.map((n) => n.id).sort(), ['src/app/main.ts', 'src/lib/fmt.ts', 'src/lib/util.ts']);

  const route = cm(['path', '--from', 'src/app/main.ts', '--to', 'src/lib/fmt.ts', '--lang', 'py', '--repo', repo], cache);
  assert.equal(route.status, 2);
  assert.match(route.stderr, /src\/app\/main\.ts is not in the graph the filters leave/);

  const bad = cm(['hubs', '--exclude', '(', '--repo', repo], cache);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--exclude/);
});

test('map drops what the filters drop; focus takes --model for group names and folds its result with --collapse', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const { repo } = committedRepo(tmp, {
    'app/a.ts': "import '../core/x/b';\nimport '../core/y/c';\n",
    'core/x/b.ts': '',
    'core/y/c.ts': '',
    'tools/t.ts': "import '../core/x/b';\n",
  });
  const cache = path.join(tmp, 'cache');
  const model = path.join(tmp, 'model.json');
  fs.writeFileSync(model, JSON.stringify({
    name: 'Shop',
    groups: [{ id: 'app', name: 'App', paths: ['app/**'] }, { id: 'core', name: 'Core', paths: ['core/**'] }, { id: 'tools', name: 'Tools', paths: ['tools/**'] }],
  }));
  const run = (argv) => {
    const r = cm([...argv, '--format', 'json', '--repo', repo], cache);
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const boxes = (out) => out.edges.map((e) => `${e.from} -> ${e.to}`).sort();
  assert.deepEqual(boxes(run(['map', '--model', model])), ['app -> core', 'tools -> core']);
  assert.deepEqual(boxes(run(['map', '--model', model, '--exclude', '^tools/'])), ['app -> core']);

  const focus = run(['focus', '--file', 'core/x/b.ts', '--model', model, '--collapse', '1']);
  assert.deepEqual(focus.nodes.map((n) => [n.id, n.role, n.group]).sort(), [['app/', 'user', 'App'], ['core/x/b.ts', 'focus', 'Core'], ['tools/', 'user', 'Tools']]);

  const missing = cm(['focus', '--file', 'core/x/b.ts', '--model', path.join(tmp, 'none.json'), '--repo', repo], cache);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /no model at/);
});

test('a map over its arrow limit proposes one sheet per busiest box, as commands that draw fewer arrows', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const ids = ['a', 'b', 'c', 'd'];
  // every box imports every other box: 12 arrows
  const { repo } = committedRepo(tmp, Object.fromEntries(ids.map((x) => [`${x}/m.ts`, ids.filter((y) => y !== x).map((y) => `import '../${y}/m';\n`).join('')])));
  const model = path.join(tmp, 'model.json');
  fs.writeFileSync(model, JSON.stringify({ groups: ids.map((id) => ({ id, name: id.toUpperCase(), paths: [`${id}/**`] })) }));
  const cache = path.join(tmp, 'cache');
  const r = cm(['map', '--model', model, '--max-edges', '5', '--format', 'json', '--repo', repo], cache);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).edges.length, 12);
  assert.match(r.stderr, /12 arrows \(> 5\)/);
  const sheets = [...r.stderr.matchAll(/^ {2}code-map map (.+?) +# (.+)$/gm)];
  assert.equal(sheets.length, 3, r.stderr);
  // a proposed sheet is a command line a shell can run as written
  const argvOf = (line) => [...line.matchAll(/'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2]);
  const next = cm(['map', ...argvOf(sheets[0][1]), '--format', 'json', '--repo', repo], cache);
  assert.equal(next.status, 0, next.stderr);
  assert.ok(JSON.parse(next.stdout).edges.length < 12);
});

test('a re-export-only file is a barrel; --fold-barrels sends each importer to the files its names come from', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const { repo } = committedRepo(tmp, {
    'src/ui/index.ts': "export { Button } from './button';\nexport { Card } from './card';\nexport * from './icons';\nexport { Tab as Tabs } from './tab';\n",
    'src/ui/button.ts': 'export const Button = 1;\n',
    'src/ui/card.ts': 'export const Card = 1;\n',
    'src/ui/icons.ts': 'export const Icon = 1;\n',
    'src/ui/tab.ts': 'export const Tab = 1;\n',
    'src/app/page.ts': "import { Button, Icon, Tabs } from '../ui';\n",
    'src/app/side.ts': "import '../ui';\n",
  });
  const cache = path.join(tmp, 'cache');
  const json = (argv) => {
    const r = cm([...argv, '--format', 'json', '--repo', repo], cache);
    assert.equal(r.status, 0, r.stderr);
    return { out: JSON.parse(r.stdout), stderr: r.stderr };
  };
  const plain = json(['hubs']);
  assert.match(plain.stderr, /barrel.*src\/ui\/index\.ts.*--fold-barrels/);

  const from = (out, file) => out.edges.filter((e) => e.from === file).map((e) => e.to).sort();
  const page = json(['focus', '--file', 'src/app/page.ts', '--fold-barrels']).out;
  assert.deepEqual(from(page, 'src/app/page.ts'), ['src/ui/button.ts', 'src/ui/icons.ts', 'src/ui/tab.ts']);
  // an import that binds no name may use anything the barrel passes on
  const side = json(['focus', '--file', 'src/app/side.ts', '--fold-barrels']).out;
  assert.deepEqual(from(side, 'src/app/side.ts'), ['src/ui/button.ts', 'src/ui/card.ts', 'src/ui/icons.ts', 'src/ui/tab.ts']);
  assert.equal(json(['path', '--from', 'src/app/page.ts', '--to', 'src/ui/button.ts', '--fold-barrels']).out.edges.length, 1);
  assert.equal(json(['path', '--from', 'src/app/page.ts', '--to', 'src/ui/button.ts']).out.edges.length, 2);
  // a flow may end at a barrel only for want of folding it
  const skeleton = (...more) => cm(['skeleton', '--from', 'src/app/page.ts', '--repo', repo, ...more], cache).stderr;
  // folded already: nothing is left to suggest but more hops
  assert.match(skeleton(), /no integration link.*try a larger --depth$/m);
});

test('a graph extracted by another build of code-map is extracted again even at the same commit', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const { repo } = committedRepo(tmp, { 'a.ts': "import './b';\n", 'b.ts': '' });
  const cache = path.join(tmp, 'cache');
  const first = extractIn(repo, cache);
  assert.equal(extractIn(repo, cache).out.reused, true);
  const file = path.join(first.out.cache.dir, 'graph.json');
  fs.writeFileSync(file, JSON.stringify({ ...first.graph, salt: 'an-older-build' }));
  assert.equal(extractIn(repo, cache).out.reused, false);
});

test('extract --env fills the environment values integration keys name; the graph keeps them until other values are given', needsInstall, (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const { repo } = committedRepo(tmp, {
    'web/users.ts': 'export const load = () => fetch(`${import.meta.env.VITE_API}/users`);\n',
    'srv/app.ts': "const app = express();\napp.get('/api/users', list);\n",
  });
  const cache = path.join(tmp, 'cache');
  const run = (...env) => {
    const r = cm(['extract', '--repo', repo, ...env], cache);
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    return { out, graph: JSON.parse(fs.readFileSync(path.join(out.cache.dir, 'graph.json'), 'utf8')) };
  };
  const keys = (g) => g.links.map((l) => `${l.from} -> ${l.to} ${l.key}`);

  assert.deepEqual(run().graph.unresolved, [{ file: 'web/users.ts', line: 1, kind: 'http', why: 'env-missing' }]);
  const given = run('--env', 'VITE_API=/api');
  assert.equal(given.out.reused, false);
  assert.deepEqual(keys(given.graph), ['web/users.ts -> srv/app.ts GET /api/users']);
  assert.equal(given.out.links, 1);
  const kept = run();
  assert.equal(kept.out.reused, true);
  assert.deepEqual(keys(kept.graph), ['web/users.ts -> srv/app.ts GET /api/users']);
  const changed = run('--env', 'VITE_API=/v2');
  assert.equal(changed.out.reused, false);
  assert.deepEqual(keys(changed.graph), []);
});

test('path and focus cross integration links, drawn apart from imports; --kinds keeps only the kinds named', needsInstall, (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const { repo } = committedRepo(tmp, {
    'web/page.ts': "import { load } from './api';\nload();\n",
    'web/api.ts': "export const load = () => fetch('/api/users');\n",
    'srv/app.ts': "import { list } from './db';\nconst app = express();\napp.get('/api/users', list);\n",
    'srv/db.ts': 'export const list = () => [];\n',
  });
  const cache = path.join(tmp, 'cache');
  const run = (argv) => cm([...argv, '--repo', repo], cache);
  const json = (argv) => {
    const r = run([...argv, '--format', 'json']);
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };

  const route = json(['path', '--from', 'web/page.ts', '--to', 'srv/db.ts']);
  assert.deepEqual(route.edges.map((e) => `${e.from} -> ${e.to}${e.label ? ` ${e.label}` : ''}`), [
    'web/page.ts -> web/api.ts', 'web/api.ts -> srv/app.ts http GET /api/users', 'srv/app.ts -> srv/db.ts',
  ]);
  assert.deepEqual(route.edges[1], { from: 'web/api.ts', to: 'srv/app.ts', label: 'http GET /api/users', kind: 'http', key: 'GET /api/users', conf: 'fact', lines: [1, 3] });
  assert.match(run(['path', '--from', 'web/page.ts', '--to', 'srv/db.ts']).stdout, /f_web_api_ts ==>\|http GET \/api\/users\| f_srv_app_ts/);
  const cut = run(['path', '--from', 'web/page.ts', '--to', 'srv/db.ts', '--kinds', 'import']);
  assert.match(cut.stdout + cut.stderr, /no chain of edges joins/);

  const users = json(['focus', '--file', 'srv/app.ts']);
  assert.deepEqual(users.nodes.map((n) => `${n.role} ${n.id}`).sort(), ['dependency srv/db.ts', 'focus srv/app.ts', 'user web/api.ts', 'user web/page.ts']);
  assert.deepEqual(json(['focus', '--file', 'srv/app.ts', '--kinds', 'import']).nodes.map((n) => n.id).sort(), ['srv/app.ts', 'srv/db.ts']);

  const bad = run(['path', '--from', 'web/page.ts', '--to', 'srv/db.ts', '--kinds', 'grpc']);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--kinds.*"grpc".*import, http, rpc, event, table, state, di/);
});

test('focus reaches who a class is injected into, and says so when an injection could not be followed', needsInstall, (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const { repo } = committedRepo(tmp, {
    'p/Port.java': 'package p;\npublic interface Port {}\n',
    'p/Impl.java': 'package p;\n@Service class Impl implements Port {}\n',
    'p/Mapper.java': 'package p;\npublic interface Mapper {}\n',
    'p/Shop.java': 'package p;\n@Service class Shop {\n  Shop(Port port, Mapper mapper) {}\n}\n',
    'p/Job.java': 'package p;\n@Component class Job implements Runnable {}\n',
  });
  const cache = path.join(tmp, 'cache');
  const focus = (file, ...more) => {
    const r = cm(['focus', '--file', file, ...more, '--repo', repo], cache);
    assert.equal(r.status, 0, r.stderr);
    return r;
  };
  const impl = focus('p/Impl.java');
  assert.match(impl.stdout, /f_p_Shop_java ==>\|di Port\| f_p_Impl_java/);
  assert.doesNotMatch(impl.stderr, /not found|registered/);
  assert.match(focus('p/Shop.java').stderr, /injected here, implementation not found: Mapper \(line 3, no-binding\)/);
  assert.match(focus('p/Mapper.java').stderr, /Mapper is injected into 1 file\(s\), implementation not found \(no-binding\): p\/Shop\.java/);
  assert.match(focus('p/Job.java').stderr, /registered for injection, no file asking for it found: Job — not proof/);
  assert.doesNotMatch(focus('p/Shop.java', '--kinds', 'import').stderr, /implementation not found/, 'a kind not followed is not reported on');
  // structure follows the direction of the code, so an injected class adds no dependency
  assert.match(cm(['cycles', '--repo', repo], cache).stdout, /no cycles/);
});

test('skeleton writes a state model of the integration points a flow from a file crosses, and check explores it as written', needsInstall, (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const { repo } = committedRepo(tmp, {
    'web/page.ts': "import { load } from './api';\nload();\n",
    'web/api.ts': "export const load = () => fetch('/api/users');\n",
    'srv/app.ts': "const app = express();\napp.get('/api/users', list);\n",
  });
  const cache = path.join(tmp, 'cache');
  const model = path.join(tmp, 'flow.model.mjs');
  const made = cm(['skeleton', '--from', 'web/page.ts', '--out', model, '--repo', repo], cache);
  assert.equal(made.status, 0, made.stderr);
  assert.equal(fs.readFileSync(model, 'utf8'), `${made.stdout}`);
  assert.match(made.stdout, /^\/\/ code-map@\S+ skeleton --from web\/page\.ts/m);
  assert.match(made.stdout, /web: \{ \/\/ web\/\n[\s\S]*SEND_HTTP_GET_API_USERS: \{\}, \/\/ web\/api\.ts:1 http GET \/api\/users/);
  assert.match(made.stdout, /srv: \{ \/\/ srv\/\n[\s\S]*RECEIVE_HTTP_GET_API_USERS: \{\}, \/\/ srv\/app\.ts:2 http GET \/api\/users/);

  const checked = cm(['check', model, '--out', path.join(tmp, 'states'), '--repo', repo], cache);
  assert.equal(checked.status, 0, checked.stderr);
  assert.match(checked.stderr, /Explored 1 state\(s\)/);

  const missing = cm(['skeleton', '--repo', repo], cache);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /skeleton needs --from PATH/);
});

test('skeleton looks past files that only re-export unless told to keep them or started in one', needsInstall, (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const { repo } = committedRepo(tmp, {
    'web/page.ts': "import { load } from './lib';\nload();\n",
    'web/lib/index.ts': "export { load } from './users';\nexport { orders, first, last } from './orders';\n",
    'web/lib/users.ts': "export const load = () => fetch('/api/users');\n",
    'web/lib/orders.ts': "export const orders = () => fetch('/api/orders');\nexport const first = 1;\nexport const last = 9;\n",
    'srv/app.ts': "const app = express();\napp.get('/api/users', list);\napp.get('/api/orders', list);\n",
  });
  const cache = path.join(tmp, 'cache');
  const sends = (...argv) => {
    const { stdout, stderr, status } = cm(['skeleton', '--repo', repo, ...argv], cache);
    assert.equal(status, 0, stderr);
    return [...stdout.matchAll(/^ *(SEND_\w+): /gm)].map((m) => m[1]).sort();
  };
  assert.deepEqual(sends('--from', 'web/page.ts'), ['SEND_HTTP_GET_API_USERS']);
  assert.deepEqual(sends('--from', 'web/page.ts', '--fold-barrels'), ['SEND_HTTP_GET_API_USERS']);
  assert.deepEqual(sends('--from', 'web/page.ts', '--keep-barrels'), ['SEND_HTTP_GET_API_ORDERS', 'SEND_HTTP_GET_API_USERS']);
  assert.deepEqual(sends('--from', 'web/lib/index.ts'), ['SEND_HTTP_GET_API_ORDERS', 'SEND_HTTP_GET_API_USERS']);
});

test('orphans lists the state writes no read was found for, and says what it could not see', needsInstall, (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const client = "import { useQueryClient } from '@tanstack/react-query';\n";
  const { repo } = committedRepo(tmp, {
    'package.json': '{"name":"wumpus","dependencies":{"@tanstack/react-query":"5.0.0"}}',
    'web/list.ts': "import { useQuery } from '@tanstack/react-query';\nexport const useTodos = () => useQuery({ queryKey: ['todos', 'list'] });\nexport const useAny = (key) => useQuery({ queryKey: key });\n",
    'web/add.ts': `${client}export const useAdd = () => {\n  const qc = useQueryClient();\n  qc.invalidateQueries({ queryKey: ['todos'] });\n  qc.invalidateQueries({ queryKey: ['todo', 'list'] });\n};\n`,
    'web/drop.ts': `${client}export const useDrop = () => {\n  const qc = useQueryClient();\n  qc.removeQueries({ queryKey: ['todo', 'list'] });\n};\n`,
    // a value handed back is read where it is fetched
    'web/check.ts': `${client}export const useCheck = () => {\n  const qc = useQueryClient();\n  return () => qc.fetchQuery({ queryKey: ['check'] });\n};\n`,
    'web/recheck.ts': `${client}export const useRecheck = () => {\n  const qc = useQueryClient();\n  qc.invalidateQueries({ queryKey: ['check'] });\n};\n`,
  });
  const cache = path.join(tmp, 'cache');
  const run = (...argv) => cm(['orphans', '--repo', repo, ...argv], cache);
  const all = run();
  assert.equal(all.status, 0, all.stderr);
  assert.match(all.stdout, /^# code-map@\S+ orphans/);
  assert.deepEqual(all.stdout.trim().split('\n').slice(1), ['1 key written that no read was found for, in 2 places', '', 'query/todo/list', '  web/add.ts:5', '  web/drop.ts:4']);
  assert.match(all.stderr, /1 read\(s\) whose key could not be read, any of which may be of a key listed here: web\/list\.ts:3$/m);
  assert.doesNotMatch(all.stdout, /WARNING/);
  assert.match(all.stderr, /query does not see: the keys in the array useQueries is given/);
  assert.match(all.stderr, /not proof/);

  assert.match(run('--exclude', 'add').stdout, /in 1 place\n\nquery\/todo\/list\n {2}web\/drop\.ts:4\n$/);
  assert.match(run('--prefix', 'web/list').stdout, /no key written that no read was found for/);
  const { provenance, keys, unread } = JSON.parse(run('--format', 'json').stdout);
  assert.match(provenance, /orphans/);
  assert.deepEqual([keys, unread], [[{ key: 'query/todo/list', places: ['web/add.ts:5', 'web/drop.ts:4'] }], ['web/list.ts:3']]);
  assert.equal(run('--format', 'mermaid').status, 2);
});

test('🚨 orphans warns that its list says little where the reads go through a hook that is handed their key', needsInstall, (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const { repo } = committedRepo(tmp, {
    'package.json': '{"name":"wumpus","dependencies":{"@tanstack/react-query":"5.0.0"}}',
    'web/hook.ts': "import { useQuery } from '@tanstack/react-query';\nexport const useApi = ({ path }) => useQuery({ queryKey: [path] });\n",
    'web/todos.ts': "import { useQueryClient } from '@tanstack/react-query';\nimport { useApi } from './hook';\nexport const useTodos = () => useApi({ path: '/todos' });\nexport const useAdd = () => {\n  const qc = useQueryClient();\n  qc.invalidateQueries({ queryKey: ['/todos'] });\n};\n",
  });
  const { stdout } = cm(['orphans', '--repo', repo], path.join(tmp, 'cache'));
  assert.match(stdout, /^WARNING 1 of the 1 key written .*web\/hook\.ts:2$/m);
});

test('outside git, an unchanged file is recognised by its content', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repo = path.join(tmp, 'repo');
  writeTree(repo, { 'a.ts': "import './b';\n", 'b.ts': '' });
  const cache = path.join(tmp, 'cache');
  extractIn(repo, cache);
  const { out } = extractIn(repo, cache);
  assert.deepEqual(out.factCache, { parsed: 0, reused: 2 });
  // the two git questions asked at once both fail outside a repo, and no file list is asked for
  assert.deepEqual(out.work, { read: 2, parsed: 0, parser: false, workers: 0, git: 2 });
});
