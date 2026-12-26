import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../code-map.mjs', import.meta.url));
const uses = (...paths) => paths.map((p, i) => `import { v as v${i} } from '${p}';\n`).join('') + 'export const v = 1;\n';
const FILES = {
  'src/cart.ts': uses('./price'), 'src/order.ts': uses('./price'), 'src/price.ts': uses(), 'src/page.ts': uses('./cart'),
  'src/cart.test.ts': uses('./cart'), 'src/lonely.ts': uses(),
  'src/calls.ts': "export const load = () => fetch('/api/wumpus');\n",
  'src/server.ts': "import express from 'express';\nconst app = express();\napp.get('/api/wumpus', (req, res) => res.json([]));\n",
};

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-related-')));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const repo = path.join(tmp, 'repo');
for (const [rel, text] of Object.entries(FILES)) {
  fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  fs.writeFileSync(path.join(repo, rel), text);
}
for (const argv of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'c']]) {
  assert.equal(spawnSync('git', argv, { cwd: repo }).status, 0);
}
const run = (...argv) => {
  const env = { ...process.env, CODE_MAP_CACHE_DIR: path.join(tmp, 'cache') };
  const r = spawnSync(process.execPath, [CLI, 'related', ...argv, '--repo', repo], { encoding: 'utf8', env });
  return { ...r, body: r.stdout.trimEnd().split('\n').slice(1) };
};

test('related lists the files joined to one, most related first, and the imports that join them', () => {
  const r = run('--file', 'src/cart.ts');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^# code-map@\S+ related /);
  assert.deepEqual(r.body, [
    'Files to look at next from src/cart.ts', 'paths under src/', '',
    'focus       cart.ts', 'dependency  price.ts', 'user        cart.test.ts', 'user        page.ts', 'nearby      order.ts', '',
    'cart.ts -> price.ts', 'cart.test.ts -> cart.ts', 'page.ts -> cart.ts', 'order.ts -> price.ts',
  ]);
  assert.doesNotMatch(r.stderr, /--top/);
});

test('--top cuts the list, and stderr says how many there are', () => {
  const r = run('--file', 'src/cart.ts', '--top', '1');
  assert.deepEqual(r.body.slice(3), ['focus       cart.ts', 'dependency  price.ts', '', 'cart.ts -> price.ts']);
  assert.match(r.stderr, /1 of 4 files reached by imports, most related first — --top N lists more/);
});

test('a file nothing imports or is imported by is said to be so', () => {
  const r = run('--file', 'src/lonely.ts');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.body, ['No file is joined to src/lonely.ts by imports', 'paths under src/', '', 'focus  lonely.ts']);
  assert.doesNotMatch(r.stderr, /integration link/);
});

test('a file joined by integration links alone is sent to focus', () => {
  const r = run('--file', 'src/calls.ts');
  assert.equal(r.body[0], 'No file is joined to src/calls.ts by imports');
  assert.match(r.stderr, /1 integration link\(s\) join it to other files — focus --file src\/calls\.ts shows them/);
});

test('filters cut the graph before it is walked', () => {
  const r = run('--file', 'src/cart.ts', '--exclude', 'price|test');
  assert.deepEqual(r.body.slice(3), ['focus  cart.ts', 'user   page.ts', '', 'page.ts -> cart.ts']);
});

test('json and mermaid carry the same list', () => {
  const json = JSON.parse(run('--file', 'src/cart.ts', '--top', '2', '--format', 'json').stdout);
  assert.deepEqual(json.nodes.map((n) => [n.id, n.role, n.hop]), [['src/cart.ts', 'focus', 0], ['src/price.ts', 'dependency', 1], ['src/cart.test.ts', 'user', 1]]);
  assert.equal(json.edges.length, 2);
  const chart = run('--file', 'src/cart.ts', '--format', 'mermaid').stdout;
  assert.match(chart, /^flowchart LR$/m);
  assert.match(chart, /f_src_order_ts --> f_src_price_ts/);
});

test('related refuses what it cannot answer', () => {
  for (const [argv, why] of [
    [[], /related needs --file PATH/],
    [['--file', 'src/none.ts'], /not a source file in the graph/],
    [['--file', 'src/cart.ts', '--exclude', 'cart'], /not in the graph the filters leave/],
    [['--file', 'src/cart.ts', '--top', '0'], /--top needs a positive integer/],
    [['--file', 'src/cart.ts', '--kinds', 'http'], /related takes no --kinds/],
    [['--file', 'src/cart.ts', '--collapse', '1'], /related takes no --collapse/],
  ]) {
    const r = run(...argv);
    assert.equal(r.status, 2, argv.join(' '));
    assert.match(r.stderr, why);
  }
});
