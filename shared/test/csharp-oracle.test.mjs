import assert from 'node:assert/strict';
import { test } from 'node:test';

import { openGrammars } from '../../plugins/code-map/scripts/lib/grammars.mjs';
import { aspnetInjections, csharpEdges, csharpIndex, readCSharp, readProjects, startupCalls } from '../import-accuracy/csharp-oracle.mjs';

const grammars = await openGrammars();
const indexOf = async (sources) => {
  const read = [];
  for (const f of Object.keys(sources).filter((x) => x.endsWith('.cs'))) read.push(readCSharp(f, (await grammars.parse('c_sharp', sources[f])).rootNode));
  return csharpIndex(read, readProjects(Object.keys(sources), (f) => sources[f]));
};
const edges = async (sources, from) => Object.fromEntries(csharpEdges(await indexOf(sources)).edges.get(from));

test('a name is looked up from the inner namespace outwards, then through usings', async () => {
  const lib = { 'Pet.cs': 'namespace A.B; class Pet {}', 'Up.cs': 'namespace A; class Up {}', 'Far.cs': 'namespace X.Y; class Far {} class Pet {}' };
  assert.deepEqual(await edges({ ...lib, 'T.cs': 'using X.Y; namespace A.B; class T { Pet p; Up u; Far f; }' }, 'T.cs'),
    { 'Pet.cs': 'same namespace', 'Up.cs': 'enclosing namespace', 'Far.cs': 'using' });
  assert.deepEqual(await edges({ ...lib, 'T.cs': 'namespace A.B; class T<Pet> { Pet p; X.Y.Far f; }' }, 'T.cs'), { 'Far.cs': 'qualified' });
  assert.deepEqual(await edges({ ...lib, 'T.cs': 'using P = X.Y.Pet; namespace Q; class T { P p; }' }, 'T.cs'), { 'Far.cs': 'using' });
});

test('type parameter counts, attributes and every part of a partial type are told apart', async () => {
  const src = { 'Box.cs': 'namespace N; class Box {}', 'BoxT.cs': 'namespace N; class Box<T> {}', 'P1.cs': 'namespace N; partial class P {}', 'P2.cs': 'namespace N; partial class P {}', 'M.cs': 'namespace N; class MarkAttribute {}' };
  assert.deepEqual(await edges({ ...src, 'T.cs': 'namespace N; [Mark] class T { Box<int> b; P p; }' }, 'T.cs'),
    { 'M.cs': 'attribute, suffix left out', 'BoxT.cs': 'same namespace', 'P1.cs': 'same namespace', 'P2.cs': 'same namespace' });
});

test('a global using reaches its own project, and only referenced projects are seen', async () => {
  const src = {
    'a/a.csproj': '<Project><ItemGroup><ProjectReference Include="..\\b\\b.csproj" /></ItemGroup></Project>', 'b/b.csproj': '<Project/>', 'c/c.csproj': '<Project/>',
    'a/G.cs': 'global using Lib;', 'b/L.cs': 'namespace Lib; class L {}', 'a/T.cs': 'namespace A; class T { L l; }', 'c/T.cs': 'using Lib; namespace C; class T { L l; }',
  };
  assert.deepEqual(await edges(src, 'a/T.cs'), { 'b/L.cs': 'global using' });
  assert.deepEqual(await edges(src, 'c/T.cs'), {});
});

test('`Name.Member` is a type only where no member can have the name', async () => {
  const src = { 'User.cs': 'namespace N; class User { public static int One; }' };
  assert.deepEqual(await edges({ ...src, 'T.cs': 'namespace N; class T { int x = User.One; }' }, 'T.cs'), { 'User.cs': 'same namespace' });
  assert.deepEqual(await edges({ ...src, 'T.cs': 'namespace N; class T { string User { get; } int x = User.Length; }' }, 'T.cs'), {});
  const { edges: sure, unsure } = csharpEdges(await indexOf({ ...src, 'T.cs': 'namespace N; class T : ControllerBase { int x = User.One; }' }));
  assert.deepEqual([[...sure.get('T.cs')], [...unsure.get('T.cs')]], [[], ['User.cs']]);
});

test('an injection point is told by the call that registers it', async () => {
  const index = await indexOf({
    'I.cs': 'namespace N; interface IA {} interface IB {} interface IC {} interface ID {} interface IE {} interface IG<T> {} interface IN {}',
    'C.cs': 'namespace N; class A : IA {} class B : IB {} class D1 : ID {} class D2 : ID {} class G<T> : IG<T> {} class Self {} class NImpl : IN {}',
    'Reg.cs': `namespace N; static class Reg { static void AddAll(this IServiceCollection s) {
      s.AddScoped<IA, A>(); s.AddSingleton<IB>(sp => new B()); s.AddSingleton<IC>(sp => Make()); s.AddScoped<ID, D1>(); s.TryAddScoped<ID, D2>();
      s.AddTransient(typeof(IG<>), typeof(G<>)); s.AddScoped<Self>(); } }`,
    'Program.cs': 'services.AddAll();',
    'HomeController.cs': 'namespace N; class HomeController(IA a, IB b, IC c, ID d, IG<int> g, Self s, IN n, ILogger l) {}',
    'Hub.cs': 'namespace N; class ChatHub { ChatHub(IA a, int n) {} }',
  });
  const { points } = aspnetInjections(index);
  assert.deepEqual(points.filter((p) => p.file === 'HomeController.cs').map((p) => `${p.wants} ${p.class}`), ['IA one', 'IB one', 'IC config', 'ID many', 'IG one', 'Self itself', 'IN none', 'ILogger outside']);
  assert.deepEqual(points.filter((p) => p.file === 'Hub.cs').map((p) => p.how), ['constructor of an unregistered class']);
  assert.deepEqual(startupCalls(index), [{ from: 'Program.cs', to: 'Reg.cs', name: 'AddAll' }]);
});

test('a class registered for a type of a library is handed out where one project holds both', async () => {
  const index = await indexOf({
    'Core/Core.csproj': '<Project/>', 'Other/Other.csproj': '<Project/>', 'Infra/Infra.csproj': '<Project><ProjectReference Include="..\\Core\\Core.csproj" /></Project>',
    'Core/A.cs': 'namespace N; class A(IRepo<int> r, IRepo plain) {}', 'Other/B.cs': 'namespace O; class BController(IRepo<int> r) {}',
    'Infra/Ef.cs': 'namespace N; class Ef<T> : IRepo<T> { void Go<S>() { s.AddScoped(typeof(IRepo<>), typeof(Ef<>)); s.AddScoped<S, Ef<int>>(); } }',
  });
  const { points, forms } = aspnetInjections(index);
  assert.deepEqual(points.map((p) => `${p.file} ${p.wants} ${p.class} ${p.impls}`), ['Core/A.cs IRepo one Infra/Ef.cs', 'Other/B.cs IRepo outside ']);
  assert.equal(forms['service outside the repo'], 2);
});

test('a type of a library is `config` where a call registers it and writes no class', async () => {
  const of = async (call) => aspnetInjections(await indexOf({
    'Mail.cs': 'namespace N; class Mail : ISender {}', 'Reg.cs': `namespace N; class Reg { void Go() { ${call} } }`, 'A.cs': 'namespace N; class AController(ISender s) {}',
  })).points.map((p) => `${p.class} ${p.subtypes}`);
  assert.deepEqual([await of('s.AddSingleton<ISender>(mail);'), await of('s.AddSingleton<ISender, LibSender>();')], [['config Mail.cs'], ['outside ']]);
});
