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
