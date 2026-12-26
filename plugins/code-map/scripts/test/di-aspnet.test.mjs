// What ASP.NET source says about injection, read from real syntax and joined through the graph's own name lookup.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { extractFacts } from '../lib/facts.mjs';
import { openGrammars } from '../lib/grammars.mjs';
import { buildGraph, makeContext } from '../lib/graph.mjs';

const installed = fileURLToPath(new URL('../../node_modules', import.meta.url));
const needsInstall = fs.existsSync(`${installed}/web-tree-sitter`) ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

async function graphOf(sources) {
  const facts = await extractFacts(Object.entries(sources).map(([path, text]) => ({ path, text })), { grammars: await openGrammars(), forGraph: true });
  return buildGraph(facts, makeContext(Object.keys(sources)));
}
const di = (g) => g.links.filter((l) => l.kind === 'di').map((l) => `${l.from} -> ${l.to} ${l.key} ${l.conf}${l.ambiguous ? ' ?' : ''}`).sort();
const missing = (g) => g.unresolved.filter((u) => u.kind === 'di').map((u) => `${u.file}:${u.line} ${u.key} ${u.why}`);

const APP = {
  'Core/IPort.cs': 'namespace App.Core; public interface IPort {}',
  'Infra/Port.cs': 'using App.Core; namespace App.Infra; public class Port : IPort {}',
  'Infra/FakePort.cs': 'using App.Core; namespace App.Infra; public class FakePort : IPort {}',
};
const USINGS = 'using App.Core; using App.Infra;';
const registering = (line) => ({ ...APP, 'Web/Setup.cs': `${USINGS} namespace App.Web; static class Setup { static void Go(IServiceCollection services) { ${line} } }` });
const SETUP = registering('services.AddScoped<IPort, Port>();');
/** The links out of Web/A.cs. */
const from = async (text, sources = SETUP) => di(await graphOf({ ...sources, 'Web/A.cs': `${USINGS} namespace App.Web; ${text}` })).filter((l) => l.startsWith('Web/A.cs'));
const FOUND = ['Web/A.cs -> Infra/Port.cs IPort fact'];
const GUESSED = ['Web/A.cs -> Infra/FakePort.cs IPort inferred ?', 'Web/A.cs -> Infra/Port.cs IPort inferred ?'];

test('every form of asking for a service', needsInstall, async () => {
  for (const [form, text] of Object.entries({
    'the constructor of a controller': 'public class ACtl : ControllerBase { public ACtl(IPort port) {} }',
    'a class nothing is seen to register': 'class Handler { public Handler(IPort port) {} }',
    'a primary constructor': 'class Handler(IPort port) {}',
    'a primary constructor of a record': 'record Handler(IPort Port);',
    'the longest of several constructors': 'class Handler { Handler() {} Handler(IPort port, int n) {} }',
    'a nullable parameter': 'class Handler(IPort? port) {}',
    'a list': 'class Handler(IEnumerable<IPort> ports) {}',
    'a lazy one': 'class Handler(Lazy<IPort> port) {}',
    'a factory': 'class Handler(Func<IPort> port) {}',
    'an array': 'class Handler(IPort[] ports) {}',
    'a lookup': 'class Handler { void F(IServiceProvider sp) { sp.GetRequiredService<IPort>(); } }',
    'a parameter of an action': 'class ACtl { void F([FromServices] IPort port) {} }',
    'an endpoint written in place': 'static class Api { static void Map(WebApplication app) { app.MapGet("/", async (IPort port, int n) => n); } }',
    'an endpoint in a method': 'static class Api { static void Map(WebApplication app) { app.MapPost("/", Add); } static void Add(IPort port) {} }',
  })) assert.deepEqual(await from(text), FOUND, form);
  assert.deepEqual(di(await graphOf({ ...SETUP, 'Web/A.cs': `${USINGS} app.MapGet("/", (IPort port) => 1);` })), FOUND, 'a file of top-level statements');
});

test('what is not handed a service asks for nothing', needsInstall, async () => {
  for (const [form, text] of Object.entries({
    'a method parameter': 'class A { void F(IPort port) {} }',
    'the shorter constructor': 'class A { A(IPort port) {} A(int a, int b) {} }',
    'a static constructor': 'class A { static A() {} IPort port; }',
    'an abstract class': 'abstract class A { protected A(IPort port) {} }',
  })) assert.deepEqual(await from(text), [], form);
});

test('every form of registering a class, with a stand-in beside it that is not registered', needsInstall, async () => {
  for (const line of [
    'services.AddScoped<IPort, Port>();', 'services.TryAddSingleton<IPort, Port>();', 'services.AddKeyedTransient<IPort, Port>("k");',
    'services.AddHttpClient<IPort, Port>();', 'services.AddScoped(typeof(IPort), typeof(Port));',
    'services.AddScoped<IPort>(sp => new Port());', 'services.AddScoped<IPort>(sp => { return new Port(); });',
    'services.AddSingleton<IPort>(new Port());', 'services.AddScoped<IPort>(sp => (IPort)new Port());',
    'services.AddScoped<IPort>(sp => sp.GetRequiredService<Port>());', 'services.AddScoped<IPort>(sp => ActivatorUtilities.CreateInstance<Port>(sp));',
    'services.TryAddEnumerable(ServiceDescriptor.Singleton<IPort, Port>());',
  ]) assert.deepEqual(await from('class Handler(IPort port) {}', registering(line)), FOUND, line);
});

test('a registration handing over an object is a guess by the types under it', needsInstall, async () => {
  const src = registering('services.AddSingleton<IPort>(port);');
  assert.deepEqual(await from('class Handler(IPort port) {}', src), GUESSED);
  const { 'Infra/FakePort.cs': _, ...one } = src;
  assert.deepEqual(await from('class Handler(IPort port) {}', one), ['Web/A.cs -> Infra/Port.cs IPort inferred']);
  const { 'Infra/Port.cs': __, ...none } = one;
  const g = await graphOf({ ...none, 'Web/A.cs': 'using App.Core; namespace App.Web;\nclass Handler(IPort port) {}' });
  assert.deepEqual([di(g), missing(g)], [[], ['Web/A.cs:2 IPort no-class']]);
});

test('two registered classes are candidates', needsInstall, async () => {
  assert.deepEqual(await from('class Handler(IPort port) {}', registering('if (dev) services.AddScoped<IPort, FakePort>(); else services.AddScoped<IPort, Port>();')),
    ['Web/A.cs -> Infra/FakePort.cs IPort fact ?', 'Web/A.cs -> Infra/Port.cs IPort fact ?']);
});

test('open generic types are registered by typeof', needsInstall, async () => {
  const g = await graphOf({
    'Core/IRepo.cs': 'namespace App.Core; interface IRepo<T> {}', 'Infra/EfRepo.cs': 'using App.Core; namespace App.Infra; class EfRepo<T> : IRepo<T> {}',
    'Web/Setup.cs': `${USINGS} services.AddScoped(typeof(IRepo<>), typeof(EfRepo<>));`, 'Web/A.cs': `${USINGS} namespace App.Web; class Handler(IRepo<Order> repo) {}`,
  });
  assert.deepEqual(di(g), ['Web/A.cs -> Infra/EfRepo.cs IRepo fact']);
});

test('a type and the generic type of the same name are two', needsInstall, async () => {
  const src = {
    'Core/ILog.cs': 'namespace App.Core; interface ILog {} interface ILog<T> : ILog {}', 'Infra/Log.cs': 'using App.Core; namespace App.Infra; class Log : ILog {}',
    'Infra/LogOf.cs': 'using App.Core; namespace App.Infra; class Log<T> : Log, ILog<T> {}',
    'Web/Setup.cs': `${USINGS} services.AddTransient<ILog, Log>(); services.AddTransient(typeof(ILog<>), typeof(Log<>));`,
  };
  assert.deepEqual(await from('class Handler(ILog log) {}', src), ['Web/A.cs -> Infra/Log.cs ILog fact']);
  assert.deepEqual(await from('class Handler(ILog<Handler> log) {}', src), ['Web/A.cs -> Infra/LogOf.cs ILog fact']);
});

test('a type written with its namespace, or part of it, is found without a using', needsInstall, async () => {
  const setup = { ...registering(''), 'Web/Setup.cs': 'namespace App.Web; class Setup { void Go() { services.AddScoped<App.Core.IPort, App.Infra.Port>(); } }' };
  for (const name of ['App.Core.IPort', 'Core.IPort']) {
    const g = await graphOf({ ...setup, 'Web/A.cs': `namespace App.Web; class Handler(${name} port) {}` });
    assert.deepEqual(di(g), FOUND, name);
  }
});

test('a service is registered under the type written, not under the others its class has', needsInstall, async () => {
  const more = { 'Core/IOther.cs': 'namespace App.Core; public interface IOther {}', 'Infra/Port.cs': 'using App.Core; namespace App.Infra; public class Port : IPort, IOther {}' };
  assert.deepEqual(await from('class Handler(IOther other) {}', { ...SETUP, ...more }), []);
});

test('a class made by the framework tells what it asks for and nothing registers', needsInstall, async () => {
  const g = await graphOf({ 'Core/IPort.cs': APP['Core/IPort.cs'], 'Web/A.cs': 'using App.Core; namespace App.Web;\n[ApiController] public class Things : ControllerBase {\n  public Things(IPort port) {}\n}' });
  assert.deepEqual([di(g), missing(g)], [[], ['Web/A.cs:3 IPort no-binding']]);
  assert.deepEqual(g.unasked, [], 'a controller is no implementation waiting to be asked for');
});

test('the parts of a partial class are one: linked where its constructor is, known by every base', needsInstall, async () => {
  const src = { ...registering('services.AddSingleton<IPort>(port);'), 'Infra/Port.cs': 'namespace App.Infra; public partial class Port { public Port(int n) {} }', 'Infra/Port.Base.cs': 'using App.Core; namespace App.Infra; public partial class Port : IPort {}' };
  delete src['Infra/FakePort.cs'];
  assert.deepEqual(await from('class Handler(IPort port) {}', src), ['Web/A.cs -> Infra/Port.cs IPort inferred']);
});

test('of two types with one name, the one the file\'s namespaces reach is asked for', needsInstall, async () => {
  const other = { 'Other/IPort.cs': 'namespace Other; public interface IPort {}', 'Other/Thing.cs': 'namespace Other; class Thing : IPort {}', 'Other/Setup.cs': 'namespace Other; class Setup { void Go() { services.AddScoped<IPort, Thing>(); } }' };
  assert.deepEqual(await from('class Handler(IPort port) {}', { ...SETUP, ...other }), FOUND);
  const g = await graphOf({ ...SETUP, ...other, 'Web/A.cs': 'using Other; namespace Web; class Handler(IPort port) {}' });
  assert.deepEqual(di(g), ['Web/A.cs -> Other/Thing.cs IPort fact']);
});

test('main code is never handed a class the tests register', needsInstall, async () => {
  const src = { ...SETUP, 'tests/Web.Tests/Setup.cs': `${USINGS} services.AddScoped<IPort, Stub>(); namespace App.Web { class Stub : IPort {} }` };
  assert.deepEqual(await from('class Handler(IPort port) {}', src), FOUND);
});

test('a registered class nobody asks for is told, unless it is registered as itself', needsInstall, async () => {
  assert.deepEqual((await graphOf(SETUP)).unasked.map((u) => u.name), ['Port']);
  assert.deepEqual((await graphOf(registering('services.AddHostedService<Port>();'))).unasked, []);
});

test('a type of a package is joined by its name and type parameters, among files one project holds', needsInstall, async () => {
  const project = (...refs) => `<Project><ItemGroup>${refs.map((r) => `<ProjectReference Include="../${r}/${r}.csproj" />`).join('')}</ItemGroup></Project>`;
  const src = {
    'Core/Core.csproj': project(), 'Infra/Infra.csproj': project('Core'), 'Other/Other.csproj': project(),
    'Core/A.cs': 'using Lib; namespace App.Core; class Handler(IRepo<Order> repo, IRepo plain, ILogger<Handler> log) {}',
    'Infra/EfRepo.cs': 'using Lib; namespace App.Infra; class EfRepo<T> : IRepo<T> {}',
    'Infra/Setup.cs': 'using Lib; namespace App.Infra; class Setup { void Go() { services.AddScoped(typeof(IRepo<>), typeof(EfRepo<>)); } }',
    'Other/B.cs': 'using Lib; namespace Other; class Handler(IRepo<Order> repo) {}',
  };
  const facts = await extractFacts(Object.entries(src).filter(([p]) => p.endsWith('.cs')).map(([path, text]) => ({ path, text })), { grammars: await openGrammars(), forGraph: true });
  const g = buildGraph(facts, makeContext(Object.keys(src), Object.fromEntries(Object.entries(src).filter(([p]) => p.endsWith('.csproj')))));
  assert.deepEqual([di(g), missing(g), g.unasked], [['Core/A.cs -> Infra/EfRepo.cs IRepo fact'], [], []]);
});

test('a type parameter is no type of a package', needsInstall, async () => {
  const helper = 'static class Setup { static void Add<TService>(IServiceCollection services) { services.AddScoped<TService, Port>(); } }';
  assert.deepEqual(await from('class Handler<TService>(TService s) {}', { ...APP, 'Web/Setup.cs': `${USINGS} namespace App.Web; ${helper}` }), []);
});

test('a type of a package registered without its class is guessed among the classes of the repo', needsInstall, async () => {
  const asking = (line, repo = 'class MyRepo : IRepo {}') => from('class Handler(IRepo r) {}', { 'Infra/MyRepo.cs': `using Lib; namespace App.Infra; ${repo}`, ...registering(line) });
  assert.deepEqual(await asking('services.AddSingleton<IRepo>(repo);'), ['Web/A.cs -> Infra/MyRepo.cs IRepo inferred']);
  assert.deepEqual(await asking('services.AddSingleton<IRepo, LibRepo>();'), [], 'the class written is of the package');
  const g = await graphOf({ ...registering('services.AddSingleton<IRepo>(repo);'), 'Web/A.cs': 'class Handler(IRepo r) {}' });
  assert.deepEqual(missing(g), [], 'no class of the repo to be the one');
});
