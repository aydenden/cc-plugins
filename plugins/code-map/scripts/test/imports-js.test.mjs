import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { extractFacts } from '../lib/facts.mjs';
import { openGrammars } from '../lib/grammars.mjs';
import { assertGap } from './known-gaps.mjs';

const installed = fileURLToPath(new URL('../../node_modules', import.meta.url));
const needsInstall = fs.existsSync(`${installed}/web-tree-sitter`) ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

const importsOf = async (text, path = 'src/a.ts') => {
  const { facts } = await extractFacts([{ path, text }], { grammars: await openGrammars(installed) });
  assert.equal(facts[0].extractor, 'tree-sitter');
  return facts[0].imports;
};

/** One row per source line: the line and the imports it must yield. */
const table = (name, rows) => test(name, needsInstall, async () => {
  for (const [line, imports, path] of rows) assert.deepEqual(await importsOf(`${line}\n`, path), imports, line);
});

table('a type-only star re-export is no dependency; a value one is', [
  ["export type * from './a';", []],
  ["export type * as ns from './a';", []],
  ["export * from './a';", ['./a']],
  ["export * as type from './a';", ['./a']],
]);

table('functions that import in other languages are ordinary calls in JS', [
  ['use(promise);', []],
  ["load('x');", []],
  ["alias('a');", []],
  ["source('s');", []],
  ["library('l');", []],
  ["require('./r');", ['./r'], 'src/a.js'],
]);

table('an import attribute is not an import', [
  ["import a from './a.json' with { type: 'json' };", ['./a.json']],
  ["import './b.css' with { type: 'css' };", ['./b.css']],
  ["import c = require('./c');", ['./c']],
]);

table('import() and require() are read only when the argument names one file', [
  ['import(x);', []],
  ['import(`./${a}/b.js`);', []],
  ["import('./' + a);", []],
  ["import(join('a', 'b'));", []],
  ['require(p);', []],
  ['import(pathToFileURL(e).href);', []],
  ["import(new URL('./w.js', base));", []],
  ['import(`./b.js`);', ['./b.js']],
  ["import(/* webpackChunkName: 'w' */ './c');", ['./c']],
  ["import(new URL('./w.js', import.meta.url));", ['./w.js']],
  ["import('./x', { with: { type: 'json' } });", ['./x']],
]);

table('import() written where a type stands is no dependency', [
  ["type A = typeof import('./a');", []],
  ["type A = import('./a').T;", []],
  ["type A = Promise<import('./a').T> | import('./b').U;", []],
  ["type A = X extends import('./a').T ? import('./b').U : never;", []],
  ["let b: import('./b').B;", []],
  ["interface I { hot?: import('./a').C }", []],
  ["function f(x: import('./f').F): import('./g').G {}", []],
  ["const x = y as import('./a').T;", []],
  ["const x = y satisfies typeof import('./a');", []],
  ["f<typeof import('./c')>('./c');", []],
  ["await f<typeof import('./c')>();", []],
]);

table('import() written where a value stands stays a dependency, beside a type or not', [
  ["const d = await import('./d');", ['./d']],
  ["const t: typeof import('./a') = await import('./b');", ['./b']],
  ["class K extends (await import('./k')).K {}", ['./k']],
  ["const x = import('./a') as Promise<import('./b').T>;", ['./a']],
  ["const x = <any>import('./a');", ['./a']],
  ["import('./a').then(f);", ['./a']],
  ["const h = (x: import('./a').T) => import('./b');", ['./b']],
  ["class Q { p: import('./a').T = import('./b') }", ['./b']],
]);

test('a re-export with an import attribute is lost: the grammar cannot parse it', needsInstall, async () => {
  const file = 'src/reexport-attribute.js';
  const actual = await importsOf("export { default as s } from './a.js' with { type: 'json' };\n", file);
  assertGap(`imports:${file}`, { expected: ['./a.js'], actual });
});
