// The packs commands and what a pack of this machine changes in the answers, over a repository that uses a made-up library.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../code-map.mjs', import.meta.url));
const needsInstall = fs.existsSync(fileURLToPath(new URL('../../node_modules/web-tree-sitter', import.meta.url)))
  ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

const PACK = {
  format: 1, name: 'glorp', packages: { '@wumpus/glorp': '>=4 <6' },
  points: [
    { call: 'useBurrow', role: 'read', compare: 'cells', key: 0 },
    { method: 'stash', on: ['useDen', 'Den'], role: 'write', compare: 'cells', key: 0 },
    { method: 'flood', on: ['useDen', 'Den'], role: 'write', compare: 'cells', key: 0, optional: true, prefix: true },
  ],
  ignores: { useDen: 'gives the den, reads nothing' }, gaps: ['a key made in a loop'],
};
const READ = ["import { useBurrow } from '@wumpus/glorp';", "useBurrow(['moss']);", "useBurrow(['fern']);"];
const EXAMPLES = [
  { name: 'the same key', files: { 'a.ts': READ, 'b.ts': ["import { useDen } from '@wumpus/glorp';", "useDen().stash(['moss']);"] }, links: ['b.ts:2 -> a.ts:2'] },
  { name: 'all of it', files: { 'a.ts': READ, 'b.ts': ["import { Den } from '@wumpus/glorp';", 'new Den().flood();'] }, links: ['b.ts:2 -> a.ts:2', 'b.ts:2 -> a.ts:3'] },
];

function setup(t, { version = '^5.0.0', files = {} } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-packs-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const write = (rel, content) => {
    fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
    fs.writeFileSync(path.join(tmp, rel), typeof content === 'string' ? content : JSON.stringify(content));
    return path.join(tmp, rel);
  };
  const tree = {
    'package.json': { dependencies: { '@wumpus/glorp': version, '@wumpus/gnarl': '1' } }, 'read.ts': `${READ.join('\n')}\n`,
    'write.ts': "import { useDen } from '@wumpus/glorp';\nconst den = useDen();\nden.stash(['moss']);\n", 'other.ts': "import { gnaw } from '@wumpus/gnarl';\ngnaw(1);\n", ...files,
  };
  for (const [rel, content] of Object.entries(tree)) write(`repo/${rel}`, content);
  const env = { ...process.env, CODE_MAP_CACHE_DIR: path.join(tmp, 'cache'), CODE_MAP_PACKS_DIR: path.join(tmp, 'packs') };
  const run = (...argv) => { const r = spawnSync(process.execPath, [CLI, ...argv, '--repo', path.join(tmp, 'repo')], { encoding: 'utf8', env }); return { ...r, out: r.stdout + r.stderr }; };
  const graph = () => { const r = run('extract'); assert.equal(r.status, 0, r.stderr); const said = JSON.parse(r.stdout); return { said, ...JSON.parse(fs.readFileSync(path.join(said.cache.dir, 'graph.json'), 'utf8')) }; };
  /** A pack and its examples as a writer leaves them. */
  const draft = (pack = PACK, examples = EXAMPLES) => { write('draft/pack.examples.json', examples); return write('draft/pack.json', pack); };
  return { tmp, write, run, graph, draft };
}

test('todo names the packages no pack is about, and of one the functions called that a pack does not name', needsInstall, (t) => {
  const { run, write } = setup(t, { files: { 'x.test.ts': "import path from 'path';\nimport { snuffle } from '@wumpus/snuffle';\n", 'y.ts': "import path from 'path';\n" } });
  const all = run('packs', 'todo');
  assert.equal(all.status, 0, all.stderr);
  assert.match(all.stdout, /@wumpus\/glorp {2}2 files/);
  assert.doesNotMatch(all.stdout, /snuffle| path /, 'what only tests use, and what node has');
  const one = run('packs', 'todo', '--package', '@wumpus/glorp');
  assert.match(one.stdout, /useBurrow {2}2x .*read\.ts:2 {2}useBurrow\(\['moss'\]\);/);
  assert.match(one.stdout, /useDen\(\)\.stash {2}1x .*write\.ts:3/);
  assert.match(one.stdout, /useDen {2}1x/);
  assert.doesNotMatch(one.stdout, /gnaw/);

  write('packs/glorp.json', PACK);
  const { ignores, ...rest } = PACK;
  assert.match(run('packs', 'todo', '--package', '@wumpus/glorp').stdout, /every function/);
  write('packs/glorp.json', rest);
  assert.match(run('packs', 'todo').stdout, /useDen {2}1x/);
});

test('todo says so when only tests call a package, and an ignored function may be named with its subpath', needsInstall, (t) => {
  const { run, write } = setup(t, { files: { 'testing/x.ts': "import { snuffle } from '@wumpus/snuffle';\nsnuffle(1);\n", 'deep.ts': "import { dens } from '@wumpus/glorp/deep';\ndens();\n" } });
  assert.match(run('packs', 'todo', '--package', '@wumpus/snuffle').stdout, /1 call of @wumpus\/snuffle is in tests and what stands in for the application there: .*testing\/x\.ts:2/);
  write('packs/glorp.json', { ...PACK, ignores: { ...PACK.ignores, '@wumpus/glorp/deep#dens': 'gives dens' } });
  assert.match(run('packs', 'todo', '--package', '@wumpus/glorp').stdout, /every function/);
});

test('check says what is wrong with a pack, one line for each thing, and exits 1', needsInstall, (t) => {
  const { run, draft } = setup(t, { files: { 'more.ts': "import { useDen } from '@wumpus/glorp';\nuseDen().empty();\n" } });
  const check = (...given) => { const r = run('packs', 'check', draft(...given)); assert.notEqual(r.status, 3, r.stderr); return r; };
  const right = { ...PACK, ignores: { ...PACK.ignores, 'useDen().empty': 'counts what is there' } };

  assert.equal(check(right).status, 0, check(right).out);
  for (const [pack, examples, want] of [
    [{ ...right, scope: 'x' }, EXAMPLES, /no field is called "scope"/],
    [PACK, EXAMPLES, /useDen\(\)\.empty {2}1x/],
    [right, EXAMPLES.slice(0, 1), /no example links through points\[2\]/],
    [{ ...right, points: [{ ...PACK.points[0] }, { ...PACK.points[1], prefix: true }, PACK.points[2]] }, [{ ...EXAMPLES[0], files: { ...EXAMPLES[0].files, 'a.ts': [READ[0], READ[1]] } }, EXAMPLES[1]], /no example shows something points\[1\] stash must not link to/],
    [right, [{ ...EXAMPLES[0], links: [] }, EXAMPLES[1]], /FAIL the same key\n +extra +b\.ts:2 -> a\.ts:2/],
    [right, [{ ...EXAMPLES[0], links: [...EXAMPLES[0].links, 'b.ts:2 -> a.ts:3'] }, EXAMPLES[1]], /missing b\.ts:2 -> a\.ts:3/],
    [{ ...right, packages: { '@wumpus/glorp': '4' } }, EXAMPLES, /@wumpus\/glorp is \^5\.0\.0 in package\.json, and the pack is for 4/],
    [{ ...right, packages: { '@wumpus/unheard': '*' } }, EXAMPLES, /does not use/],
    [{ ...right, points: [...PACK.points, { call: 'Blow#', role: 'write', compare: 'cells', key: 0 }] }, EXAMPLES, /points\[3\].*no name/],
  ]) {
    const r = check(pack, examples);
    assert.equal(r.status, 1, r.out);
    assert.match(r.stdout, want);
  }
  const { status, out } = run('packs', 'check', path.join('nowhere', 'pack.json'));
  assert.equal(status, 2, out);
});

test('try shows the links a pack would make with the code of both ends, and keeps nothing', needsInstall, (t) => {
  const { run, draft, graph, tmp } = setup(t, { files: { 'param.ts': "import { useDen, useBurrow } from '@wumpus/glorp';\nexport const f = (a, b) => {\n  useDen().stash(['fen', a]);\n  useBurrow(['fen', b]);\n};\n" } });
  const before = graph();
  const r = run('packs', 'try', draft());
  assert.equal(r.status, 0, r.out);
  assert.match(r.stdout, /2 links/);
  assert.match(r.stdout, /glorp\/fen\/:param\n +write param\.ts:3 {2}useDen\(\)\.stash\(\['fen', a\]\);\n +read {2}param\.ts:4 {2}useBurrow\(\['fen', b\]\);\n[^]*glorp\/moss\n/, 'a key of values alone comes first');
  const after = graph();
  assert.equal(after.said.reused || after.said.factCache.parsed === 0, true);
  assert.deepEqual(after.links, before.links);
  assert.ok(!fs.existsSync(path.join(tmp, 'packs')));
});

test('try compares by the places a link joins, whatever the pack calls the key', needsInstall, (t) => {
  const { run, draft } = setup(t, { files: { 'q.ts': "import { useQuery, useQueryClient } from '@tanstack/react-query';\nuseQuery({ queryKey: ['a'] });\nuseQueryClient().invalidateQueries({ queryKey: ['a'] });\nuseQueryClient().setQueryData(['a'], 1);\n" } });
  const r = run('packs', 'try', draft({ ...PACK, name: 'mine', packages: { '@tanstack/react-query': '*' }, points: [
    { call: 'useQuery', role: 'read', compare: 'cells', key: 'queryKey' }, { method: 'setQueryData', on: 'useQueryClient', role: 'write', compare: 'cells', key: 0 },
  ] }));
  assert.match(r.stdout, /^1 link \(0 new\)/);
  assert.match(r.stdout, /1 link made without this pack and not with it:\nquery\/a\n +write q\.ts:3/);
});

test('try warns of a write that reaches most of what is read', needsInstall, (t) => {
  const many = Array.from({ length: 6 }, (_, i) => `useBurrow(['k${i}']);`).join('\n');
  const { run, draft } = setup(t, { files: { 'many.ts': `import { useBurrow, Den } from '@wumpus/glorp';\n${many}\nnew Den().flood();\n` } });
  assert.match(run('packs', 'try', draft()).stdout, /WARNING a write reaches 8 of 8 reads: many\.ts:8 {2}new Den\(\)\.flood\(\);/);
});

test('add keeps a pack that passes on this machine, outside the repository, and the answers then say what it found', needsInstall, (t) => {
  const { run, draft, graph, tmp } = setup(t);
  assert.equal(run('packs', 'add', draft({ ...PACK, points: PACK.points.slice(0, 2) }, [])).status, 1);
  assert.ok(!fs.existsSync(path.join(tmp, 'packs')));
  const added = run('packs', 'add', draft());
  assert.equal(added.status, 0, added.out);
  assert.deepEqual(fs.readdirSync(path.join(tmp, 'packs')).sort(), ['glorp.examples.json', 'glorp.json']);

  const g = graph();
  assert.deepEqual(g.links.map((l) => [l.from, l.to, l.key, l.by]), [['write.ts', 'read.ts', 'glorp/moss', 'glorp']]);
  const focus = run('focus', '--file', 'read.ts');
  assert.match(focus.stdout, /state glorp\/moss \*/);
  assert.match(focus.stdout, /packs glorp@[\da-f]{8}/);
  assert.match(focus.stderr, /\* .*glorp.*\n.*a key made in a loop/);
  assert.match(run('path', '--from', 'write.ts', '--to', 'read.ts').stdout, /glorp\/moss \*/);
  assert.match(run('skeleton', '--from', 'write.ts').stdout, /glorp\/moss \*/);
  assert.doesNotMatch(run('focus', '--file', 'other.ts').out, /\* |loop/);

  const list = run('packs', 'list').stdout;
  assert.match(list, /glorp@[\da-f]{8} +local +used +1 link/);
  assert.match(list, /query@[\da-f]{8} +built in +not used/);
});

test('an edited pack reads again only the files it is about', needsInstall, (t) => {
  const { write, graph } = setup(t);
  write('packs/glorp.json', PACK);
  graph();
  write('packs/glorp.json', { ...PACK, points: PACK.points.slice(0, 1) });
  const g = graph();
  assert.deepEqual([g.said.factCache, g.links.length], [{ parsed: 2, reused: 1 }, 0]);
  assert.deepEqual(graph().said.factCache, { parsed: 0, reused: 3 });
});

test('a pack out of its versions, one that cannot be read and one in the repository are not used, and the first two are said', needsInstall, (t) => {
  const old = setup(t, { version: '^3.1.0', files: { '.claude/code-map/packs/glorp.json': PACK, 'packs/glorp.json': PACK } });
  assert.deepEqual(old.graph().links, []);
  old.write('packs/glorp.json', PACK);
  old.write('packs/bad.json', { ...PACK, name: 'bad', format: 2 });
  old.write('packs/torn.json', '{');
  const g = old.graph();
  assert.deepEqual(g.links, []);
  assert.deepEqual(g.said.packs.skipped, ['glorp: @wumpus/glorp is ^3.1.0 in package.json, and the pack is for >=4 <6']);
  assert.match(g.said.packs.broken.join('\n'), /bad\.json: .*"format" must be 1[^]*torn\.json: /);
  const focus = old.run('focus', '--file', 'read.ts');
  assert.match(focus.stderr, /glorp: @wumpus\/glorp is \^3\.1\.0/);
  assert.match(old.run('packs', 'list').stdout, /glorp@[\da-f]{8} +local +not used here: @wumpus\/glorp is/);
});

test('a local pack takes the place of one code-map comes with, and extract says so', needsInstall, (t) => {
  const { write, graph } = setup(t, { files: { 'q.ts': "import { useQuery, useQueryClient } from '@tanstack/react-query';\nuseQuery({ queryKey: ['a'] });\nuseQueryClient().invalidateQueries({ queryKey: ['a'] });\n" } });
  assert.equal(graph().links.length, 1);
  write('packs/mine.json', { ...PACK, name: 'mine', packages: { '@tanstack/react-query': '*' }, points: [{ call: 'useQuery', role: 'read', compare: 'cells', key: 'queryKey' }] });
  const g = graph();
  assert.deepEqual(g.links, []);
  assert.deepEqual(g.said.packs.replaced, ['query: mine takes its place for @tanstack/react-query']);
});
