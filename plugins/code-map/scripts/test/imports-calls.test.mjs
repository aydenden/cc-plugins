import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { extractFacts } from '../lib/facts.mjs';
import { openGrammars } from '../lib/grammars.mjs';

const installed = fileURLToPath(new URL('../../node_modules', import.meta.url));
const needsInstall = fs.existsSync(`${installed}/web-tree-sitter`) ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

const importsOf = async (path, text) => {
  const { facts } = await extractFacts([{ path, text }], { grammars: await openGrammars(installed) });
  assert.equal(facts[0].extractor, 'tree-sitter');
  return facts[0].imports;
};

// Names that load a file or module in some language, called where they are ordinary functions.
const ORDINARY = [
  ['a.go', (c) => `package m\nfunc f() { ${c} }\n`, ['load(path)', 'load("p")', 'source(s)', 'use(x)', 'require(t)']],
  ['a.py', (c) => `${c}\n`, ['load(path)', 'source("s")', 'require(x)', 'use(x)']],
  ['A.java', (c) => `class A { void f() { ${c}; } }\n`, ['load(path)', 'source("s")', 'require(x)']],
  ['a.kt', (c) => `fun f() { ${c} }\n`, ['load(path)', 'require(x)', 'alias("a")']],
  ['a.c', (c) => `void f() { ${c}; }\n`, ['load(path)', 'load("p")', 'source(s)']],
  ['a.rs', (c) => `fn f() { ${c}; }\n`, ['load(path)', 'source("s")']],
  ['a.swift', (c) => `func f() { ${c} }\n`, ['load(path)', 'source("s")']],
  ['A.cs', (c) => `class A { void F() { ${c}; } }\n`, ['load(path)', 'source("s")']],
  ['A.scala', (c) => `object A { def f() = { ${c} } }\n`, ['load(path)', 'require(x)']],
  ['a.php', (c) => `<?php\n${c};\n`, ['load($p)', 'load("p")', 'source("s")']],
  ['build.gradle', (c) => `${c}\n`, ['alias(libs.plugins.x)', 'source(s)']],
  ['a.rb', (c) => `${c}\n`, ['source "https://rubygems.org"', 'use(Rack)', 'library("l")']],
  ['a.lua', (c) => `${c}\n`, ['load(chunk)', 'use("x")', 'source("s")']],
  ['a.sh', (c) => `${c}\n`, ['load x', 'alias ll="ls"', 'use x', 'require x']],
];

for (const [file, wrap, calls] of ORDINARY) {
  test(`${file}: another language's import function is an ordinary call`, needsInstall, async () => {
    for (const call of calls) assert.deepEqual(await importsOf(file, wrap(call)), [], call);
  });
}

// Languages whose own import is a function call.
const IMPORTS = [
  ['a.rb', "require 'x'\nrequire_relative 'y'\nload 'z.rb'\n", ['x', 'path:y', 'path:z.rb']],
  ['a.lua', "require('a.b')\ndofile('c.lua')\n", ['a.b', 'path:c.lua']],
  ['a.r', 'library(x)\nrequire(y)\nsource("z.R")\n', ['x', 'y', 'path:z.R']],
  ['a.sh', 'source ./a.sh\n. ./b.sh\n', ['path:./a.sh', 'path:./b.sh']],
  ['a.groovy', "load 'x.groovy'\n", ['path:x.groovy']],
];

for (const [file, text, imports] of IMPORTS) {
  test(`${file}: the language's own import calls are read`, needsInstall, async () => {
    assert.deepEqual(await importsOf(file, text), imports);
  });
}
