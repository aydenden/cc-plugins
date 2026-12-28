// Where a name written in a JavaScript or TypeScript file is declared.
import assert from 'node:assert/strict';
import test from 'node:test';

import { extractFacts } from '../lib/facts.mjs';
import { openGrammars } from '../lib/grammars.mjs';
import { declarationFinder } from '../lib/names.mjs';

const grammars = await openGrammars();
const needsInstall = grammars ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

/** `declared` over files given as path → source, where `./x` is x.ts beside it and anything else a package. */
async function finder(files) {
  const { facts } = await extractFacts(Object.entries(files).map(([path, text]) => ({ path, text })), { grammars, forGraph: true });
  return declarationFinder(facts, (_, spec) => (spec.startsWith('./') && files[`${spec.slice(2)}.ts`] !== undefined ? [`${spec.slice(2)}.ts`] : []));
}

const DEF = "export const load = 1;\nexport default function start() {}\nexport class Tokens { static Repo = 'r'; }";

test('an import is followed to the declaration, whatever name the file gives it; members after it are kept', needsInstall, async () => {
  const declared = await finder({
    'def.ts': DEF,
    'use.ts': "import begin, { load, load as l, Tokens as T } from './def';\nimport * as A from './def';\nconst own = 1;",
  });
  const load = { file: 'def.ts', name: 'load' };
  assert.deepEqual(declared('use.ts', 'load'), load);
  assert.deepEqual(declared('use.ts', 'l'), load);
  assert.deepEqual(declared('use.ts', 'A.load'), load);
  assert.deepEqual(declared('use.ts', 'A.load.fulfilled'), { file: 'def.ts', name: 'load.fulfilled' });
  assert.deepEqual(declared('use.ts', 'T.Repo'), { file: 'def.ts', name: 'Tokens.Repo' });
  assert.deepEqual(declared('use.ts', 'own.x'), { file: 'use.ts', name: 'own.x' });
});

test('modules that pass a name on are looked through, renamed on the way or not', needsInstall, async () => {
  const declared = await finder({
    'def.ts': DEF,
    'all.ts': "export * from './def';", 'some.ts': "export { load as fetchAll } from './all';",
    'use.ts': "import { fetchAll as f } from './some';",
  });
  assert.deepEqual(declared('use.ts', 'f'), { file: 'def.ts', name: 'load' });
});

test('a module passed on as one name is looked into', needsInstall, async () => {
  const declared = await finder({
    'def.ts': DEF,
    'all.ts': "export * as ns from './def';",
    'named.ts': "import * as Inner from './def';\nexport { Inner as Outer };",
    'deep.ts': "export * as far from './all';",
    'use.ts': "import { ns } from './all';\nimport { Outer as O } from './named';\nimport * as D from './deep';",
  });
  const load = { file: 'def.ts', name: 'load' };
  for (const ref of ['ns.load', 'O.load', 'D.far.ns.load']) assert.deepEqual(declared('use.ts', ref), load, ref);
  assert.deepEqual(declared('use.ts', 'O.load.fulfilled'), { file: 'def.ts', name: 'load.fulfilled' });
  for (const ref of ['ns', 'O', 'D.far', 'ns.gone']) assert.equal(declared('use.ts', ref), null, ref);
});

test('a package is outside; a file that does not say, or a circle of files, gives null', needsInstall, async () => {
  const declared = await finder({
    'a.ts': "export * from './b';", 'b.ts': "export * from './a';",
    'use.ts': "import { of as just } from 'rxjs';\nimport { gone } from './missing';\nimport { round } from './a';",
  });
  assert.deepEqual(declared('use.ts', 'just'), { outside: true, name: 'of', from: 'rxjs' });
  for (const name of ['gone', 'round', 'nowhere']) assert.equal(declared('use.ts', name), null, name);
  assert.equal(declared('no-such.ts', 'x'), null);
});
