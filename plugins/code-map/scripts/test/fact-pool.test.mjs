import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { extractInParallel } from '../lib/fact-pool.mjs';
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

test('with nothing to parse no parser runtime is started', async () => {
  assert.deepEqual(await extractInParallel([], { nodeModules: 'nowhere' }), { facts: [], extractors: {}, parser: false, workers: 0 });
});
