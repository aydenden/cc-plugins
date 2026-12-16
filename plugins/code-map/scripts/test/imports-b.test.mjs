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

// Expected values are written from each language's syntax. Comment and string lines that look like
// imports are part of every snippet and must not appear in the result.
const CASES = [
  ['src/A.hs', [
    'module A.B where',
    'import Data.Map',
    'import qualified Data.Map as M',
    'import Data.List (sort)',
    'import "pkg" A.B',
    '-- import Nope.Comment',
    'x = "import Nope.Str"',
  ], ['Data.Map', 'Data.List', 'A.B'], ['A.B']],
  ['src/B.hs', ['module A.B (f) where', 'import Data.Char (toUpper)'], ['Data.Char'], ['A.B']],
  ['src/a.ml', [
    'open M',
    'open M.N',
    'include Inc',
    'module X = Alias.N',
    'module Y = struct let a = Q.f 1 end',
    'let b = List.map Foo.Bar.baz xs',
    'let c : Mt.t = Cn.Ctor 1',
    '(* open Nope *)',
    'let s = "open Nope.Str"',
  ], ['M', 'Inc', 'Alias', 'Q', 'List', 'Foo', 'Mt', 'Cn']],
  ['src/a.mli', [
    'open M',
    'module X = Alias.N',
    'module Y : sig val a : Q.t end',
    'val b : Foo.Bar.t -> int',
    '(* open Nope *)',
  ], ['M', 'Alias', 'Q', 'Foo']],
  ['lib/a.ex', [
    'defmodule A.B do',
    '  alias A.B',
    '  alias A.B, as: C',
    '  import A.Imp',
    '  require A.Req',
    '  use A.Use',
    '  alias A.{B1, C1}',
    '  # alias Nope.Comment',
    '  x = "alias Nope.Str"',
    '  Foo.bar()',
    'end',
  ], ['A.B', 'A.Imp', 'A.Req', 'A.Use', 'A.B1', 'A.C1'], ['A.B']],
  ['src/a.erl', [
    '-module(my_mod).',
    '-include("x.hrl").',
    '-include_lib("app/include/y.hrl").',
    '-behaviour(gen_server).',
    '-behavior(gen_event).',
    '-import(lists, [map/2]).',
    '% -include("nope.hrl").',
    'f(X) -> other:run(X), Mod:call(X), lists:map(fun(Y) -> Y end, X), "nope:str".',
  ], ['path:x.hrl', 'path:app/include/y.hrl', 'gen_server', 'gen_event', 'lists', 'other'], ['my_mod']],
  ['src/a.hrl', ['-include("y.hrl").'], ['path:y.hrl']],
  ['src/A.elm', [
    'port module A.B exposing (..)',
    'import A.B',
    'import A.C as C exposing (..)',
    'import Html.Attributes exposing (class)',
    '-- import Nope.Comment',
    'x = "import Nope.Str"',
  ], ['A.B', 'A.C', 'Html.Attributes'], ['A.B']],
  ['src/a.gleam', [
    'import a/b',
    'import a/c.{d, e}',
    'import a/f as g',
    'import gleam/io',
    '// import nope/comment',
    'pub fn main() { "import nope/str" }',
  ], ['a/b', 'a/c', 'a/f', 'gleam/io']],
  ['src/core.clj', [
    '(ns my.ns',
    '  (:require [a.b :as c]',
    '            [d.e :refer [f]]',
    '            g.h)',
    '  (:use [u.v])',
    '  (:import (java.util Date) [java.io File]))',
    "(require '[r.s :as t])",
    "(require 'r.u)",
    "; (require 'nope.comment)",
    '(def x "(require \'nope.str)")',
  ], ['a.b', 'd.e', 'g.h', 'u.v', 'r.s', 'r.u'], ['my.ns']],
  ['src/prefix.cljc', ['(ns p.q (:require [a [b] [c :as cc]]))'], ['a.b', 'a.c'], ['p.q']],
  ['src/a.nim', [
    'import a/b',
    'import std/strutils',
    'import a, b',
    'from a/b import x',
    'import a as c',
    'include inc',
    'import std/[os, strutils]',
    'import pkg/a as p',
    'include "x.nim"',
    '# import nope',
    'let s = "import nope"',
  ], ['a/b', 'std/strutils', 'a', 'b', 'path:inc', 'std/os', 'pkg/a', 'path:x.nim']],
  ['src/a.d', [
    'module a.b;',
    'import a.b;',
    'import a.b, c.d;',
    'import e.f : x, y;',
    'import g = h.i;',
    'public import j.k;',
    'static import l.m;',
    '// import nope.comment;',
    'string s = "import nope.str;";',
  ], ['a.b', 'c.d', 'e.f', 'h.i', 'j.k', 'l.m'], ['a.b']],
  ['src/a.di', ['module a.b;', 'import c.d;'], ['c.d'], ['a.b']],
];

for (const [file, lines, imports, modules = []] of CASES) {
  test(`${grammarOf(file)} imports: ${file}`, needsInstall, async () => {
    const grammars = await openGrammars(installed);
    const { facts } = await extractFacts([{ path: file, text: `${lines.join('\n')}\n` }], { grammars });
    assert.equal(facts[0].extractor, 'tree-sitter');
    assertGap(`imports:${file}`, { expected: [...imports, ...modules.map((m) => `module:${m}`)], actual: [...facts[0].imports, ...facts[0].modules.map((m) => `module:${m}`)] });
  });
}
