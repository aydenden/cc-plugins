import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { extractFacts, readMatches } from '../lib/facts.mjs';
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
    { path: 'src/a.ts', lang: 'js', extractor: 'regex', imports: ['./b', 'c-lib'], modules: [], uses: [], tags: [] },
    { path: 'pkg/m.py', lang: 'py', extractor: 'regex', imports: ['os'], modules: [], uses: [], tags: [] },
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
  assert.deepEqual(facts[0], { path: 'src/a.ts', lang: 'js', extractor: 'tree-sitter', imports: ['./b'], modules: [], uses: [], tags: [] });
  assert.deepEqual(extractors, { js: 'tree-sitter', py: 'regex' });
});

test('a language read partly by each extractor is recorded as mixed', needsInstall, async () => {
  const grammars = await openGrammars(installed);
  const { extractors } = await extractFacts([...sources, { path: 'src/c.vue', text: '' }], { grammars, queries });
  assert.equal(extractors.js, 'mixed');
});

// --- capture rules, on hand-made matches ---

let nextId = 0;
const cap = (name, text, at) => ({ name, node: { id: nextId++, text, startIndex: at } });
const match = (...captures) => ({ captures });

test('several @import captures in one match are segments joined by the separator', () => {
  const m = match(cap('import', 'a', 7), cap('import', 'b', 9), cap('import', 'C', 11));
  assert.deepEqual(readMatches([m], '.').imports, ['a.b.C']);
  const withMembers = match(cap('import', 'a', 7), cap('import', 'b', 9), cap('import.member', 'C', 12), cap('import.member', 'D', 15));
  assert.deepEqual(readMatches([withMembers], '.').imports, ['a.b.C', 'a.b.D']);
});

test('one pair of surrounding quotes is taken off a captured specifier', () => {
  const r = readMatches([
    match(cap('import.path', "'x.dart'", 1)),
    match(cap('import', '"@oz/contracts/A.sol"', 2)),
    match(cap('import', 'plain', 4)),
  ], '/');
  assert.deepEqual(r.imports, ['path:x.dart', '@oz/contracts/A.sol', 'plain']);
});

test('@exclude drops a bare @import on the node but not one that carries members', () => {
  const a = cap('import', 'a', 7);
  const b = cap('import', 'b', 9);
  const bare = match(a, b);
  const withMembers = match(a, b, cap('import.member', '_', 11));
  const marker = match({ name: 'exclude', node: b.node });
  assert.deepEqual(readMatches([bare, withMembers, marker], '.').imports, ['a.b._']);
});

test('a pack that resolves by the delimiters keeps them', () => {
  const r = readMatches([match(cap('import', '"util.h"', 1)), match(cap('import', '<stdio.h>', 2))], '/', { keepQuotes: true });
  assert.deepEqual(r.imports, ['"util.h"', '<stdio.h>']);
});

test('a query whose grammar the install lacks falls back to regex', async () => {
  const grammars = { has: () => false, parse: () => assert.fail('grammar missing, so no parse') };
  const { extractors } = await extractFacts(sources, { grammars, queries });
  assert.equal(extractors.js, 'regex');
});
