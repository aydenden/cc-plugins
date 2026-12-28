// EF Core writes the whole model again into every migration. The graph needs what the file declares and
// imports, not that copy, which is most of the C# of a repository with a long history.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { extractFacts } from '../lib/facts.mjs';
import { openGrammars } from '../lib/grammars.mjs';

const installed = fileURLToPath(new URL('../../node_modules', import.meta.url));
const needsInstall = fs.existsSync(`${installed}/web-tree-sitter`) ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

const migration = (method = 'BuildTargetModel') => [
  'using App.Data;',
  'namespace App.Migrations',
  '{',
  '    [DbContext(typeof(AppDb))]',
  '    partial class First',
  '    {',
  `        protected override void ${method}(ModelBuilder modelBuilder)`,
  '        {',
  '#pragma warning disable 612, 618',
  '            modelBuilder.Entity("App.User", b =>',
  '                {',
  '                    b.Property<string>("Note").HasDefaultValue("}");',
  '                    b.Kept<InTheModel>();',
  '                });',
  '#pragma warning restore 612, 618',
  '        }',
  '    }',
  '    class After { }',
  '}',
];

/** What was read of one file, and the text the parser was given. */
async function read(path, lines, { eol = '\n', forGraph = true } = {}) {
  const grammars = await openGrammars(installed);
  const parsed = [];
  const spy = { has: (g) => grammars.has(g), injections: (g) => grammars.injections?.(g), parse: (g, text) => { parsed.push(text); return grammars.parse(g, text); } };
  const { facts: [fact] } = await extractFacts([{ path, text: lines.join(eol) }], { grammars: spy, forGraph });
  return { fact, text: parsed[0] };
}
const MODEL = /InTheModel/;

for (const [path, method] of [['Migrations/1_First.Designer.cs', 'BuildTargetModel'], ['Migrations/AppDbModelSnapshot.cs', 'BuildModel']]) {
  for (const [name, eol] of [['LF', '\n'], ['CRLF', '\r\n']]) {
    test(`${path} with ${name} is read without its model, everything else on its own line`, needsInstall, async () => {
      const { fact, text } = await read(path, migration(method), { eol });
      assert.doesNotMatch(text, MODEL);
      assert.deepEqual(fact.imports, ['App.Data']);
      assert.deepEqual(fact.modules, ['App.Migrations']);
      assert.deepEqual(fact.defs.map((d) => d.name).sort(), ['After', 'BuildModel', 'BuildTargetModel', 'First'].filter((n) => !/^Build/.test(n) || n === method));
      assert.deepEqual(fact.di.types.map((t) => [t.name, t.line]), [['First', 4], ['After', 18]]);
    });
  }
}

test('a search for a name still reads the model', needsInstall, async () => {
  const { fact } = await read('Migrations/1_First.Designer.cs', migration(), { forGraph: false });
  assert.ok(fact.refs.includes('InTheModel'));
});

test('a file that is not EF\'s, or not of the shape EF writes, is read whole', needsInstall, async () => {
  assert.match((await read('Data/First.cs', migration())).text, MODEL);
  assert.match((await read('Forms/Main.Designer.cs', migration('InitializeComponent'))).text, MODEL);
  const oneLine = ['class First { protected override void BuildModel(ModelBuilder modelBuilder) { b.Kept<InTheModel>(); } }'];
  assert.match((await read('Migrations/AppDbModelSnapshot.cs', oneLine)).text, MODEL);
});
