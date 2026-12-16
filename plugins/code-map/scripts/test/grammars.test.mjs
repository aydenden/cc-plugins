import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { openGrammars } from '../lib/grammars.mjs';

const installed = fileURLToPath(new URL('../../node_modules', import.meta.url));
const needsInstall = fs.existsSync(path.join(installed, 'web-tree-sitter'))
  ? {}
  : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

test('no install means no grammars, not an error', async () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'code-map-nm-'));
  try {
    assert.equal(await openGrammars(empty), null);
    assert.equal(await openGrammars(path.join(empty, 'missing')), null);
  } finally {
    fs.rmSync(empty, { recursive: true, force: true });
  }
});

test('the plugin install opens by default', needsInstall, async () => {
  assert.notEqual(await openGrammars(), null);
});

test('a grammar parses source into a syntax tree', needsInstall, async () => {
  const g = await openGrammars(installed);
  const tree = await g.parse('typescript', "import { a } from './a';\n");
  assert.equal(tree.rootNode.type, 'program');
  assert.equal(tree.rootNode.firstChild.type, 'import_statement');
});

test('a query runs against the grammar it was written for', needsInstall, async () => {
  const g = await openGrammars(installed);
  const tree = await g.parse('typescript', "import { a } from './a';\nimport b from 'b';\n");
  const q = await g.query('typescript', '(import_statement source: (string (string_fragment) @import))');
  assert.deepEqual(q.captures(tree.rootNode).map((c) => c.node.text), ['./a', 'b']);
});

test('grammars load only when first used', needsInstall, async () => {
  const g = await openGrammars(installed);
  assert.deepEqual(g.loaded(), []);
  await g.parse('python', 'import os\n');
  await g.parse('python', 'import sys\n');
  assert.deepEqual(g.loaded(), ['python']);
});

test('only grammars the package ships are offered', needsInstall, async () => {
  const g = await openGrammars(installed);
  assert.equal(g.has('c_sharp'), true);
  assert.equal(g.has('no_such_language'), false);
  await assert.rejects(g.parse('no_such_language', 'x'), /no_such_language/);
});
