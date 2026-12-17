import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { extractFacts } from '../lib/facts.mjs';
import { openGrammars } from '../lib/grammars.mjs';

const installed = fileURLToPath(new URL('../../node_modules', import.meta.url));
const needsInstall = fs.existsSync(`${installed}/web-tree-sitter`) ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

const factOf = async (path, text) => (await extractFacts([{ path, text }], { grammars: await openGrammars(installed) })).facts[0];

test('TypeScript exports: re-exports name where they come from, local exports do not, type-only ones are skipped', needsInstall, async () => {
  const f = await factOf('src/index.ts', [
    "export { a, b as c } from './x';",
    "export * from './y';",
    "export * as ns from './z';",
    "export type { T } from './t';",
    'export const local = 1;',
    'export function fn() {}',
    'export default class K {}',
    'const hidden = 2;',
    'export { hidden };',
    '',
  ].join('\n'));
  assert.deepEqual(f.exports, [
    { name: 'a', from: './x' },
    { name: 'c', from: './x', orig: 'b' },
    { name: '*', from: './y' },
    { name: 'ns', from: './z', orig: '*' },
    { name: 'local' },
    { name: 'fn' },
    { name: 'default' },
    { name: 'hidden' },
  ]);
  assert.deepEqual(f.imports, ['./x', './y', './z']);
});

test('Rust `pub use` re-exports each name it brings in from the module it imports; `pub` items export themselves; private ones nothing', needsInstall, async () => {
  const f = await factOf('src/lib.rs', 'mod a;\npub use crate::a::{Shape, area};\npub use crate::b::*;\nuse crate::c::Hidden;\npub fn run() {}\nfn quiet() {}\n');
  assert.deepEqual(f.exports, [
    { name: 'Shape', from: 'crate::a::Shape' },
    { name: 'area', from: 'crate::a::area' },
    { name: '*', from: 'crate::b' },
    { name: 'run' },
  ]);
  assert.ok(f.imports.includes('crate::b'));
});

test('a file read by regex has no export facts', async () => {
  const { facts } = await extractFacts([{ path: 'src/index.ts', text: "export * from './y';\n" }]);
  assert.deepEqual(facts[0].exports, []);
});
