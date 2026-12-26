// C# names types without a using in the file: a global using holds for its whole project, and an attribute
// is written without its suffix.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { extractFacts } from '../lib/facts.mjs';
import { openGrammars } from '../lib/grammars.mjs';
import { buildGraph, isManifest, makeContext } from '../lib/graph.mjs';

const installed = fileURLToPath(new URL('../../node_modules', import.meta.url));
const needsInstall = fs.existsSync(`${installed}/web-tree-sitter`) ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

async function graphOf(sources) {
  const code = Object.entries(sources).filter(([p]) => p.endsWith('.cs')).map(([path, text]) => ({ path, text }));
  const manifests = Object.fromEntries(Object.entries(sources).filter(([p]) => isManifest(p)));
  return buildGraph(await extractFacts(code, { grammars: await openGrammars(), forGraph: true }), makeContext(Object.keys(sources), manifests));
}
const from = (g, file) => g.edges.filter((e) => e.from === file).map((e) => e.to).sort();

const project = (body = '') => `<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><ProjectReference Include="..\\Lib\\Lib.csproj" />${body}</ItemGroup></Project>`;
const SRC = {
  'Lib/Lib.csproj': '<Project Sdk="Microsoft.NET.Sdk"></Project>',
  'Lib/Event.cs': 'namespace Lib.Events; public class Event {}',
  'Lib/Unused.cs': 'namespace Lib.Events; public class Unused {}',
  'App/App.csproj': project(), 'App/Use.cs': 'namespace App; class Use { Event e; }',
  'Other/Other.csproj': project(), 'Other/Use.cs': 'namespace Other; class Use { Event e; }',
};

test('a global using in a source file holds for every file of its project and of no other', needsInstall, async () => {
  const g = await graphOf({ ...SRC, 'App/GlobalUsings.cs': 'global using Lib.Events;\nglobal using Serilog;\n' });
  assert.deepEqual(from(g, 'App/Use.cs'), ['Lib/Event.cs'], 'only the type it names');
  assert.deepEqual(from(g, 'Other/Use.cs'), []);
  assert.deepEqual(g.externals, { Serilog: ['App/GlobalUsings.cs'] }, 'the file that writes it is the user of a package');
});

test('a <Using> of the project file is a global using', needsInstall, async () => {
  const g = await graphOf({ ...SRC, 'App/App.csproj': project('<Using Include="System.Net;Lib.Events" />') });
  assert.deepEqual([from(g, 'App/Use.cs'), from(g, 'Other/Use.cs')], [['Lib/Event.cs'], []]);
});

test('a global alias reaches its type where the alias is written', needsInstall, async () => {
  const uses = { 'App/Use.cs': 'namespace App; class Use { Ev e; }', 'App/Plain.cs': 'namespace App; class Plain { }' };
  for (const more of [{ 'App/G.cs': 'global using Ev = Lib.Events.Event;' }, { 'App/App.csproj': project('<Using Include="Lib.Events.Event" Alias="Ev" />') }]) {
    const g = await graphOf({ ...SRC, ...uses, ...more });
    assert.deepEqual([from(g, 'App/Use.cs'), from(g, 'App/Plain.cs')], [['Lib/Event.cs'], []]);
  }
});

test('a global using of a library reaches no namespace around it', needsInstall, async () => {
  const g = await graphOf({ ...SRC, 'App/G.cs': 'global using Lib.Events.Outside; global using static Lib.Events.Unused;' });
  assert.deepEqual(from(g, 'App/Use.cs'), []);
});

test('an attribute is looked up as written, then with its suffix', needsInstall, async () => {
  const attr = { 'App/A.cs': 'namespace App; class MarkAttribute : System.Attribute {}' };
  const use = (text) => ({ 'App/Use.cs': `namespace App; ${text}` });
  assert.deepEqual(from(await graphOf({ ...SRC, ...attr, ...use('[Mark] class Use {}') }), 'App/Use.cs'), ['App/A.cs']);
  assert.deepEqual(from(await graphOf({ ...SRC, ...attr, ...use('class Use { [Mark(1)] int a; }') }), 'App/Use.cs'), ['App/A.cs']);
  assert.deepEqual(from(await graphOf({ ...SRC, ...attr, ...use('[MarkAttribute] class Use {}') }), 'App/Use.cs'), ['App/A.cs']);
  assert.deepEqual(from(await graphOf({ ...SRC, ...attr, 'App/M.cs': 'namespace App; class Mark : System.Attribute {}', ...use('[Mark] class Use {}') }), 'App/Use.cs'), ['App/M.cs'], 'the name as written wins');
  assert.deepEqual(from(await graphOf({ ...SRC, ...attr, ...use('class Use { Mark m; }') }), 'App/Use.cs'), [], 'only an attribute drops the suffix');
});

test('a type the file declares itself is not looked for in a using', needsInstall, async () => {
  const own = { 'App/G.cs': 'global using Lib.Events;', 'Lib/Mark.cs': 'namespace Lib.Events; public class MarkAttribute : System.Attribute {}' };
  const g = await graphOf({ ...SRC, ...own, 'App/Use.cs': 'namespace App; class Event { Event next; } class Mark : System.Attribute {} [Mark] class Use {}' });
  assert.deepEqual(from(g, 'App/Use.cs'), []);
});
