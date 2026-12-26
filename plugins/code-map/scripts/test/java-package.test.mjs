// Java names types of its own package and of a wildcard import without saying which file: the graph finds
// them by the names a file writes, in the order the language looks them up.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { extractFacts } from '../lib/facts.mjs';
import { openGrammars } from '../lib/grammars.mjs';
import { buildGraph, makeContext } from '../lib/graph.mjs';

const installed = fileURLToPath(new URL('../../node_modules', import.meta.url));
const needsInstall = fs.existsSync(`${installed}/web-tree-sitter`) ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

/** The files each file reaches, for sources given as path → text. */
async function targets(sources, { grammars = true } = {}) {
  const facts = await extractFacts(Object.entries(sources).map(([path, text]) => ({ path, text })), { grammars: grammars ? await openGrammars() : null, forGraph: true });
  const out = {};
  for (const e of buildGraph(facts, makeContext(Object.keys(sources))).edges) (out[e.from] ??= []).push(e.to);
  for (const tos of Object.values(out)) tos.sort();
  return out;
}

const LIB = {
  'p/Pet.java': 'package p; public class Pet {}', 'p/Unused.java': 'package p; public class Unused {}',
  'q/Pet.java': 'package q; public class Pet {}', 'q/Cat.java': 'package q; public class Cat {}', 'q/Dog.java': 'package q; public class Dog {}',
  'p/sub/Deep.java': 'package p.sub; public class Deep {}',
};
const from = async (text, more = {}) => (await targets({ ...LIB, ...more, 'p/A.java': text }))['p/A.java'] ?? [];

test('a type of the same package is reached by its name, an unnamed one is not', needsInstall, async () => {
  assert.deepEqual(await from('package p; class A extends Pet { }'), ['p/Pet.java']);
  assert.deepEqual(await from('package p; class A { Object x = Pet.of(1); }'), ['p/Pet.java']);
});

test('a wildcard import reaches only the types the file names', needsInstall, async () => {
  assert.deepEqual(await from('package p; import q.*; class A { Cat c; }'), ['q/Cat.java']);
});

test('one name in several places: an import first, then the package, then a wildcard', needsInstall, async () => {
  assert.deepEqual(await from('package p; import q.Pet; class A { Pet a; }'), ['q/Pet.java']);
  assert.deepEqual(await from('package p; import q.*; class A { Pet a; }'), ['p/Pet.java']);
  assert.deepEqual(await from('package p; import org.other.Pet; class A { Pet a; }'), []);
  assert.deepEqual(await from('package p; class A { class Pet {} Pet a; }'), [], 'a type of the file itself');
});

test('a package does not see the ones inside or around it', needsInstall, async () => {
  assert.deepEqual(await from('package p; class A { Deep d; }'), []);
  assert.deepEqual((await targets({ ...LIB, 'p/sub/B.java': 'package p.sub; class B { Pet p; }' }))['p/sub/B.java'], undefined);
});

test('a package spread over source roots is one package, and of two files with one name the nearest is meant', needsInstall, async () => {
  const src = { 'm/main/p/Pet.java': 'package p; class Pet {}', 'n/main/p/Pet.java': 'package p; class Pet {}', 'n/test/p/PetTest.java': 'package p; class PetTest { Pet a; }' };
  assert.deepEqual((await targets(src))['n/test/p/PetTest.java'], ['n/main/p/Pet.java']);
});

test('a static wildcard reaches the class it names', needsInstall, async () => {
  assert.deepEqual(await from('package p; import static q.Cat.*; class A { int x = MAX; }'), ['q/Cat.java']);
});

test('Kotlin keeps every file of a wildcard: it also brings in functions, which are no types', needsInstall, async () => {
  const got = await targets({ 'q/a.kt': 'package q\nfun hello() {}\n', 'q/B.kt': 'package q\nclass B\n', 'p/A.kt': 'package p\nimport q.*\nfun f() { hello() }\n' });
  assert.deepEqual(got['p/A.kt'], ['q/B.kt', 'q/a.kt']);
  const java = await targets({ 'p/B.kt': 'package p\nclass B\n', 'p/A.java': 'package p; class A { B b; }' });
  assert.deepEqual(java['p/A.java'], ['p/B.kt'], 'a Java file sees the Kotlin types of its package');
});

test('without a grammar a wildcard keeps all its files', async () => {
  const got = await targets({ ...LIB, 'p/A.java': 'package p;\nimport q.*;\nclass A { Cat c; }' }, { grammars: false });
  assert.deepEqual(got['p/A.java'], ['q/Cat.java', 'q/Dog.java', 'q/Pet.java']);
});

test('a name after a dot is a member of what stands before it, not a type of the package', needsInstall, async () => {
  assert.deepEqual(await from('package p; class A { Object x = q.Cat.Pet; Other.Pet y; Object z = new Other.Pet(); }'), []);
  assert.deepEqual(await from('package p; class A { Pet.Inner y; Object z = Pet.KEY; }'), ['p/Pet.java']);
});

test('an import of a class two modules declare reaches the nearest one', needsInstall, async () => {
  const src = { 'm/test/q/Fake.java': 'package q; class Fake {}', 'n/test/q/Fake.java': 'package q; class Fake {}' };
  for (const line of ['import q.Fake;', 'import static q.Fake.make;', 'import static q.Fake.*;']) {
    assert.deepEqual((await targets({ ...src, 'n/test/p/T.java': `package p; ${line} class T { Fake a; }` }))['n/test/p/T.java'], ['n/test/q/Fake.java'], line);
  }
});
