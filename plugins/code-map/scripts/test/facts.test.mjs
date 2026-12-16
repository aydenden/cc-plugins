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

test('without grammars every language is read by regex', async () => {
  const { facts, extractors } = await extractFacts(sources);
  assert.deepEqual(facts, [
    { path: 'src/a.ts', lang: 'js', extractor: 'regex', imports: ['./b', 'c-lib'], modules: [], uses: [], tags: [], defs: [], refs: [], binds: {} },
    { path: 'pkg/m.py', lang: 'py', extractor: 'regex', imports: ['os'], modules: [], uses: [], tags: [], defs: [], refs: [], binds: {} },
  ]);
  assert.deepEqual(extractors, { js: 'regex', py: 'regex' });
});

test('an installed grammar is read by tree-sitter with no query written for it', needsInstall, async () => {
  const grammars = await openGrammars(installed);
  const { facts, extractors } = await extractFacts(sources, { grammars });
  assert.equal(facts[0].extractor, 'tree-sitter');
  assert.deepEqual(facts[0].imports, ['./b', 'c-lib']);
  assert.deepEqual(facts[1].imports, ['os']);
  assert.deepEqual(extractors, { js: 'tree-sitter', py: 'tree-sitter' });
});

test('a language read partly by each extractor is recorded as mixed', needsInstall, async () => {
  const real = await openGrammars(installed);
  const grammars = { ...real, has: (name) => name !== 'vue' && real.has(name) };
  const { extractors } = await extractFacts([...sources, { path: 'src/c.vue', text: '' }], { grammars });
  assert.equal(extractors.js, 'mixed');
});

test('names that Object.prototype also has are read as plain names', needsInstall, async () => {
  const grammars = await openGrammars(installed);
  const { facts } = await extractFacts([
    { path: 'src/c.ts', text: "import x from './x';\n@Component({ constructor: 1, toString: 'a', selector: 'app-c' })\nexport class C {}\n" },
    { path: 'src/M.hs', text: 'module M where\nimport A.B\ndata T = Constructor Int\n' },
  ], { grammars });
  assert.deepEqual(facts[0].imports, ['./x']);
  assert.deepEqual(facts[0].tags, ['app-c']);
  assert.deepEqual(facts[1].imports, ['A.B']);
});

test('a grammar the install lacks falls back to regex', async () => {
  const grammars = { has: () => false, parse: () => assert.fail('grammar missing, so no parse') };
  const { extractors } = await extractFacts(sources, { grammars });
  assert.equal(extractors.js, 'regex');
});
