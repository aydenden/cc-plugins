import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { extractFacts } from '../lib/facts.mjs';
import { openGrammars } from '../lib/grammars.mjs';
import { packOf } from '../lib/packs.mjs';
import { pointTypes } from '../lib/points.mjs';
import { idleInjectionPatterns, patternRoot, walkTree } from '../lib/syntax.mjs';

const installed = fileURLToPath(new URL('../../node_modules', import.meta.url));
const needsInstall = fs.existsSync(`${installed}/web-tree-sitter`) ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

const sources = [
  { path: 'src/a.ts', text: "import b from './b';\nconst c = require('c-lib');\n" },
  { path: 'pkg/m.py', text: 'import os\n' },
  { path: 'README.md', text: '# not code' },
];

test('injection patterns that can only yield unwanted languages are idle; a language read from the text is not', () => {
  // captureQuantifiers[pattern][capture]: 0 when the pattern lacks that capture
  const query = {
    captureNames: ['injection.content', 'injection.language', '_function', 'javascript', 'regex'],
    captureQuantifiers: [
      [3, 3, 0, 0, 0], // language read from a delimiter
      [3, 0, 0, 0, 0], // language set to "comment"
      [3, 0, 3, 0, 0], // set to "printf"
      [3, 0, 0, 0, 0], // set to "js", an alias of javascript
      [0, 0, 0, 3, 0], // old style: the capture is named after the language
      [0, 0, 0, 0, 3], // old style, unwanted
      [3, 0, 0, 0, 0], // no language at all: injection.self
    ],
    setProperties: [null, { 'injection.language': 'comment' }, { 'injection.language': 'printf' }, { 'injection.language': 'js' }, null, null, { 'injection.self': null }],
  };
  const wanted = (g) => g === 'javascript' || g === 'typescript';
  assert.deepEqual(idleInjectionPatterns(query, wanted), [1, 2, 5, 6]);
});

test('a query pattern names its root node type unless the root is a wildcard, a choice or a token', () => {
  assert.equal(patternRoot('(raw_string_literal\n  delimiter: (raw_string_delimiter) @injection.language)'), 'raw_string_literal');
  assert.equal(patternRoot('((comment) @injection.content\n  (#set! injection.language "comment"))'), 'comment');
  assert.equal(patternRoot('; a comment first\n(script_element (raw_text) @injection.content)'), 'script_element');
  assert.equal(patternRoot('(_ (string) @injection.content)'), null);
  assert.equal(patternRoot('[(a) (b)] @injection.content'), null);
  assert.equal(patternRoot('"import" @injection.content'), null);
  assert.equal(patternRoot('(MISSING identifier) @x'), null);
});

test('a walk for the graph skips plain names unless the language narrows imports by them', needsInstall, async () => {
  const grammars = await openGrammars(installed);
  const typesIn = async (grammar, text, pack, opts) => {
    const tree = await grammars.parse(grammar, text);
    const { types } = walkTree(tree.rootNode, pack, pointTypes(grammar), opts);
    tree.delete();
    return new Set(types);
  };
  const ts = 'const a = b(c);\nconst d = { e };\n';
  const forGraph = await typesIn('typescript', ts, packOf('js'), { forGraph: true });
  assert.ok(!forGraph.has('identifier'));
  // a name the point reader looks at stays in the walk
  assert.ok(forGraph.has('shorthand_property_identifier'));
  assert.ok(forGraph.has('call_expression'));
  assert.ok((await typesIn('typescript', ts, packOf('js'))).has('identifier'));
  const cs = 'class A { B b = new C(); }\n';
  assert.ok((await typesIn('c_sharp', cs, packOf('cs'), { forGraph: true })).has('identifier'));
});

test('without grammars every language is read by regex', async () => {
  const { facts, extractors } = await extractFacts(sources);
  assert.deepEqual(facts, [
    { path: 'src/a.ts', lang: 'js', extractor: 'regex', imports: ['./b', 'c-lib'], modules: [], uses: [], tags: [], defs: [], refs: [], binds: {}, exports: [] },
    { path: 'pkg/m.py', lang: 'py', extractor: 'regex', imports: ['os'], modules: [], uses: [], tags: [], defs: [], refs: [], binds: {}, exports: [] },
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
