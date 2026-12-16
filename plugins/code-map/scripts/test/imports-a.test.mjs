import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { extractFacts } from '../lib/facts.mjs';
import { openGrammars } from '../lib/grammars.mjs';
import { assertGap } from './known-gaps.mjs';
import { grammarOf } from '../lib/packs.mjs';

const installed = fileURLToPath(new URL('../../node_modules', import.meta.url));
const needsInstall = fs.existsSync(`${installed}/web-tree-sitter`) ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

// Each case: file, source lines, imports in source order, modules the file declares.
const CASES = [
  ['src/A.scala', [
    'package a.b',
    'import x.y.C',
    'import x.y._',
    'import x.z.*',
    'import u.v.{C, D => E}',
    '// import x.comment.Y',
    'object O { val s = "import x.str.Z" }',
  ], ['x.y.C', 'x.y._', 'x.z.*', 'u.v.C', 'u.v.D'], ['a.b']],
  ['build.gradle', [
    'package a.b',
    'import a.b.C',
    'import static a.b.C.m',
    'import a.b.*',
    'import a.b.D as E',
    '// import x.comment.Y',
    'def s = "import x.str.Z"',
  ], ['a.b.C', 'a.b.C.m', 'a.b.*', 'a.b.D'], ['a.b']],
  ['src/a.php', [
    '<?php',
    'namespace A\\B;',
    'use A\\B\\C;',
    'use \\X\\Y;',
    'use A\\B\\C as D;',
    'use A\\B\\{C, D as E};',
    'use function A\\f;',
    "require 'lib/a.php';",
    'require_once "b.php";',
    "include_once('d.php');",
    "require $dir . '/e.php';",
    'require "x$y.php";',
    '// use Comment\\Foo;',
    "$s = 'use Str\\Foo;';",
  ], ['A\\B\\C', 'X\\Y', 'A\\B\\D','A\\f', 'path:lib/a.php', 'path:b.php', 'path:d.php'], ['A\\B']],
  ['src/b.php', ['<?php', 'namespace C\\D { }', "$s = 'x';"], [], ['C\\D']],
  ['lib/a.rb', [
    "require 'x/y'",
    'require "json"',
    "require_relative 'x'",
    "load 'x.rb'",
    'require "a#{b}"',
    "foo.require 'nope'",
    "require File.join('a', 'b')",
    "# require 'comment'",
    's = "require \'str\'"',
  ], ['x/y', 'json', 'path:x', 'path:x.rb']],
  ['init.lua', [
    "local a = require('a.b')",
    'local b = require "c.d"',
    "local c = require 'e.f'",
    'local d = require(name)',
    "local e = obj.require('no')",
    "-- require('comment')",
    'local s = "require(\'str\')"',
  ], ['a.b', 'c.d', 'e.f']],
  ['lib/A/B.pm', [
    'package A::B;',
    'use strict;',
    'use A::C;',
    'use A::D qw(x y);',
    'require A::E;',
    'use 5.010;',
    'use v5.36;',
    '# use Comment::X;',
    'my $s = "use Str::X;";',
  ], ['strict', 'A::C', 'A::D', 'A::E'], ['A::B']],
  ['analysis.r', [
    'library(x)',
    'library("y")',
    'require(z)',
    'requireNamespace("w")',
    'source("f.R")',
    'obj$library(no)',
    '# library(comment)',
    's <- "library(str)"',
  ], ['x', 'y', 'z', 'w', 'path:f.R']],
  ['src/A.jl', [
    'module A',
    'using B',
    'using C.D',
    'import E.F: f',
    'using G: g',
    'using H, I',
    'include("x.jl")',
    'end',
    'baremodule M',
    'end',
    '# using Comment',
    's = "using Str"',
  ], ['B', 'C.D', 'E.F', 'G', 'H', 'I', 'path:x.jl'], ['A', 'M']],
  ['api/v1.proto', [
    'syntax = "proto3";',
    'import "a/b.proto";',
    'import public "x.proto";',
    '// import "comment.proto";',
  ], ['a/b.proto', 'x.proto']],
];

for (const [file, lines, imports, modules = []] of CASES) {
  test(`${grammarOf(file)} imports: ${file}`, needsInstall, async () => {
    const grammars = await openGrammars(installed);
    const { facts } = await extractFacts([{ path: file, text: `${lines.join('\n')}\n` }], { grammars });
    assert.equal(facts[0].extractor, 'tree-sitter');
    assertGap(`imports:${file}`, { expected: [...imports, ...modules.map((m) => `module:${m}`)], actual: [...facts[0].imports, ...facts[0].modules.map((m) => `module:${m}`)] });
  });
}
