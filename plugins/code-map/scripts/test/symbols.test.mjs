import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { extractFacts } from '../lib/facts.mjs';
import { openGrammars } from '../lib/grammars.mjs';

const installed = fileURLToPath(new URL('../../node_modules', import.meta.url));
const needsInstall = fs.existsSync(`${installed}/web-tree-sitter`) ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

async function factOf(path, lines) {
  const grammars = await openGrammars(installed);
  const { facts } = await extractFacts([{ path, text: lines.join('\n') }], { grammars });
  return facts[0];
}

const sorted = (xs) => [...xs].sort();

// --- declarations and references, per language ---

test('TypeScript declares types, functions and top-level values, and references names outside strings and comments', needsInstall, async () => {
  const f = await factOf('src/a.ts', [
    "import { load } from './load';",
    'export interface Shape { area(): number }',
    'type Id = string;',
    'enum Kind { A }',
    'export class Circle implements Shape { area() { return pi * this.r; } }',
    'export function draw(s: Shape): Id { return render(s); }',
    'export const scale = (n: number) => n * 2;',
    "const label = 'render(x)'; // helper(y)",
  ]);
  assert.deepEqual(sorted(f.defs.map((d) => `${d.kind}:${d.name}`)), sorted([
    'type:Shape', 'type:Id', 'type:Kind', 'type:Circle', 'function:area', 'function:draw', 'var:scale', 'var:label',
  ]));
  for (const name of ['load', 'pi', 'render', 'Shape', 'Id']) assert.ok(f.refs.includes(name), name);
  for (const name of ['helper', 'x', 'y']) assert.ok(!f.refs.includes(name), name);
});

test('JavaScript and TSX declare classes, functions and top-level values like TypeScript', needsInstall, async () => {
  const js = await factOf('src/m.mjs', [
    "import { load } from './load.mjs';",
    'export class Store { get() { return load(); } }',
    'function* ids() {}',
    'export const limit = 3;',
    "const note = 'stash(1)'; // trash",
  ]);
  assert.deepEqual(sorted(js.defs.map((d) => `${d.kind}:${d.name}`)), sorted(['type:Store', 'function:get', 'function:ids', 'var:limit', 'var:note']));
  for (const name of ['load', 'Store']) assert.ok(js.refs.includes(name), name);
  for (const name of ['stash', 'trash']) assert.ok(!js.refs.includes(name), name);

  const tsx = await factOf('src/v.tsx', [
    'interface Props { n: number }',
    'export function View(p: Props) { return <Card n={p.n} />; }',
  ]);
  assert.deepEqual(sorted(tsx.defs.map((d) => `${d.kind}:${d.name}`)), sorted(['type:Props', 'function:View']));
  for (const name of ['Props', 'Card']) assert.ok(tsx.refs.includes(name), name);
});

test('Razor declares the members of its code blocks like C#', needsInstall, async () => {
  const f = await factOf('Pages/Counter.razor', [
    '@using MyApp.Shared',
    '<h1>Counter</h1>',
    '@code {',
    '  private int count = 0;',
    '  private void Increment() { count = Clamp.Of(count + 1); }',
    '}',
  ]);
  assert.deepEqual(f.defs.map((d) => `${d.kind}:${d.name}`), ['function:Increment']);
  for (const name of ['Clamp', 'Of', 'count']) assert.ok(f.refs.includes(name), name);
});

test('C# declares classes, structs, interfaces, enums, records and delegates as types, and methods as functions', needsInstall, async () => {
  const f = await factOf('Core/Invoice.cs', [
    'namespace Acme.Core;',
    'public partial class Invoice : IPayable { public decimal Total() => Tax.Of(this); }',
    'public struct Money { }',
    'public interface IPayable { decimal Total(); }',
    'public enum State { Open }',
    'public record Line(string Sku);',
    'public delegate void Paid(Invoice i);',
    '// Ledger in a comment',
    'var s = "Ledger in a string";',
  ]);
  assert.deepEqual(sorted(f.defs.map((d) => `${d.kind}:${d.name}`)), sorted([
    'type:Invoice', 'type:Money', 'type:IPayable', 'type:State', 'type:Line', 'type:Paid', 'function:Total',
  ]));
  for (const name of ['IPayable', 'Tax', 'Of', 'Invoice']) assert.ok(f.refs.includes(name), name);
  assert.ok(!f.refs.includes('Ledger'));
});
