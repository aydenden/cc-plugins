import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { extractInParallel, openPool } from '../lib/fact-pool.mjs';
import { extractFacts } from '../lib/facts.mjs';
import { openGrammars } from '../lib/grammars.mjs';

const installed = fileURLToPath(new URL('../../node_modules', import.meta.url));
const needsInstall = fs.existsSync(`${installed}/web-tree-sitter`) ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

const sources = [
  { path: 'web/src/App.tsx', text: "import { Button } from './Button';\nexport function App() { return <Button label=\"x\" />; }\n" },
  { path: 'web/src/Button.tsx', text: 'export const Button = (p: { label: string }) => <button>{p.label}</button>;\n' },
  { path: 'web/src/Card.vue', text: '<template><Button /></template>\n<script setup lang="ts">\nimport Button from \'./Button\';\n</script>\n' },
  { path: 'svc/main.go', text: 'package main\n\nimport "fmt"\n\nfunc main() { fmt.Println(1) }\n' },
  { path: 'svc/app.py', text: 'from .models import User\nclass App: pass\n' },
  { path: 'api/Ctl.cs', text: 'using Api.Models;\nnamespace Api { public class Ctl { } }\n' },
  { path: 'README.md', text: '# not code\n' },
  { path: 'lib/util.ts', text: "export * from './a';\nexport const util = 1;\n" },
];

test('facts read across worker threads equal those read in one thread, in the same order', needsInstall, async () => {
  const expected = await extractFacts(sources, { grammars: await openGrammars(installed) });
  const { facts, extractors, workers } = await extractInParallel(sources, { threads: 3, batch: 1 });
  assert.deepEqual({ facts, extractors }, expected);
  assert.equal(workers, 3);
});

test('facts read for the graph drop the names it never reads, except where C# narrows imports by type', needsInstall, async () => {
  const full = await extractFacts(sources, { grammars: await openGrammars(installed) });
  const slim = await extractFacts(sources, { grammars: await openGrammars(installed), forGraph: true });
  const byPath = (facts) => Object.fromEntries(facts.map((f) => [f.path, f]));
  const [a, b] = [byPath(full.facts), byPath(slim.facts)];
  assert.deepEqual(a['web/src/App.tsx'].refs.includes('Button'), true);
  for (const p of ['web/src/App.tsx', 'web/src/Card.vue', 'svc/main.go', 'svc/app.py', 'lib/util.ts']) {
    assert.equal('refs' in b[p], false, p);
    const { refs, ...rest } = a[p];
    assert.deepEqual(b[p], rest, p);
  }
  assert.deepEqual(b['api/Ctl.cs'], a['api/Ctl.cs']);
  assert.ok(b['api/Ctl.cs'].refs.length > 0 && b['api/Ctl.cs'].typeRefs);
});

test('facts read for the graph across worker threads equal those read in one thread', needsInstall, async () => {
  const expected = await extractFacts(sources, { grammars: await openGrammars(installed), forGraph: true });
  const { facts, extractors } = await extractInParallel(sources, { threads: 3, batch: 1, forGraph: true });
  assert.deepEqual({ facts, extractors }, expected);
});

test('a worker reads by the packs it is given, and each file by those that hold for it', needsInstall, async () => {
  const packs = [{ format: 1, name: 'glorp', packages: { '@wumpus/glorp': '*' }, points: [{ call: 'useGlorp', role: 'read', compare: 'whole', distinct: true, key: 0 }] }];
  const own = [{ path: 'a.ts', text: "useGlorp('x');" }, { path: 'b.ts', text: "useGlorp('x');", packs: [] }];
  const { facts, workers } = await extractInParallel(own, { threads: 2, batch: 1, packs });
  assert.equal(workers, 2);
  assert.deepEqual(facts.map((f) => f.points?.map((p) => p.rule)), [['glorp/0'], undefined]);
  // started before it is known which packs the repository takes
  const ahead = await openPool(2).extract(own, { batch: 1, packs });
  assert.deepEqual(ahead.facts, facts);
});

test('with nothing to parse no parser runtime is started', async () => {
  assert.deepEqual(await extractInParallel([], { nodeModules: 'nowhere' }), { facts: [], extractors: {}, parser: false, workers: 0, read: 0 });
});

/** The sources written to a folder, each given by its file instead of its text. */
function onDisk(t, list) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-pool-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return list.map((s, i) => {
    const file = path.join(dir, `${i}.src`);
    fs.writeFileSync(file, s.text);
    return { path: s.path, file };
  });
}

for (const threads of [1, 3]) {
  test(`sources given by file are read by the thread that extracts them (${threads} thread(s))`, needsInstall, async (t) => {
    const expected = await extractFacts(sources, { grammars: await openGrammars(installed) });
    const got = await extractInParallel(onDisk(t, sources), { threads, batch: 1 });
    assert.deepEqual({ facts: got.facts, extractors: got.extractors }, expected);
    assert.equal(got.read, sources.length);
  });
}

test('a file over the size limit is neither read nor extracted', needsInstall, async (t) => {
  const big = { path: 'src/big.ts', text: `export const x = '${'x'.repeat(200)}';\n` };
  const given = onDisk(t, [sources[1], big]);
  const { facts, read } = await extractInParallel(given, { threads: 1, maxBytes: sources[1].text.length });
  assert.deepEqual(facts.map((f) => f.path), ['web/src/Button.tsx']);
  assert.equal(read, 1);
});

test('a pool opened ahead extracts as a one-off run does, and closes unused', needsInstall, async () => {
  const expected = await extractInParallel(sources, { threads: 3, batch: 1 });
  const pool = openPool(3);
  assert.deepEqual(await pool.extract(sources, { batch: 1 }), expected);
  await openPool(2).close();
});
