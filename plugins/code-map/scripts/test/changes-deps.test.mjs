import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../code-map.mjs', import.meta.url));

function git(repo, ...argv) {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', '-c', 'protocol.file.allow=always', ...argv], { cwd: repo, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

function write(root, files) {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
}

function commit(repo, message = 'c') {
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', message);
  return git(repo, 'rev-parse', 'HEAD');
}

/** A repository with one commit, and `changes` run on it with a cache of its own. */
function setup(t, files) {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-deps-')));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repo = path.join(tmp, 'repo');
  write(repo, files);
  git(repo, 'init', '-q', '-b', 'main');
  const first = commit(repo);
  const cacheRoot = path.join(tmp, 'cache');
  const changes = (argv, { dir = repo, env = {} } = {}) => {
    const r = spawnSync(process.execPath, [CLI, 'changes', ...argv, '--repo', dir], { encoding: 'utf8', env: { ...process.env, CODE_MAP_CACHE_DIR: cacheRoot, ...env } });
    const ok = r.status === 0;
    const saved = ok && fs.readdirSync(cacheRoot).map((d) => path.join(cacheRoot, d, 'changes.json')).filter((f) => fs.existsSync(f))
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
    return { ...r, out: ok ? JSON.parse(r.stdout) : null, saved: saved ? JSON.parse(fs.readFileSync(saved, 'utf8')) : null };
  };
  /** `map --changes` over one group per top folder. */
  const map = (argv = [], groups = ['web', 'pay', 'db']) => {
    const model = path.join(tmp, 'model.json');
    fs.writeFileSync(model, JSON.stringify({
      name: 'glorp', groups: groups.map((id) => ({ id, name: id.toUpperCase(), paths: [`${id}/**`] })), outside: [{ id: 'stripe', name: 'Stripe', packages: ['stripe'] }],
    }));
    return spawnSync(process.execPath, [CLI, 'map', '--changes', '--model', model, ...argv, '--repo', repo], { encoding: 'utf8', env: { ...process.env, CODE_MAP_CACHE_DIR: cacheRoot } });
  };
  return { tmp, repo, first, cacheRoot, changes, map };
}

const short = (sha) => sha.slice(0, 7);
const BODY = Array.from({ length: 12 }, (_, i) => `export const v${i} = ${i};\n`).join('');
const NONE = { born: 0, gone: 0, list: [] };

test('changes --range names the dependencies a branch adds and drops, from the merge base, without checking it out', (t) => {
  const { repo, first, changes } = setup(t, { 'web.ts': "import './pay';\nimport 'stripe';\n", 'pay.ts': '', 'db.ts': '' });
  git(repo, 'checkout', '-q', '-b', 'topic');
  write(repo, { 'web.ts': "import './db';\nimport 'toss';\n" });
  const topic = commit(repo);
  git(repo, 'checkout', '-q', 'main');
  // main moves on: from its tip this would look like something the branch dropped
  write(repo, { 'db.ts': "import './pay';\n" });
  const main = commit(repo);

  const three = changes(['--range', 'main...topic']);
  assert.equal(three.status, 0, three.stderr);
  assert.deepEqual(three.out.deps, {
    base: short(first), head: short(topic), born: 2, gone: 2,
    list: ['+ web.ts -> db.ts', '+ web.ts -> npm toss', '- web.ts -> pay.ts', '- web.ts -> npm stripe'],
  });
  const { deps } = three.saved;
  assert.equal(deps.base.commit, first);
  assert.equal(deps.head.commit, topic);
  assert.deepEqual(deps.born, [{ from: 'web.ts', to: 'db.ts' }, { from: 'web.ts', to: 'toss', external: true }]);
  assert.deepEqual(deps.base.graph, { files: ['db.ts', 'pay.ts', 'web.ts'], edges: [{ from: 'web.ts', to: 'pay.ts', kind: 'import' }], externals: { stripe: ['web.ts'] }, barrels: {} });

  const two = changes(['--range', 'main..topic']).out.deps;
  assert.equal(two.base, short(main));
  assert.deepEqual(two.list.filter((l) => l.startsWith('-')), ['- db.ts -> pay.ts', '- web.ts -> pay.ts', '- web.ts -> npm stripe']);
});

test('🚨 moving files changes no dependency, committed or not even staged', (t) => {
  const { repo, changes } = setup(t, { 'main.ts': "import './src/a';\n// one\n// two\n// three\n", 'src/a.ts': `import './b';\nimport 'stripe';\n${BODY}`, 'src/b.ts': `${BODY}// b\n` });
  fs.renameSync(path.join(repo, 'src'), path.join(repo, 'app'));
  write(repo, { 'main.ts': "import './app/a';\n// one\n// two\n// three\n" });

  const working = changes(['--working']);
  assert.equal(working.status, 0, working.stderr);
  assert.equal(working.out.total.R, 2);
  assert.deepEqual(working.out.deps, { base: short(git(repo, 'rev-parse', 'HEAD')), head: 'working tree', ...NONE });
  assert.equal(working.saved.deps.head.commit, null);

  commit(repo);
  const { born, gone, list } = changes(['--range', 'HEAD~1..HEAD']).out.deps;
  assert.deepEqual({ born, gone, list }, NONE);
});

test('an edit in the working tree shows what it adds, and the list stops at 20 of each unless --all', (t) => {
  const names = Array.from({ length: 25 }, (_, i) => `m${String(i).padStart(2, '0')}`);
  const { repo, changes } = setup(t, { 'a.ts': '', ...Object.fromEntries(names.map((n) => [`${n}.ts`, ''])) });
  write(repo, { 'a.ts': names.map((n) => `import './${n}';\n`).join('') });
  const { deps } = changes(['--working']).out;
  assert.equal(deps.born, 25);
  assert.equal(deps.list.length, 20);
  assert.match(deps.more, /5 more.*--all/);
  const all = changes(['--working', '--all']).out.deps;
  assert.equal(all.list.length, 25);
  assert.equal(all.more, undefined);
});

test('🚨 an untouched working tree has no difference though it holds a symbolic link and a submodule', { skip: process.platform === 'win32' && 'links need a privilege on Windows' }, (t) => {
  const { repo, first, changes } = setup(t, { 'real.ts': "import './b';\nimport 'stripe';\n", 'b.ts': '', 'use.ts': "import './link';\nimport './sub';\n" });
  fs.symlinkSync('real.ts', path.join(repo, 'link.ts'));
  fs.mkdirSync(path.join(repo, 'sub'));
  git(repo, 'add', 'link.ts');
  git(repo, 'update-index', '--add', '--cacheinfo', `160000,${first},sub`);
  git(repo, 'commit', '-q', '-m', 'link');

  const r = changes(['--working']);
  assert.equal(r.status, 0, r.stderr);
  const { born, gone, list } = r.out.deps;
  assert.deepEqual({ born, gone, list }, NONE);
  // importing the link is a dependency; what the link leads to is read once, at the real file
  const froms = r.saved.deps.head.graph.edges.map((e) => `${e.from} -> ${e.to}`).sort();
  assert.deepEqual(froms, ['real.ts -> b.ts', 'use.ts -> link.ts']);
});

test('a range that names one commit has no two ends: the files are recorded, and the output says what to run', (t) => {
  const { repo, first, changes } = setup(t, { 'a.ts': '', 'b.ts': '' });
  write(repo, { 'a.ts': "import './b';\n" });
  const r = changes(['--range', first]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.saved.files.map((f) => f.path), ['a.ts']);
  assert.match(r.out.deps.unavailable, new RegExp(`--range ${first}\\.\\.\\.HEAD`));
  assert.equal(r.saved.deps.unavailable, r.out.deps.unavailable);
});

test('a range with no merge base in a shallow clone fails and says how to fetch the history', (t) => {
  const { tmp, repo, changes } = setup(t, { 'a.ts': '' });
  git(repo, 'checkout', '-q', '-b', 'topic');
  write(repo, { 'a.ts': 'let t;\n' });
  commit(repo);
  git(repo, 'checkout', '-q', 'main');
  write(repo, { 'a.ts': 'let m;\n' });
  commit(repo);
  const shallow = path.join(tmp, 'shallow');
  git(tmp, 'clone', '-q', '--depth', '1', '--no-single-branch', `file://${repo}`, shallow);
  const r = changes(['--range', 'origin/main...origin/topic'], { dir: shallow });
  assert.equal(r.status, 3);
  assert.match(r.stderr, /git fetch --unshallow/);
});

test('changes --pr compares the merge base with the PR head, and names the command when a commit or the history is missing', { skip: process.platform === 'win32' && 'the stand-in gh is a shell script' }, (t) => {
  const { tmp, repo, first, changes } = setup(t, { 'a.ts': '', 'b.ts': '' });
  git(repo, 'checkout', '-q', '-b', 'topic');
  write(repo, { 'a.ts': "import './b';\n" });
  const head = commit(repo);
  git(repo, 'checkout', '-q', 'main');
  write(repo, { 'b.ts': 'let m;\n' });
  const base = commit(repo);

  // answers the two calls `changes` makes: the file list, and the PR's two commits
  const bin = path.join(tmp, 'bin');
  write(bin, { gh: `#!/bin/sh\ncase "$*" in\n*pulls/7/files*) printf 'modified\\ta.ts\\t1\\t0\\t\\n' ;;\n*pulls/7*) printf '${base}\\t${head}\\n' ;;\n*) echo "unexpected: $*" >&2; exit 1 ;;\nesac\n` });
  fs.chmodSync(path.join(bin, 'gh'), 0o755);
  const env = { PATH: `${bin}${path.delimiter}${process.env.PATH}` };

  const whole = changes(['--pr', '7'], { env });
  assert.equal(whole.status, 0, whole.stderr);
  assert.deepEqual(whole.out.deps, { base: short(first), head: short(head), born: 1, gone: 0, list: ['+ a.ts -> b.ts'] });

  const mainOnly = path.join(tmp, 'main-only');
  git(tmp, 'clone', '-q', '--single-branch', '--branch', 'main', '--origin', 'upstream', `file://${repo}`, mainOnly);
  const missing = changes(['--pr', '7'], { dir: mainOnly, env });
  assert.equal(missing.status, 0, missing.stderr);
  assert.equal(missing.out.total.files, 1);
  assert.match(missing.out.deps.unavailable, new RegExp(`git fetch upstream ${base} ${head}`));

  const shallow = path.join(tmp, 'shallow');
  git(tmp, 'clone', '-q', '--depth', '1', '--no-single-branch', `file://${repo}`, shallow);
  const cut = changes(['--pr', '7'], { dir: shallow, env });
  assert.equal(cut.status, 0, cut.stderr);
  assert.match(cut.out.deps.unavailable, /git fetch --unshallow/);
});

test('comparing leaves the fact cache and the repository as they were', (t) => {
  const { repo, cacheRoot, changes } = setup(t, { 'a.ts': '', 'b.ts': '' });
  write(repo, { 'a.ts': "import './b';\n" });
  commit(repo);
  changes(['--working']);
  const state = () => [
    fs.readdirSync(cacheRoot).map((d) => path.join(cacheRoot, d, 'facts.json')).filter((f) => fs.existsSync(f)).map((f) => fs.readFileSync(f, 'utf8')),
    git(repo, 'ls-files', '-s'),
    fs.readdirSync(path.join(repo, '.git/objects'), { recursive: true }).sort(),
  ];
  const before = state();
  assert.equal(before[0].length, 1);
  assert.equal(changes(['--range', 'HEAD~1..HEAD']).out.deps.born, 1);
  assert.deepEqual(state(), before);
});

// --- map --changes ---

test('map --changes draws the arrows a range added and dropped, in each format, and lists the imports behind them', (t) => {
  const { repo, first, changes, map } = setup(t, { 'web/a.ts': "import '../pay/p';\n", 'pay/p.ts': '', 'db/d.ts': "import '../pay/p';\n" });
  write(repo, { 'web/a.ts': "import '../db/d';\nimport 'stripe';\n" });
  const head = commit(repo);
  changes(['--range', 'HEAD~1..HEAD']);

  const chart = map();
  assert.equal(chart.status, 0, chart.stderr);
  assert.match(chart.stdout, /g_web ==>\|new\| g_db/);
  assert.match(chart.stdout, /g_web ==>\|new\| x_stripe/);
  assert.match(chart.stdout, /g_web -\.->\|gone\| g_pay/);
  assert.match(chart.stdout, /g_db --> g_pay/);
  assert.match(chart.stderr, new RegExp(`^dependencies ${short(first)}\\.\\.${short(head)}: 2 new, 1 gone between boxes \\(2 new, 1 gone between files\\)$`, 'm'));
  assert.match(chart.stderr, /^ {2}\+ WEB -> DB: web\/a\.ts -> db\/d\.ts$/m);
  assert.match(chart.stderr, /^ {2}- WEB -> PAY: web\/a\.ts -> pay\/p\.ts$/m);

  assert.match(map(['--format', 'text']).stdout, /^WEB -> PAY {2}\(gone\)$/m);
  const { edges } = JSON.parse(map(['--format', 'json']).stdout);
  assert.deepEqual(edges.find((e) => e.to === 'stripe'), { from: 'web', to: 'stripe', change: 'born', imports: ['web/a.ts -> npm stripe'] });
  assert.deepEqual(edges.find((e) => e.from === 'db'), { from: 'db', to: 'pay' });
});

test('🚨 a commit that only moves files, even to another box, marks no arrow, committed or not', (t) => {
  const { repo, changes, map } = setup(t, { 'web/a.ts': `import 'stripe';\n${BODY}`, 'web/b.ts': `import './a';\n${BODY}// b\n`, 'pay/p.ts': '' });
  fs.mkdirSync(path.join(repo, 'db'));
  for (const f of ['a.ts', 'b.ts']) fs.renameSync(path.join(repo, 'web', f), path.join(repo, 'db', f));
  const quiet = () => {
    const r = map();
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /: 0 new, 0 gone between boxes \(0 new, 0 gone between files\)$/m);
    assert.doesNotMatch(r.stdout, /\|new\||\|gone\|/);
  };
  changes(['--working']);
  quiet();
  commit(repo);
  changes(['--range', 'HEAD~1..HEAD']);
  quiet();
});

test('--reaches picks what to draw and never makes a difference of its own', (t) => {
  // a.ts reaches the database only since this change, so its old import of pay enters the picture with it
  const { repo, changes, map } = setup(t, { 'web/a.ts': "import '../pay/p';\n", 'pay/p.ts': '', 'db/d.ts': '' });
  write(repo, { 'web/a.ts': "import '../pay/p';\nimport '../db/d';\n", 'pay/p.ts': "import '../db/d';\n" });
  changes(['--working']);
  const r = map(['--reaches', '^db/']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /g_web ==>\|new\| g_db/);
  assert.match(r.stdout, /g_web --> g_pay/);
  // the filter leaves out what does not reach the pattern, and its differences with it
  assert.match(map(['--reaches', '^web/']).stderr, /: 0 new, 0 gone between boxes/);
});

test('map says when it draws another commit than the changes end at', (t) => {
  const { repo, changes, map } = setup(t, { 'web/a.ts': '', 'db/d.ts': '' });
  git(repo, 'checkout', '-q', '-b', 'topic');
  write(repo, { 'web/a.ts': "import '../db/d';\n" });
  const topic = commit(repo);
  changes(['--range', 'main...topic']);
  assert.doesNotMatch(map().stderr, /drawn from/);
  git(repo, 'checkout', '-q', 'main');
  const r = map();
  assert.match(r.stderr, new RegExp(`drawn from .*${short(git(repo, 'rev-parse', 'main'))}.*${short(topic)}`));
  // the arrow the branch adds is shown though the tree drawn does not hold it
  assert.match(r.stdout, /g_web ==>\|new\| g_db/);
});

test('changes without a comparison still draw: one that could not be made says why, one from an older version says to run it again', (t) => {
  const { repo, first, cacheRoot, changes, map } = setup(t, { 'web/a.ts': '', 'db/d.ts': '' });
  write(repo, { 'web/a.ts': "import '../db/d';\n" });
  changes(['--range', first]);
  const cannot = map();
  assert.equal(cannot.status, 0, cannot.stderr);
  assert.match(cannot.stderr, /^dependencies not compared: --range .*HEAD$/m);
  assert.match(cannot.stdout, /g_web\["WEB \(1\)<br\/>\+1 −0"\]/);

  const file = path.join(cacheRoot, fs.readdirSync(cacheRoot).find((d) => fs.existsSync(path.join(cacheRoot, d, 'changes.json'))), 'changes.json');
  const { deps, ...old } = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(deps);
  fs.writeFileSync(file, JSON.stringify(old));
  const r = map();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /^dependencies not compared: .*run `changes` again/m);
});
