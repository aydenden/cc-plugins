// Facts are used again only while the file and the code that reads its language are the same.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { extractFacts } from '../../plugins/code-map/scripts/lib/facts.mjs';
import { openGrammars } from '../../plugins/code-map/scripts/lib/grammars.mjs';
import { factCode, familiesOf, keptFacts, openFacts, withKeptFacts } from '../import-accuracy/kept-facts.mjs';

const PLUGIN = fileURLToPath(new URL('../../plugins/code-map/', import.meta.url));
const LIB = path.join(PLUGIN, 'scripts/lib');
const grammars = await openGrammars();

function scratch(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kept-facts-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A copy of code-map's lib with one file edited: a fresh folder each time, since node loads a module once. */
let copies = 0;
function edited(dir, file, edit) {
  const lib = path.join(dir, `v${copies++}`, 'scripts/lib');
  fs.cpSync(LIB, lib, { recursive: true });
  fs.cpSync(path.join(LIB, '../packs'), path.join(lib, '../packs'), { recursive: true });
  if (file) {
    const at = path.join(lib, file);
    const was = fs.readFileSync(at, 'utf8');
    const now = edit(was);
    assert.notEqual(now, was, `the edit of ${file} changes nothing`);
    fs.writeFileSync(at, now);
  }
  return pathToFileURL(`${lib}${path.sep}`);
}
const comment = (text) => `${text}\n// changed\n`;

const SOURCES = [
  { path: 'web/api.ts', text: "import { a } from './a';\nexport const load = () => fetch('/api/users');\n" },
  { path: 'web/page.html', text: '<app-user></app-user><script>fetch("/api/x")</script>\n' },
  { path: 'Api/UsersController.cs', text: '[Route("api/users")]\npublic class UsersController : ControllerBase {\n  [HttpGet] public int Get() => 1;\n}\n' },
  { path: 'app/main.py', text: 'from fastapi import FastAPI\napp = FastAPI()\n@app.get("/items")\ndef items(): pass\n' },
  { path: 'src/A.java', text: 'package a;\n@Service class A { @Autowired B b; }\n' },
];

/** Reads the sources with a lib's code, and says which files were parsed. */
async function readWith(dir, lib, sources = SOURCES, env = {}) {
  const parsed = [];
  const spy = (given, opts) => { parsed.push(...given.map((s) => s.path)); return extractFacts(given, opts); };
  const read = await keptFacts('glorp', sources, { grammars, extractFacts: spy }, { dir: path.join(dir, 'kept'), env, lib });
  return { parsed, read };
}

test('kept facts are those a fresh read gives, in the order of the sources', async (t) => {
  const dir = scratch(t);
  const lib = edited(dir);
  const fresh = await extractFacts(SOURCES, { grammars, forGraph: true });
  const first = await readWith(dir, lib);
  assert.deepEqual(first.parsed, SOURCES.map((s) => s.path));
  assert.deepEqual(first.read, fresh);
  const second = await readWith(dir, lib, SOURCES.toReversed());
  assert.deepEqual(second.parsed, []);
  assert.deepEqual(second.read.facts, fresh.facts.toReversed());
});

test('what a caller does to a fact is not kept with it', async (t) => {
  const dir = scratch(t);
  const lib = edited(dir);
  for (const f of (await readWith(dir, lib)).read.facts) f.imports.push('wumpus');
  assert.ok(!(await readWith(dir, lib)).read.facts.some((f) => f.imports.includes('wumpus')));
});

test('only the files whose text changed are read again, and the rest of a repo stays kept', async (t) => {
  const dir = scratch(t);
  const lib = edited(dir);
  await readWith(dir, lib);
  const [ts, ...others] = SOURCES;
  assert.deepEqual((await readWith(dir, lib, [{ ...ts, text: `${ts.text}//` }])).parsed, [ts.path]);
  assert.deepEqual((await readWith(dir, lib, [ts, ...others])).parsed, []);
});

test('an edit of graph code reads nothing again', async (t) => {
  const dir = scratch(t);
  await readWith(dir, edited(dir));
  for (const file of ['graph.mjs', 'link.mjs', 'routes.mjs', 'names.mjs', 'values.mjs', 'di.mjs', 'di-tokens.mjs', 'schemas.mjs', 'resolve.mjs']) {
    assert.deepEqual((await readWith(dir, edited(dir, file, comment))).parsed, [], file);
  }
});

test('an edit of one language\'s rules reads that language alone', async (t) => {
  const dir = scratch(t);
  const base = edited(dir);
  const js = ['web/api.ts', 'web/page.html'];
  const cs = ['Api/UsersController.cs'];
  for (const [file, edit, want] of [
    ['point-packs.mjs', (s) => s.replace("rule: 'aspnet-group', langs: CS", "rule: 'aspnet-grouped', langs: CS"), cs],
    ['di-packs.mjs', (s) => s.replace("activated: ['ApiController']", "activated: ['ApiController', 'Wumpus']"), cs],
    ['di-packs.mjs', (s) => s.replace('activatedName: /Controller$/', 'activatedName: /Controllers?$/'), cs],
    ['injections-csharp.mjs', comment, cs],
    ['point-packs.mjs', (s) => s.replace("rule: 'swr'", "rule: 'swr2'"), js],
    ['injections-nest.mjs', comment, js],
    ['exprs.mjs', comment, js],
    ['origins.mjs', comment, js],
    ['pack-rows.mjs', comment, js],
    ['../packs/swr.json', (s) => s.replace('"useSWR"', '"useSWR", "useWumpus"'), js],
    ['point-packs.mjs', (s) => s.replace("rule: 'fastapi-app'", "rule: 'fastapi-root'"), ['app/main.py']],
    ['di-packs.mjs', (s) => s.replace("factory: ['Bean']", "factory: ['Bean', 'Wumpus']"), ['src/A.java']],
  ]) {
    const own = fs.mkdtempSync(path.join(dir, 'case-'));
    await readWith(own, base);
    assert.deepEqual((await readWith(own, edited(dir, file, edit))).parsed, want, file);
  }
});

test('every module node loads to read a file is part of the code facts are kept under', async (t) => {
  const dir = scratch(t);
  const lister = path.join(dir, 'list.mjs');
  fs.writeFileSync(lister, `import { registerHooks } from 'node:module';
const seen = [];
registerHooks({ load(url, ctx, next) { seen.push(url); return next(url, ctx); } });
for (const m of ['facts', 'grammars']) await import(new URL(m + '.mjs', process.argv[2]).href);
console.log(JSON.stringify(seen));`);
  const lib = pathToFileURL(`${LIB}${path.sep}`).href;
  const loaded = JSON.parse(execFileSync(process.execPath, [lister, lib], { encoding: 'utf8' })).filter((u) => u.startsWith(lib)).map((u) => u.slice(lib.length));
  assert.ok(loaded.includes('syntax.mjs'), 'the hook sees the modules');
  const all = (code) => JSON.stringify(Object.fromEntries(['js', 'cs', 'java', 'kt', 'py'].map((f) => [f, code([f])])));
  const was = all(await factCode(edited(dir)));
  for (const file of loaded) assert.notEqual(all(await factCode(edited(dir, file, comment))), was, file);
});

test('a reader counted as one language\'s own is not called for another', async (t) => {
  const dir = scratch(t);
  const broken = (text) => text.replaceAll(/^export function (\w+)\([^]*?\) \{$/gm, (head) => `${head} throw new Error('called');`);
  for (const [file, own] of [['injections-csharp.mjs', 'cs'], ['injections-nest.mjs', 'js'], ['exprs.mjs', 'js'], ['origins.mjs', 'js']]) {
    const { extractFacts: read } = await import(new URL('facts.mjs', edited(dir, file, broken)).href);
    for (const s of SOURCES) {
      const uses = familiesOf(s.path, s.text).includes(own);
      if (uses) continue;
      assert.equal((await read([s], { grammars, forGraph: true })).facts.length, 1, `${s.path} with ${file} broken`);
    }
    await assert.rejects(read(SOURCES, { grammars, forGraph: true }), /called/);
  }
});

test('a file that may hold code of another language depends on that language too', () => {
  assert.deepEqual(familiesOf('a.cs', 'x'), ['cs']);
  assert.deepEqual(familiesOf('a.ts', 'x'), ['js']);
  assert.deepEqual(familiesOf('a.ts', 'csharp`class A {}`'), ['cs', 'js']);
  assert.deepEqual(familiesOf('a.vue', '<script lang="python">'), ['js', 'py']);
  assert.deepEqual(familiesOf('a.razor', ''), ['cs', 'java', 'js', 'kt', 'py']);
});

test('no grammar\'s own injections bring in a language familiesOf leaves out', () => {
  const languages = (g) => {
    const file = path.join(PLUGIN, 'node_modules/tree-sitter-wasm/out', g, 'injections.scm');
    return fs.existsSync(file) ? [...fs.readFileSync(file, 'utf8').matchAll(/injection\.language\s+"([^"]+)"/g)].map((m) => m[1]) : [];
  };
  const code = /^(javascript|js|jsx|typescript|ts|tsx|python|c_sharp|csharp|c#|css|php|ruby|lua|bash|angular|html)$/;
  for (const g of ['c_sharp', 'java', 'kotlin', 'python']) assert.deepEqual(languages(g).filter((l) => code.test(l)), [], g);
  for (const g of ['javascript', 'typescript', 'tsx', 'vue', 'svelte', 'astro', 'angular', 'css']) assert.deepEqual(languages(g).filter((l) => /^(python|c_sharp|csharp|c#)$/.test(l)), [], g);
});

test('KEPT_RESULTS=off reads everything and keeps nothing', async (t) => {
  const dir = scratch(t);
  const lib = edited(dir);
  const env = { KEPT_RESULTS: 'off' };
  for (let i = 0; i < 2; i++) assert.equal((await readWith(dir, lib, SOURCES, env)).parsed.length, SOURCES.length);
  assert.ok(!fs.existsSync(path.join(dir, 'kept')));
});

test('two readers of one repo keep what the other added', async (t) => {
  const dir = scratch(t);
  const opts = { dir: path.join(dir, 'kept'), env: {}, lib: edited(dir) };
  const [a, b] = [await openFacts('glorp', opts), await openFacts('glorp', opts)];
  a.add('a.ts', '1', { path: 'a.ts' });
  b.add('b.ts', '2', { path: 'b.ts' });
  a.save();
  b.save();
  const now = await openFacts('glorp', opts);
  assert.deepEqual([now.get('a.ts', '1'), now.get('b.ts', '2'), now.get('a.ts', '2')], [{ path: 'a.ts' }, { path: 'b.ts' }, undefined]);
});

test('`extract` on kept facts parses only what no one read, and gives the graph and facts of an empty cache', async (t) => {
  const dir = scratch(t);
  const root = path.join(dir, 'repo');
  for (const { path: f, text } of SOURCES) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), text);
  }
  fs.writeFileSync(path.join(root, 'big.js'), `import './web/api';\n${' '.repeat(1024 * 1024)}`);
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=glorp', '-c', 'user.email=glorp@example.com', ...args], { stdio: 'pipe' });
  git('init', '-q');
  // the text on disk then differs from the blob git names it by
  git('config', 'core.autocrlf', 'true');
  git('add', '.');
  git('commit', '-qm', 'one');
  for (const { path: f } of SOURCES) fs.rmSync(path.join(root, f));
  git('checkout', '-q', '.');
  const opts = { dir: path.join(dir, 'kept'), env: {} };
  const cli = path.join(PLUGIN, 'scripts/code-map.mjs');
  const extract = async (use) => {
    const cache = fs.mkdtempSync(path.join(dir, 'cache-'));
    const work = () => JSON.parse(execFileSync(process.execPath, [cli, 'extract', '--repo', root], { env: { ...process.env, CODE_MAP_CACHE_DIR: cache }, encoding: 'utf8' }));
    const said = await (use ? withKeptFacts('glorp', root, cache, async () => work(), opts) : work());
    const read = (f) => JSON.parse(fs.readFileSync(path.join(said.cache.dir, f), 'utf8'));
    const { builtAt, ...graph } = read('graph.json');
    return { parsed: said.factCache.parsed, graph, facts: read('facts.json'), bytes: fs.statSync(path.join(said.cache.dir, 'facts.json')).size };
  };
  const { parsed, ...fresh } = await extract(false);
  assert.equal(parsed, SOURCES.length);
  // another tool read all but one of them, as they are on disk
  const onDisk = SOURCES.map(({ path: f }) => ({ path: f, text: fs.readFileSync(path.join(root, f), 'utf8') }));
  assert.ok(onDisk[0].text.includes('\r\n'));
  await keptFacts('glorp', [...onDisk.slice(1), { path: 'big.js', text: fs.readFileSync(path.join(root, 'big.js'), 'utf8') }], { grammars, extractFacts }, opts);
  assert.deepEqual(await extract(true), { parsed: 1, ...fresh });
  assert.deepEqual(await extract(true), { parsed: 0, ...fresh });
});

test('of one repo and language, the facts of the two codes used last stay', async (t) => {
  const dir = scratch(t);
  const [ts, , cs] = SOURCES;
  const versions = [0, 1, 2].map((i) => edited(dir, 'syntax.mjs', (s) => `${s}\n// ${i}\n`));
  const at = (lib, sources) => readWith(dir, lib, sources).then((r) => r.parsed.length);
  assert.deepEqual([await at(versions[0], [ts, cs]), await at(versions[1], [ts]), await at(versions[2], [ts])], [2, 1, 1]);
  assert.deepEqual([await at(versions[2], [ts]), await at(versions[1], [ts]), await at(versions[0], [cs])], [0, 0, 0]);
  assert.equal(await at(versions[0], [ts]), 1);
});
