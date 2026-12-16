import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { extractFacts } from '../lib/facts.mjs';
import { openGrammars } from '../lib/grammars.mjs';

const installed = fileURLToPath(new URL('../../node_modules', import.meta.url));
const needsInstall = fs.existsSync(`${installed}/web-tree-sitter`) ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

const sources = [
  { path: 'src/a.ts', text: "import b from './b';\nconst c = require('c-lib');\n" },
  { path: 'pkg/m.py', text: 'import os\n' },
  { path: 'README.md', text: '# not code' },
];

// a pack only this test knows, so the tree-sitter path is exercised before real packs exist
const jsPack = { grammar: 'typescript', query: '(import_statement source: (string (string_fragment) @import))' };

test('without grammars every language is read by regex', async () => {
  const { facts, extractors } = await extractFacts(sources);
  assert.deepEqual(facts, [
    { path: 'src/a.ts', lang: 'js', extractor: 'regex', imports: ['./b', 'c-lib'] },
    { path: 'pkg/m.py', lang: 'py', extractor: 'regex', imports: ['os'] },
  ]);
  assert.deepEqual(extractors, { js: 'regex', py: 'regex' });
});

test('grammars alone do not switch a language that has no pack', async () => {
  const grammars = { has: () => true, parse: () => assert.fail('no pack, so no parse') };
  const { extractors } = await extractFacts(sources, { grammars });
  assert.deepEqual(extractors, { js: 'regex', py: 'regex' });
});

test('a language with a pack and its grammar is read by tree-sitter', needsInstall, async () => {
  const grammars = await openGrammars(installed);
  const { facts, extractors } = await extractFacts(sources, { grammars, packs: { js: jsPack } });
  assert.deepEqual(facts[0], { path: 'src/a.ts', lang: 'js', extractor: 'tree-sitter', imports: ['./b'] });
  assert.deepEqual(extractors, { js: 'tree-sitter', py: 'regex' });
});

test('a pack whose grammar the install lacks falls back to regex', async () => {
  const grammars = { has: () => false, parse: () => assert.fail('grammar missing, so no parse') };
  const { extractors } = await extractFacts(sources, { grammars, packs: { js: jsPack } });
  assert.equal(extractors.js, 'regex');
});
