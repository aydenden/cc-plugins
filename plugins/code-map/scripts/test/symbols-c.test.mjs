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

/** Asserts the declared symbols exactly, the names that must be mentioned, and that string/comment-only names are not. */
function check(f, defs, refs, hidden = ['in_string', 'in_comment']) {
  assertGap(`defs:${f.path}`, { expected: defs, actual: f.defs.map((d) => `${d.kind}:${d.name}`), refs: f.refs, mustHave: refs, mustLack: hidden });
}

test('Elixir declares functions and macros, not the module', needsInstall, async () => {
  const f = await factOf('lib/a.ex', [
    'defmodule Foo.Bar do',
    '  @attr 1',
    '  # in_comment',
    '  def run(x), do: helper(x)',
    '  defp helper(y) when y > 0, do: y',
    '  defmacro mk(z), do: z',
    '  def noargs, do: "in_string"',
    '  def go do',
    '    :ok',
    '  end',
    'end',
  ]);
  check(f, ['function:run', 'function:helper', 'function:mk', 'function:noargs', 'function:go'], ['helper', 'x', 'Foo.Bar']);
});

test('Erlang declares records, types and each function once', needsInstall, async () => {
  const f = await factOf('src/a.erl', [
    '-module(foo).',
    '-record(point, {x, y}).',
    '-type shape() :: circle | square.',
    '-opaque secret() :: integer().',
    '%% in_comment',
    'run(X) -> helper(X), "in_string", lists:map(fun f/1, []).',
    'run(X, Y) -> X + Y.',
    'helper(Z) -> Z.',
  ]);
  check(f, ['type:point', 'type:shape', 'type:secret', 'function:run', 'function:helper'], ['helper', 'lists', 'map', 'X']);
});

test('Elm declares types, functions and top-level constants', needsInstall, async () => {
  const f = await factOf('src/Main.elm', [
    'module Main exposing (..)',
    '',
    'type Shape = Circle | Square',
    '',
    'type alias Point = { x : Int, y : Int }',
    '',
    '-- in_comment',
    'scale : Int',
    'scale = 2',
    '',
    'draw : Shape -> String',
    'draw s = String.append "in_string" (helper s)',
    '',
    'helper s = "x"',
  ]);
  check(f, ['type:Shape', 'type:Point', 'var:scale', 'function:draw', 'function:helper'], ['helper', 'String', 'append']);
});

test('Gleam declares types, constants and functions', needsInstall, async () => {
  const f = await factOf('src/a.gleam', [
    'import gleam/io',
    '',
    'pub type Shape {',
    '  Circle(r: Int)',
    '  Square',
    '}',
    '',
    'pub type Alias = Int',
    '',
    'pub opaque type Secret { Secret(v: Int) }',
    '',
    'pub const scale = 2',
    '',
    '// in_comment',
    'pub fn draw(s: Shape) -> String {',
    '  io.println("in_string")',
    '  helper(s)',
    '}',
    '',
    'fn helper(s) { s }',
  ]);
  check(f, ['type:Shape', 'type:Alias', 'type:Secret', 'var:scale', 'function:draw', 'function:helper'], ['helper', 'io', 'Shape']);
});

test('Clojure declares defn, defrecord and def forms', needsInstall, async () => {
  const f = await factOf('src/a.clj', [
    '(ns foo.bar)',
    '(def scale 2)',
    '(defn draw [s] (helper s) "in_string")',
    '(defn- helper [s] s)',
    '(defmacro mk [z] z)',
    '(defrecord Pt [x y])',
    ';; in_comment',
    '(def ^:private hidden 1)',
  ]);
  check(f, ['var:scale', 'var:hidden', 'function:draw', 'function:helper', 'function:mk', 'type:Pt'], ['helper', 's']);
});

test('Zig declares struct/enum/union types, top-level values and functions', needsInstall, async () => {
  const f = await factOf('src/a.zig', [
    'const std = @import("std");',
    'const Point = struct { x: i32, y: i32 };',
    'const Color = enum { red, green };',
    'const U = union(enum) { a: i32 };',
    'pub const scale = 2;',
    'var counter: u32 = 0;',
    '// in_comment',
    'pub fn draw(p: Point) void {',
    '    const local = helper(p);',
    '    std.debug.print("in_string", .{});',
    '}',
    'fn helper(p: Point) i32 { return p.x; }',
  ]);
  check(f, ['type:Point', 'type:Color', 'type:U', 'var:scale', 'var:counter', 'function:draw', 'function:helper'], ['helper', 'std', 'print']);
});

test('Nim declares types, top-level bindings and routines', needsInstall, async () => {
  const f = await factOf('src/a.nim', [
    'import os',
    'type',
    '  Shape = object',
    '    x: int',
    '  Color = enum',
    '    red, green',
    '  Alias = int',
    'const scale = 2',
    'let limit = 3',
    'var counter = 0',
    '# in_comment',
    'proc draw(s: Shape): string =',
    '  echo "in_string"',
    '  helper(s)',
    'func helper(s: Shape): string = "x"',
    'method m(s: Shape) = discard',
    'template tpl(x: int) = discard',
    'macro mac(x: int) = discard',
  ]);
  check(f, [
    'type:Shape', 'type:Color', 'type:Alias', 'var:scale', 'var:limit', 'var:counter',
    'function:draw', 'function:helper', 'function:m', 'function:tpl', 'function:mac',
  ], ['helper', 'echo']);
});

test('D declares aggregates, aliases, functions and top-level variables', needsInstall, async () => {
  const f = await factOf('src/a.d', [
    'module foo;',
    'import std.stdio;',
    'class Foo { void method() {} }',
    'struct Pt { int x; }',
    'interface Drawable { void draw(); }',
    'enum Color { red, green }',
    'union U { int a; }',
    'alias MyInt = int;',
    'immutable int scale = 2;',
    '// in_comment',
    'int helper(int a) { return a; }',
    'void run() { writeln("in_string"); helper(1); }',
    'auto infer(int a) { return a; }',
  ]);
  check(f, [
    'type:Foo', 'type:Pt', 'type:Drawable', 'type:Color', 'type:U', 'type:MyInt',
    'var:scale', 'function:method', 'function:draw', 'function:helper', 'function:run', 'function:infer',
  ], ['helper', 'writeln']);
});

test('Bash declares functions and top-level assignments', needsInstall, async () => {
  const f = await factOf('bin/a.sh', [
    '#!/bin/bash',
    '# in_comment',
    'scale=2',
    'helper() {',
    '  echo "in_string"',
    '  local x=1',
    '}',
    'function run {',
    '  helper',
    '  ls $scale',
    '}',
    'run',
  ]);
  check(f, ['var:scale', 'function:helper', 'function:run'], ['helper', 'run', 'ls', 'scale']);
});

test('PowerShell declares classes, enums, functions and methods', needsInstall, async () => {
  const f = await factOf('tools/a.ps1', [
    'class Shape { [int]$x; [void] Draw() { Write-Host "in_string" } }',
    'enum Color { Red; Green }',
    '# in_comment',
    'function Get-Thing {',
    '  param($p)',
    '  Helper-Call $p',
    '}',
    'function Helper-Call { }',
  ]);
  check(f, ['type:Shape', 'type:Color', 'function:Draw', 'function:Get-Thing', 'function:Helper-Call'], ['Helper-Call', 'Write-Host']);
});

test('Solidity declares contracts, structs, enums and functions', needsInstall, async () => {
  const f = await factOf('contracts/a.sol', [
    'pragma solidity ^0.8.0;',
    'uint constant LIMIT = 1;',
    'interface IFoo { function ping() external; }',
    'library Lib { function add(uint a) internal pure returns (uint) { return a; } }',
    'contract Foo is IFoo {',
    '  struct Pt { uint x; }',
    '  enum Color { Red, Green }',
    '  modifier onlyOwner() { _; }',
    '  // in_comment',
    '  function ping() external { emit Done("in_string"); helper(1); }',
    '  function helper(uint a) internal returns (uint) { return a; }',
    '  event Done(string m);',
    '}',
  ]);
  check(f, [
    'type:IFoo', 'type:Lib', 'type:Foo', 'type:Pt', 'type:Color',
    'var:LIMIT', 'function:ping', 'function:add', 'function:onlyOwner', 'function:helper',
  ], ['helper', 'Done', 'IFoo']);
});

test('Protobuf declares messages, enums, services and rpcs', needsInstall, async () => {
  const f = await factOf('api/a.proto', [
    'syntax = "proto3";',
    'package foo.bar;',
    'import "other.proto";',
    '// in_comment',
    'message Req { string name = 1; Other o = 2; message Inner { int32 v = 1; } }',
    'enum Color { RED = 0; GREEN = 1; }',
    'service Svc {',
    '  rpc Get(Req) returns (Resp);',
    '}',
    'message Resp { string s = 1 [default = "in_string"]; }',
  ]);
  check(f, ['type:Req', 'type:Inner', 'type:Color', 'type:Svc', 'type:Resp', 'function:Get'], ['Other', 'Req', 'Resp']);
});
