import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { extractFacts } from '../lib/facts.mjs';
import { hubs, pathBetween, symbolFocus } from '../lib/focus.mjs';
import { buildGraph, makeContext } from '../lib/graph.mjs';
import { openGrammars } from '../lib/grammars.mjs';

const installed = fileURLToPath(new URL('../../node_modules', import.meta.url));
const needsInstall = fs.existsSync(`${installed}/web-tree-sitter`) ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

async function factOf(path, lines) {
  const grammars = await openGrammars(installed);
  const { facts } = await extractFacts([{ path, text: lines.join('\n') }], { grammars });
  return facts[0];
}

const sorted = (xs) => [...xs].sort();

// --- symbol focus ---

const fact = (path, { defs = [], refs = [] } = {}) => ({ path, lang: 'js', extractor: 'tree-sitter', imports: [], modules: [], uses: [], tags: [], defs, refs });

test('symbol focus: declaring files, users that reach one by an edge, and users that do not', () => {
  const facts = [
    fact('src/shape.ts', { defs: [{ name: 'Shape', kind: 'type' }], refs: ['Shape'] }),
    fact('src/draw.ts', { refs: ['Shape', 'draw'] }),
    fact('src/tmpl.html', { refs: ['Shape'] }),
    fact('lib/other.ts', { refs: ['Shape'] }),
    fact('src/none.ts', { refs: ['Circle'] }),
  ];
  const graph = { edges: [
    { from: 'src/draw.ts', to: 'src/shape.ts', kind: 'import' },
    { from: 'src/tmpl.html', to: 'src/shape.ts', kind: 'template' },
  ] };
  assert.deepEqual(symbolFocus(facts, 'Shape', graph), {
    defs: ['src/shape.ts'],
    users: [
      { file: 'src/draw.ts', suspect: false },
      { file: 'src/tmpl.html', suspect: false },
      { file: 'lib/other.ts', suspect: true },
    ],
  });
});

test('🚨 symbol focus rejects a name that is not an identifier', () => {
  assert.throws(() => symbolFocus([], 'a.b(', { edges: [] }), /not a symbol name/);
});

// --- path and hubs ---

const e = (from, to, kind = 'import') => ({ from, to, kind });

test('path: the fewest edges from one file to another, following edge direction', () => {
  const graph = { edges: [e('a', 'b'), e('b', 'c'), e('c', 'd'), e('a', 'x'), e('x', 'd', 'template'), e('d', 'a')] };
  assert.deepEqual(pathBetween(graph, 'a', 'd'), [e('a', 'x'), e('x', 'd', 'template')]);
  assert.deepEqual(pathBetween(graph, 'b', 'a'), [e('b', 'c'), e('c', 'd'), e('d', 'a')]);
  assert.deepEqual(pathBetween(graph, 'a', 'a'), []);
  assert.equal(pathBetween({ edges: [e('a', 'b')] }, 'b', 'a'), null);
});

test('hubs: the files most depended on and the files that depend on most, ties by name', () => {
  const graph = { edges: [e('a', 'u'), e('b', 'u'), e('c', 'u'), e('a', 'v'), e('b', 'v'), e('a', 'w'), e('u', 'v', 'template')] };
  assert.deepEqual(hubs(graph, 2), {
    in: [{ file: 'u', count: 3 }, { file: 'v', count: 3 }],
    out: [{ file: 'a', count: 3 }, { file: 'b', count: 2 }],
  });
});

// --- namespace imports narrowed to the types a file mentions ---

const cs = (path, { modules = [], imports = [], types = [], refs = [], typeRefs, extractor = 'tree-sitter' } = {}) =>
  ({ path, lang: 'cs', extractor, imports, modules, uses: [], tags: [], defs: types.map((name) => ({ name, kind: 'type' })), refs, ...(typeRefs && { typeRefs }) });
const edgesOf = (facts) => buildGraph({ facts, extractors: {} }, makeContext(facts.map((f) => f.path))).edges.map((x) => `${x.from} → ${x.to}`);

test('a C# using reaches only the files declaring a type the file mentions, and its own and enclosing namespaces need no using', () => {
  assert.deepEqual(edgesOf([
    cs('Core/Invoice.cs', { modules: ['Acme.Core'], types: ['Invoice'] }),
    cs('Core/Tax.cs', { modules: ['Acme.Core'], types: ['Tax'], refs: ['Invoice'] }),
    cs('Root.cs', { modules: ['Acme'], types: ['Root'] }),
    cs('Web/Api.cs', { modules: ['Acme.Web'], imports: ['Acme.Core', 'System.Linq'], refs: ['Invoice', 'Root', 'Acme', 'Core'] }),
  ]), [
    'Core/Tax.cs → Core/Invoice.cs',
    'Web/Api.cs → Core/Invoice.cs',
    'Web/Api.cs → Root.cs',
  ]);
});

test('a C# using reaches a type the file names where a type stands, not one named only as a member or namespace piece', () => {
  assert.deepEqual(edgesOf([
    cs('Core/Invoice.cs', { modules: ['Acme.Core'], types: ['Invoice'] }),
    cs('Core/Extensions.cs', { modules: ['Acme.Core'], types: ['Extensions'] }),
    cs('Core/Audio.cs', { modules: ['Acme.Core'], types: ['Audio'] }),
    cs('Web/Api.cs', {
      modules: ['Acme.Web'], imports: ['Acme.Core', 'Acme.Extensions'],
      refs: ['Invoice', 'Extensions', 'Audio', 'item'], typeRefs: ['Invoice', 'item'],
    }),
  ]), ['Web/Api.cs → Core/Invoice.cs']);
});

const edgeList = (facts) => buildGraph({ facts, extractors: {} }, makeContext(facts.map((f) => f.path))).edges
  .map((x) => `${x.from} → ${x.to}${x.ambiguous ? ' ambiguous' : ''}`).sort();

test('a C# type name resolves in the innermost enclosing namespace that declares it before any using', () => {
  assert.deepEqual(edgeList([
    cs('Web/Money.cs', { modules: ['Acme.Web'], types: ['Money'] }),
    cs('Money.cs', { modules: ['Acme'], types: ['Money'] }),
    cs('Core/Money.cs', { modules: ['Acme.Core'], types: ['Money'] }),
    cs('Web/Api.cs', { modules: ['Acme.Web'], imports: ['Acme.Core'], typeRefs: ['Money'] }),
  ]), ['Web/Api.cs → Web/Money.cs']);
});

test('a C# type name two usings both bring in links each, marked ambiguous; parts of one namespace are not', () => {
  assert.deepEqual(edgeList([
    cs('Core/Money.cs', { modules: ['Acme.Core'], types: ['Money'] }),
    cs('Billing/Money.cs', { modules: ['Acme.Billing'], types: ['Money'] }),
    cs('Core/Ledger.cs', { modules: ['Acme.Core'], types: ['Ledger'] }),
    cs('Core/Ledger.Post.cs', { modules: ['Acme.Core'], types: ['Ledger'] }),
    cs('Web/Api.cs', { modules: ['Acme.Web'], imports: ['Acme.Core', 'Acme.Billing'], typeRefs: ['Money', 'Ledger'] }),
  ]), [
    'Web/Api.cs → Billing/Money.cs ambiguous',
    'Web/Api.cs → Core/Ledger.Post.cs',
    'Web/Api.cs → Core/Ledger.cs',
    'Web/Api.cs → Core/Money.cs ambiguous',
  ]);
});

test('a part of a C# partial type links to another part of it whose members it uses; same name in another namespace or arity is another type', () => {
  const part = (path, ns, arity, members, refs) => ({
    ...cs(path, { modules: [ns], refs, typeRefs: [] }),
    defs: [{ name: 'Repo', kind: 'type', partial: true, arity, members }, ...members.map((name) => ({ name, kind: 'function' }))],
  });
  const g = buildGraph({ facts: [
    part('Core/Repo.cs', 'Acme.Core', 0, ['Save', '_db'], ['Find', '_db', 'Save']),
    part('Core/Repo.Query.cs', 'Acme.Core', 0, ['Find'], ['_db', 'Find']),
    part('Core/Repo.Typed.cs', 'Acme.Core', 1, ['Get'], ['Save', 'Find']),
    part('Other/Repo.cs', 'Acme.Other', 0, ['Load'], ['Save', 'Find']),
  ], extractors: {} }, makeContext(['Core/Repo.cs', 'Core/Repo.Query.cs', 'Core/Repo.Typed.cs', 'Other/Repo.cs']));
  assert.deepEqual(g.edges.map((x) => `${x.from} → ${x.to} ${x.kind}`).sort(), [
    'Core/Repo.Query.cs → Core/Repo.cs partial',
    'Core/Repo.cs → Core/Repo.Query.cs partial',
  ]);
});

test('C# projects: ProjectReference is a fact, and a file sees types only in its own and referenced projects, transitively', () => {
  const csproj = (...refs) => `<Project Sdk="Microsoft.NET.Sdk">\n  <ItemGroup>\n${refs.map((r) => `    <ProjectReference Include="${r}" />`).join('\n')}\n  </ItemGroup>\n</Project>\n`;
  const manifests = {
    'src/App/App.csproj': csproj('..\\Core\\Core.csproj'),
    'src/Core/Core.csproj': csproj('../Base/Base.csproj'),
    'src/Base/Base.csproj': csproj(),
    'tests/Tests/Tests.csproj': csproj('..\\..\\src\\App\\App.csproj'),
  };
  const facts = [
    cs('src/App/Api.cs', { modules: ['Acme'], typeRefs: ['Money', 'Root', 'Helper', 'Gen'] }),
    cs('src/Core/Money.cs', { modules: ['Acme'], types: ['Money'] }),
    cs('src/Base/Root.cs', { modules: ['Acme'], types: ['Root'] }),
    cs('tests/Tests/Helper.cs', { modules: ['Acme'], types: ['Helper'] }),
    cs('tools/Gen.cs', { modules: ['Acme'], types: ['Gen'] }),
  ];
  const g = buildGraph({ facts, extractors: {} }, makeContext([...facts.map((f) => f.path), ...Object.keys(manifests)], manifests));
  assert.deepEqual(g.projects, {
    'src/App/App.csproj': ['src/Core/Core.csproj'],
    'src/Core/Core.csproj': ['src/Base/Base.csproj'],
    'src/Base/Base.csproj': [],
    'tests/Tests/Tests.csproj': ['src/App/App.csproj'],
  });
  assert.deepEqual(g.edges.map((x) => `${x.from} → ${x.to}`).sort(), [
    'src/App/Api.cs → src/Base/Root.cs',
    'src/App/Api.cs → src/Core/Money.cs',
    'src/App/Api.cs → tools/Gen.cs',
  ]);
});

test('a C# namespace no file declares reaches nothing through its parent, unless it names a type of it', () => {
  assert.deepEqual(edgesOf([
    cs('Server/Program.cs', { modules: ['Acme.Server'], types: ['Program'] }),
    cs('Server/Invoice.cs', { modules: ['Acme.Server'], types: ['Invoice'] }),
    // Acme.Server.Impl is declared nowhere: it encloses this file and is written in a using
    cs('Server/Impl/Data/Repo.cs', { modules: ['Acme.Server.Impl.Data'], imports: ['Acme.Server.Impl'], types: ['Repo'] }),
    // `using static Acme.Server.Invoice` names a type; the file reaches it without mentioning it
    cs('Web/Pay.cs', { modules: ['Acme.Web'], imports: ['Acme.Server.Invoice'] }),
  ]), ['Web/Pay.cs → Server/Invoice.cs']);
});

test('🚨 a C# file read by regex has no references, so its using keeps the whole namespace', () => {
  assert.deepEqual(edgesOf([
    cs('Core/Invoice.cs', { modules: ['Acme.Core'], types: ['Invoice'] }),
    cs('Core/Tax.cs', { modules: ['Acme.Core'], types: ['Tax'] }),
    cs('Web/Old.cs', { imports: ['Acme.Core'], extractor: 'regex' }),
  ]), ['Web/Old.cs → Core/Invoice.cs', 'Web/Old.cs → Core/Tax.cs']);
});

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

test('C# type references leave out member names, namespace pieces and the names the file declares', needsInstall, async () => {
  const f = await factOf('Media/Player.cs', [
    'using Acme.Extensions;',
    'namespace Acme.Media.Audio;',
    'public class Player : IPlayer {',
    '  Track Play(Acme.Core.Video v) {',
    '    var x = item.Audio ?? item?.Extensions;',
    '    Helpers.Run<Clip>();',
    '    return new Track();',
    '  }',
    '}',
  ]);
  for (const name of ['IPlayer', 'Track', 'Video', 'Helpers', 'Clip', 'item']) assert.ok(f.typeRefs.includes(name), name);
  for (const name of ['Acme', 'Extensions', 'Media', 'Audio', 'Player', 'Play', 'Run']) assert.ok(!f.typeRefs.includes(name), name);
  for (const name of ['Audio', 'Run', 'Extensions']) assert.ok(f.refs.includes(name), `refs keep ${name}`);
});

test('a C# partial type carries its type parameter count and the members this part declares', needsInstall, async () => {
  const f = await factOf('Core/Repo.Query.cs', [
    'namespace Acme.Core;',
    'public sealed partial class Repo<TKey, TItem> {',
    '  private readonly Store _store, _cache;',
    '  public int Count { get; }',
    '  public TItem Find(TKey k) => _store.Get(k);',
    '  public event Action Changed;',
    '}',
    'public class Plain { }',
  ]);
  const repo = f.defs.find((d) => d.name === 'Repo');
  assert.deepEqual({ ...repo, members: [...repo.members].sort() }, {
    name: 'Repo', kind: 'type', partial: true, arity: 2, members: ['Changed', 'Count', 'Find', '_cache', '_store'],
  });
  assert.deepEqual(f.defs.find((d) => d.name === 'Plain'), { name: 'Plain', kind: 'type' });
});

test('a C# using statement disposes a resource: the strings in its block import nothing', needsInstall, async () => {
  const f = await factOf('Core/Job.cs', [
    'namespace Acme.Core;',
    'class Job {',
    '  void Run() {',
    '    using (var scope = Open()) { Log("saved {Id}"); }',
    '    using var lease = Take("lease");',
    '  }',
    '}',
  ]);
  assert.deepEqual(f.imports, []);
  assert.deepEqual(f.binds, {});
  for (const name of ['Open', 'Log', 'Take']) assert.ok(f.refs.includes(name), name);
});
