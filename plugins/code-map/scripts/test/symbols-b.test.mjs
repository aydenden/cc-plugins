import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { extractFacts } from '../lib/facts.mjs';
import { openGrammars } from '../lib/grammars.mjs';
import { assertGap } from './known-gaps.mjs';

const installed = fileURLToPath(new URL('../../node_modules', import.meta.url));
const needsInstall = fs.existsSync(`${installed}/web-tree-sitter`) ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

async function factOf(path, lines) {
  const grammars = await openGrammars(installed);
  const { facts } = await extractFacts([{ path, text: lines.join('\n') }], { grammars });
  return facts[0];
}
const sorted = (xs) => [...xs].sort();
const defsOf = (f) => sorted(f.defs.map((d) => `${d.kind}:${d.name}`));

/** Asserts the declared names, the names the code mentions, and that string/comment words never count. */
function check(f, defs, refs) {
  assertGap(`defs:${f.path}`, { expected: defs, actual: defsOf(f), refs: f.refs, mustHave: refs, mustLack: ['ghost', 'phantom'] });
}

test('Scala declares classes, traits, objects, enums, aliases, defs and top-level vals', needsInstall, async () => {
  const f = await factOf('src/Shape.scala', [
    'package demo',
    'import a.b.Loader',
    '// ghost',
    'class Shape(val sides: Int) extends Base {',
    '  def area(x: Int): Int = render(x)',
    '  val inner = 1',
    '}',
    'trait Drawable',
    'object Util { def make(): Shape = new Shape(3) }',
    'enum Color { case Red }',
    'type Alias = Loader',
    'val scale = 2',
    'def top(a: Int) = a',
    'val msg = "phantom"',
  ]);
  check(f, [
    'type:Shape', 'function:area', 'type:Drawable', 'type:Util', 'function:make', 'type:Color', 'type:Alias',
    'var:scale', 'function:top', 'var:msg',
  ], ['Base', 'render', 'Loader']);
});

test('Groovy declares classes, interfaces, methods and script-level defs', needsInstall, async () => {
  const f = await factOf('build.gradle', [
    'package demo',
    'import a.b.Loader',
    '// ghost',
    'class Shape extends Base {',
    '  int sides = 3',
    '  def area(int x) { return x + render(x) }',
    '  static int make() { 1 }',
    '}',
    'interface Drawable { void draw() }',
    'def scale = 2',
    'def top(a) { a }',
    'String msg = "phantom"',
  ]);
  check(f, [
    'type:Shape', 'function:area', 'function:make', 'type:Drawable', 'function:draw', 'var:scale', 'function:top', 'var:msg',
  ], ['Base', 'render']);
});

test('PHP declares classes, interfaces, traits, enums, functions and top-level constants', needsInstall, async () => {
  const f = await factOf('src/Shape.php', [
    '<?php',
    'namespace Demo;',
    'use A\\B\\Loader;',
    '// ghost',
    'class Shape extends Base {',
    '  const SIDES = 3;',
    '  public $inner = 1;',
    '  public function area($x) { return render($x); }',
    '}',
    'interface Drawable { public function draw(); }',
    'trait Walker { function walk() {} }',
    'enum Color { case Red; }',
    'function top($a) { return $a; }',
    'const SCALE = 2;',
    '$msg = "phantom";',
    "$alt = 'phantom';",
  ]);
  check(f, [
    'type:Shape', 'function:area', 'type:Drawable', 'function:draw', 'type:Walker', 'function:walk', 'type:Color',
    'function:top', 'var:SCALE',
  ], ['Base', 'render', 'Loader']);
});

test('Ruby declares classes, methods and top-level constants but not modules', needsInstall, async () => {
  const f = await factOf('lib/shape.rb', [
    "require 'a/b'",
    '# ghost',
    'module Demo',
    '  class Shape < Base',
    '    SIDES = 3',
    '    def area(x)',
    '      render(x)',
    '    end',
    '    def self.make',
    '      1',
    '    end',
    '  end',
    'end',
    'class Drawable; end',
    'SCALE = 2',
    'def top(a)',
    '  a',
    'end',
    'msg = "phantom"',
  ]);
  check(f, ['type:Shape', 'function:area', 'function:make', 'type:Drawable', 'var:SCALE', 'function:top'], ['Base', 'render', 'Demo']);
});

test('Lua declares functions by their last name segment and top-level assignments', needsInstall, async () => {
  const f = await factOf('src/shape.lua', [
    'local loader = require("a.b")',
    '-- ghost',
    'local M = {}',
    'local scale = 2',
    'LIMIT = 3',
    'function M.f(x) return render(x) end',
    'function M:g(y) return y end',
    'function top(a) return a end',
    'local function inner(b) return b end',
    'local msg = "phantom"',
    'return M',
  ]);
  check(f, [
    'var:loader', 'var:M', 'var:scale', 'var:LIMIT', 'function:f', 'function:g', 'function:top', 'function:inner', 'var:msg',
  ], ['render', 'loader', 'M']);
});

test('Perl declares subs, file-level scalars and use constant names', needsInstall, async () => {
  const f = await factOf('lib/Demo/Shape.pm', [
    'package Demo::Shape;',
    'use Loader::Thing;',
    '# ghost',
    'our $scale = 2;',
    'use constant LIMIT => 3;',
    'sub area { my ($x) = @_; return render($x); }',
    'sub top { 1 }',
    "my $msg = 'phantom';",
    '1;',
  ]);
  check(f, ['var:scale', 'var:LIMIT', 'function:area', 'function:top', 'var:msg'], ['render', 'x', 'scale']);
});

test('R declares functions bound with <- or = and top-level values', needsInstall, async () => {
  const f = await factOf('R/shape.r', [
    'library(loader)',
    '# ghost',
    'scale <- 2',
    'area = function(x) render(x)',
    'top <- function(a) {',
    '  inner <- 1',
    '  a',
    '}',
    'msg <- "phantom"',
  ]);
  check(f, ['var:scale', 'function:area', 'function:top', 'var:msg'], ['render', 'loader', 'inner']);
});

test('Julia declares structs, abstract types, functions, macros and top-level bindings', needsInstall, async () => {
  const f = await factOf('src/shape.jl', [
    'using Loader',
    '# ghost',
    'module Inner',
    'end',
    'struct Shape',
    '  sides::Int',
    'end',
    'mutable struct Mut',
    '  a',
    'end',
    'abstract type Animal end',
    'primitive type Byte 8 end',
    'const SCALE = 2',
    'limit = 3',
    'function area(x)',
    '  render(x)',
    'end',
    'top(a) = a + 1',
    'function Base.show(io, s) end',
    'macro mk(x) end',
    'msg = "phantom"',
  ]);
  check(f, [
    'type:Shape', 'type:Mut', 'type:Animal', 'type:Byte', 'var:SCALE', 'var:limit', 'function:area', 'function:top',
    'function:show', 'function:mk', 'var:msg',
  ], ['render', 'Loader', 'Base']);
});

test('Haskell declares data, newtype, type, class, functions and top-level bindings', needsInstall, async () => {
  const f = await factOf('src/Shape.hs', [
    'module Demo where',
    'import Loader',
    '-- ghost',
    'data Shape = Circle Int | Square deriving Show',
    'newtype Wrap = Wrap Int',
    'type Alias = Int',
    'class Drawable a where',
    '  draw :: a -> String',
    '  render :: a -> Int',
    'area :: Int -> Int',
    'area x = helper x',
    'top = 5',
    'scale :: Int',
    'scale = 2',
    'msg = "phantom"',
  ]);
  check(f, [
    'type:Shape', 'type:Wrap', 'type:Alias', 'type:Drawable', 'function:draw', 'function:render', 'function:area',
    'var:top', 'var:scale', 'var:msg',
  ], ['Circle', 'helper', 'Int']);
});

test('OCaml declares types, classes, functions with parameters and top-level values', needsInstall, async () => {
  const f = await factOf('src/shape.ml', [
    'open Loader',
    '(* ghost *)',
    'type shape = Circle of int | Square',
    "type 'a box = { v : 'a }",
    'module Inner = struct let z = 1 end',
    'let scale = 2',
    'let area x = render x',
    'let rec loop n = loop n',
    'let top () = 1',
    'let msg = "phantom"',
    'class point = object end',
  ]);
  check(f, [
    'type:shape', 'type:box', 'var:scale', 'function:area', 'function:loop', 'function:top', 'var:msg', 'type:point',
  ], ['render', 'Loader', 'Circle']);
});

test('OCaml interfaces declare types and val specifications', needsInstall, async () => {
  const f = await factOf('src/shape.mli', [
    'open Loader',
    '(* ghost *)',
    'type shape = Circle of int | Square',
    "type 'a box",
    'val area : int -> int',
    'val scale : int',
    'val render : shape -> Loader.t',
    'module Inner : sig val z : int end',
    'val msg : string (* phantom *)',
  ]);
  check(f, ['type:shape', 'type:box', 'function:area', 'var:scale', 'function:render', 'var:msg'], ['Loader', 'Circle', 'shape']);
});
