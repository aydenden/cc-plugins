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

// a query only this test knows, so the choice of extractor is tested apart from the shipped queries
const queries = { typescript: '(import_statement source: (string (string_fragment) @import))' };

test('without grammars every language is read by regex', async () => {
  const { facts, extractors } = await extractFacts(sources, { queries });
  assert.deepEqual(facts, [
    { path: 'src/a.ts', lang: 'js', extractor: 'regex', imports: ['./b', 'c-lib'], modules: [] },
    { path: 'pkg/m.py', lang: 'py', extractor: 'regex', imports: ['os'], modules: [] },
  ]);
  assert.deepEqual(extractors, { js: 'regex', py: 'regex' });
});

test('grammars alone do not switch a grammar that has no query', async () => {
  const grammars = { has: () => true, parse: () => assert.fail('no query, so no parse') };
  const { extractors } = await extractFacts(sources, { grammars });
  assert.deepEqual(extractors, { js: 'regex', py: 'regex' });
});

test('a grammar with a query is read by tree-sitter', needsInstall, async () => {
  const grammars = await openGrammars(installed);
  const { facts, extractors } = await extractFacts(sources, { grammars, queries });
  assert.deepEqual(facts[0], { path: 'src/a.ts', lang: 'js', extractor: 'tree-sitter', imports: ['./b'], modules: [] });
  assert.deepEqual(extractors, { js: 'tree-sitter', py: 'regex' });
});

test('a language read partly by each extractor is recorded as mixed', needsInstall, async () => {
  const grammars = await openGrammars(installed);
  const { extractors } = await extractFacts([...sources, { path: 'src/c.vue', text: '' }], { grammars, queries });
  assert.equal(extractors.js, 'mixed');
});

test('a query whose grammar the install lacks falls back to regex', async () => {
  const grammars = { has: () => false, parse: () => assert.fail('grammar missing, so no parse') };
  const { extractors } = await extractFacts(sources, { grammars, queries });
  assert.equal(extractors.js, 'regex');
});
