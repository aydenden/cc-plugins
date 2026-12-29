import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { extractFacts } from '../lib/facts.mjs';
import { openGrammars } from '../lib/grammars.mjs';
import { buildGraph, makeContext } from '../lib/graph.mjs';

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

/** The files the names page.ts imports through the barrel api/index.ts come from; null where that is not known. */
async function followed(files) {
  const all = { 'api/index.ts': "export * from './todos';\nexport * from './tags';\nexport * from './users';\nexport { z, z as zed } from 'zod';", 'api/tags.ts': 'export const getTags = 1;', 'api/users.ts': 'export const getUsers = 1;', 'api/todos.ts': 'export const getTodos = 1;\nexport type Todo = { id: string };', ...files };
  const sources = Object.entries(all).filter(([, text]) => text !== null).map(([path, text]) => ({ path, text }));
  const graph = buildGraph(await extractFacts(sources, { grammars: await openGrammars(installed), forGraph: true }), makeContext(sources.map((s) => s.path), {}));
  assert.ok(graph.barrels['api/index.ts'], 'api/index.ts is a barrel');
  return graph.edges.find((e) => e.from === 'page.ts' && e.to === 'api/index.ts').via ?? null;
}

test('a name imported through a barrel is followed past types, small files that pass everything on, and packages', needsInstall, async () => {
  const small = { 'api/todos.ts': null, 'api/todos/queries.ts': 'export const getTodos = 1;' };
  for (const [name, files, want] of [
    ['a type beside a value', { 'page.ts': "import { getTodos, type Todo } from './api';" }, ['api/todos.ts']],
    ['the same with a comment in the list', { 'page.ts': "import { getTodos, /* shape */ type Todo as T } from './api';" }, ['api/todos.ts']],
    ['a type the barrel passes on as one', { 'api/index.ts': "export * from './todos';\nexport * from './tags';\nexport * from './users';\nexport { z } from 'zod';\nexport type { Shape } from './shape';", 'page.ts': "import { getTodos, type Shape } from './api';" }, ['api/todos.ts']],
    ['types alone', { 'page.ts': "import { type Todo } from './api';" }, []],
    ['types alone, and the module for its effect', { 'page.ts': "import { type Todo } from './api';\nimport './api';" }, null],
    ['a small index of export *', { ...small, 'api/todos/index.ts': "export * from './queries';", 'page.ts': "import { getTodos } from './api';" }, ['api/todos/index.ts']],
    ['two of them, the second round again', { ...small, 'api/todos/index.ts': "export * from './more';", 'api/todos/more.ts': "export * from './index';\nexport * from './queries';", 'page.ts': "import { getTodos } from './api';" }, ['api/todos/index.ts']],
    ['a name another file has for itself', { 'api/tags.ts': 'type Deps = { getTodos: 1 };\nconst getTodos = 2;\nexport const getTags = 1;', 'page.ts': "import { getTodos } from './api';" }, ['api/todos.ts']],
    ['a name no file has', { 'page.ts': "import { gone } from './api';" }, null],
    ['a name of a package', { 'page.ts': "import { getTodos, z } from './api';" }, ['api/todos.ts']],
    ['names of a package alone', { 'page.ts': "import { z, zed } from './api';" }, []],
    ['a name of a file that is not there', { 'api/index.ts': "export * from './todos';\nexport * from './tags';\nexport * from './users';\nexport { x } from './gone';", 'page.ts': "import { getTodos, x } from './api';" }, null],
  ]) assert.deepEqual(await followed(files), want, name);
});
