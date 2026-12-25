/**
 * Where the query-less extractor knowingly differs from a language's full expectation.
 *
 * Every test keeps its expected values as the specification. For a language outside the main set,
 * the difference between those values and what the extractor yields is listed here with its reason,
 * and the test asserts the difference is exactly that list: a new miss and a newly fixed one both
 * fail, so the list cannot drift from the code. A case without an entry must match exactly.
 */
import assert from 'node:assert/strict';

// reasons shared by several entries
const SELECTORS = 'imports written as a selector list (`a.{b, c}`, `use X\\{Y, Z}`) come out as pieces, not joined paths';
const NO_IMPORT_NODE = 'its imports are ordinary calls or clauses whose node names carry no import convention';
const NO_MODULE_NODE = 'its module header is not named `*_module_declaration`, so the declared module is not recorded';
const PATH_KIND = 'a quoted import is marked `path:` by the resolver rule, where the language means a package or a plain name';
const DEF_SHAPES = 'its declarations are not `*_declaration|definition|item` nodes with a name field, so the shared rule misses them';

/** @type {Record<string, {missing?: string[], extra?: string[], why: string}>} */
export const GAPS = {
  // --- imports ---
  'imports:src/reexport-attribute.js': { missing: ['./a.js'], why: 'JS: the grammar has no import attributes on `export … from`, so the whole statement is an ERROR node' },
  'imports:src/A.scala': { missing: ['u.v.C', 'u.v.D', 'x.y.C', 'x.y._', 'x.z.*'], extra: ['.', '..*', 'C', 'u', 'v', 'x', 'x.*', 'y', 'y.*', 'z.*'], why: `Scala ${SELECTORS}` },
  'imports:build.gradle': { missing: ['module:a.b'], extra: ['E'], why: 'Groovy: the package header is not recorded and a bare identifier argument is read as an import' },
  'imports:src/a.php': { missing: ['A\\B\\D', 'A\\f', 'X\\Y'], extra: ['A\\B', 'C', 'D', '\\X\\Y', 'functionA\\f', 'path:/e.php', 'path:x.php'], why: `PHP: ${SELECTORS}; leading \\ and the \`function\` keyword stay in the name; a require built from an expression is kept` },
  'imports:lib/a.rb': { extra: ['a'], why: 'Ruby: `load` with a non-literal argument is read as an import' },
  'imports:init.lua': { extra: ['name'], why: 'Lua: `require(name)` with a variable is read as an import' },
  'imports:lib/A/B.pm': { missing: ['A::D', 'A::E'], extra: ['path:x y'], why: `Perl: \`use parent\`/\`base\` lists are not split into modules; ${NO_IMPORT_NODE}` },
  'imports:analysis.r': { missing: ['w'], why: `R: ${NO_IMPORT_NODE}` },
  'imports:src/A.jl': { missing: ['E.F', 'G', 'path:x.jl'], why: `Julia: ${NO_IMPORT_NODE}` },
  'imports:api/v1.proto': { missing: ['a/b.proto', 'x.proto'], extra: ['path:a/b.proto', 'path:x.proto'], why: `Protobuf: ${PATH_KIND}` },
  'imports:src/A.hs': { missing: ['module:A.B'], why: `Haskell: ${NO_MODULE_NODE}` },
  'imports:src/B.hs': { missing: ['module:A.B'], why: `Haskell: ${NO_MODULE_NODE}` },
  'imports:src/a.ml': { missing: ['Alias', 'Cn', 'Foo', 'List', 'M', 'Mt', 'Q'], why: `OCaml: ${NO_IMPORT_NODE} (\`open\`, \`include\`, module paths)` },
  'imports:src/a.mli': { missing: ['Alias', 'Foo', 'M', 'Q'], why: `OCaml: ${NO_IMPORT_NODE} (\`open\`, \`include\`, module paths)` },
  'imports:lib/a.ex': { missing: ['A.B1', 'A.C1', 'module:A.B'], extra: ['A.B, as: C', 'A.{B1, C1}'], why: `Elixir: ${SELECTORS}; \`alias … , as:\` keeps its options; defmodule is a call, not a module node` },
  'imports:src/a.erl': { missing: ['gen_event', 'gen_server', 'lists', 'module:my_mod', 'other'], why: `Erlang: ${NO_IMPORT_NODE} (-behaviour, -import, remote calls); ${NO_MODULE_NODE}` },
  'imports:src/A.elm': { missing: ['A.B', 'A.C', 'Html.Attributes'], why: `Elm: ${NO_IMPORT_NODE}` },
  'imports:src/core.clj': { missing: ['a.b', 'd.e', 'g.h', 'module:my.ns', 'r.s', 'r.u', 'u.v'], why: `Clojure: ${NO_IMPORT_NODE} (:require inside the ns form)` },
  'imports:src/prefix.cljc': { missing: ['a.b', 'a.c', 'module:p.q'], why: `Clojure: ${NO_IMPORT_NODE} (:require inside the ns form)` },
  'imports:src/a.nim': { missing: ['a', 'b', 'path:inc', 'pkg/a', 'std/os', 'std/strutils'], why: `Nim: ${NO_IMPORT_NODE}` },
  'imports:src/a.d': { missing: ['a.b', 'c.d', 'e.f', 'h.i', 'j.k', 'l.m', 'module:a.b'], extra: ['g', 'module:module'], why: `D: ${NO_IMPORT_NODE}; the module header yields its keyword` },
  'imports:src/a.di': { missing: ['c.d', 'module:a.b'], extra: ['module:module'], why: `D: ${NO_IMPORT_NODE}; the module header yields its keyword` },
  'imports:a/Foo.m': { extra: ['Foundation'], why: 'Objective-C: `@import Foundation;` is kept, where the expected list treats framework modules as outside the repo' },
  'imports:a/Bar.mm': { extra: ['UIKit'], why: 'Objective-C: `@import UIKit;` is kept, where the expected list treats framework modules as outside the repo' },
  'imports:lib/a.dart': { missing: ['path:../y.dart', 'path:p.dart', 'path:q.dart', 'path:x.dart', 'path:z.dart'], extra: ['../y.dart', 'q.dart', 'x.dart', 'z.dart'], why: 'Dart: relative imports are not marked `path:` (its pack has no rule resolver) and `part of` is not read' },
  'imports:Sources/A.swift': { missing: ['Foo'], extra: ['Foo.Bar', 'Foo.Sub'], why: 'Swift: `import struct Foo.Bar` keeps the symbol path instead of the module' },
  'imports:src/main.zig': { missing: ['path:../y.zig', 'path:x.zig', 'pkg', 'std'], why: `Zig: ${NO_IMPORT_NODE} (@import is a builtin call)` },
  'imports:scripts/run.sh': { extra: ['path:$DIR/w.sh', 'path:/z.sh'], why: 'Bash: sourced paths built from variables or rooted at / are kept' },
  'imports:ps/main.ps1': { missing: ['Az.Accounts', 'Az.Storage', 'Bar', 'Foo', 'path:./mod.psm1', 'path:./u.psm1', 'path:.\\m4'], why: `PowerShell: ${NO_IMPORT_NODE} (Import-Module, using module, #Requires)` },
  'imports:ps/mod.psm1': { missing: ['path:$PSScriptRoot\\m2.psm1', 'path:lib\\m3.psm1'], why: `PowerShell: ${NO_IMPORT_NODE} (Import-Module, using module)` },
  'imports:web/site.css': { missing: ['path:z.css'], why: 'CSS: `@import url(z.css)` without quotes is not a string node' },
  'imports:contracts/K.sol': { missing: ['@openzeppelin/contracts/token/ERC20/ERC20.sol'], extra: ['path:@openzeppelin/contracts/token/ERC20/ERC20.sol'], why: `Solidity: ${PATH_KIND}` },

  // --- declarations and references ---
  'defs:src/a.m': { missing: ['type:Shape'], why: 'Objective-C: `@interface`/`@implementation` are not class declaration nodes' },
  'defs:lib/a.dart': { missing: ['type:Ext', 'type:Paint', 'var:counter', 'var:limit', 'var:scale'], why: `Dart: extensions, mixins and top-level variables — ${DEF_SHAPES}` },
  'defs:Sources/a.swift': { missing: ['function:render'], why: 'Swift: a protocol requirement is not a function declaration node' },
  'defs:src/Shape.scala': { missing: ['var:msg', 'var:scale'], why: `Scala: top-level val/var — ${DEF_SHAPES}` },
  'defs:src/Shape.php': { missing: ['ref:Base', 'ref:Loader', 'ref:render', 'var:SCALE'], why: 'PHP: names are `name` nodes, not `*identifier`, so they are not references; top-level const is not a declaration node' },
  'defs:lib/shape.rb': { missing: ['ref:Base', 'ref:Demo', 'var:SCALE'], extra: ['var:msg'], why: 'Ruby: constants are `constant` nodes, not `*identifier`; a top-level assignment counts whatever its case' },
  'defs:src/shape.lua': { missing: ['function:f', 'function:g', 'var:LIMIT', 'var:M', 'var:loader', 'var:msg', 'var:scale'], extra: ['function:M.f', 'function:M:g'], why: `Lua: a function keeps its table path (\`M.f\`); local and global assignments — ${DEF_SHAPES}` },
  'defs:lib/Demo/Shape.pm': { missing: ['function:area', 'function:top', 'ref:render', 'ref:scale', 'ref:x', 'var:LIMIT', 'var:msg', 'var:scale'], why: `Perl: subs, scalars and \`use constant\` — ${DEF_SHAPES}; names are not \`*identifier\` nodes` },
  'defs:R/shape.r': { missing: ['function:area', 'function:top', 'var:msg', 'var:scale'], extra: ['function:function'], why: 'R: functions are values bound with `<-`; the `function` keyword node is read as a declaration' },
  'defs:src/shape.jl': { missing: ['function:area', 'function:mk', 'function:show', 'function:top', 'type:Animal', 'type:Byte', 'type:Mut', 'type:Shape', 'var:SCALE', 'var:limit', 'var:msg'], why: `Julia: ${DEF_SHAPES}` },
  'defs:src/Shape.hs': { missing: ['function:draw', 'function:render', 'ref:Circle', 'ref:Int', 'ref:helper', 'type:Alias', 'type:Shape', 'type:Wrap', 'var:msg', 'var:scale', 'var:top'], why: `Haskell: ${DEF_SHAPES}; names are \`variable\`/\`constructor\` nodes, not \`*identifier\`` },
  'defs:src/shape.ml': { missing: ['function:area', 'function:loop', 'function:top', 'ref:Circle', 'ref:Loader', 'ref:render', 'type:box', 'type:point', 'type:shape', 'var:msg', 'var:scale'], why: `OCaml: let bindings and type definitions — ${DEF_SHAPES}; names are \`*_name\` nodes` },
  'defs:src/shape.mli': { missing: ['function:area', 'function:render', 'ref:Circle', 'ref:Loader', 'ref:shape', 'type:box', 'type:shape', 'var:msg', 'var:scale'], why: `OCaml: val specifications and type definitions — ${DEF_SHAPES}; names are \`*_name\` nodes` },
  'defs:lib/a.ex': { missing: ['function:go', 'function:helper', 'function:mk', 'function:noargs', 'function:run', 'ref:Foo.Bar'], why: 'Elixir: def/defp/defmacro are calls, not declaration nodes; an alias is not an identifier node' },
  'defs:src/a.erl': { missing: ['function:helper', 'function:run', 'ref:X', 'ref:helper', 'ref:lists', 'ref:map', 'type:point', 'type:secret'], why: `Erlang: ${DEF_SHAPES}; names are \`atom\`/\`var\` nodes` },
  'defs:src/Main.elm': { missing: ['function:draw', 'function:helper', 'var:scale'], why: `Elm: value declarations — ${DEF_SHAPES}` },
  'defs:src/a.gleam': { missing: ['type:Alias', 'type:Secret', 'type:Shape', 'var:scale'], why: `Gleam: ${DEF_SHAPES}` },
  'defs:src/a.clj': { missing: ['function:draw', 'function:helper', 'function:mk', 'ref:helper', 'ref:s', 'type:Pt', 'var:hidden', 'var:scale'], why: 'Clojure: defn/def/defrecord are list forms, and names are `sym_name` nodes' },
  'defs:src/a.zig': { missing: ['type:Color', 'type:Point', 'type:U', 'var:counter', 'var:scale'], why: `Zig: types are values bound by const — ${DEF_SHAPES}` },
  'defs:src/a.nim': { missing: ['function:draw', 'function:tpl', 'type:Alias', 'type:Color', 'type:Shape', 'var:counter', 'var:limit', 'var:scale'], why: `Nim: ${DEF_SHAPES}` },
  'defs:src/a.d': { missing: ['type:MyInt', 'var:scale'], why: `D: alias and module-level variables — ${DEF_SHAPES}` },
  'defs:bin/a.sh': { missing: ['ref:helper', 'ref:ls', 'ref:run', 'ref:scale', 'var:scale'], why: 'Bash: names are `word`/`variable_name` nodes, not `*identifier`; a top-level assignment is `variable_assignment`' },
  'defs:tools/a.ps1': { missing: ['function:Draw', 'function:Get-Thing', 'function:Helper-Call', 'ref:Helper-Call', 'ref:Write-Host', 'type:Color', 'type:Shape'], why: `PowerShell: ${DEF_SHAPES}; command names are not \`*identifier\`` },
  'defs:contracts/a.sol': { missing: ['function:onlyOwner', 'type:Foo', 'type:Lib', 'var:LIMIT'], why: 'Solidity: modifiers, libraries, events and file-level constants are not shared declaration shapes' },
  'defs:api/a.proto': { missing: ['function:Get', 'type:Color', 'type:Inner', 'type:Req', 'type:Resp', 'type:Svc'], why: `Protobuf: message/enum/service/rpc — ${DEF_SHAPES}` },
};

/**
 * Assert that actual differs from expected by exactly the recorded gap.
 * @param {string} id `<what>:<file>`
 * @param {{expected: string[], actual: string[], refs?: string[], mustHave?: string[], mustLack?: string[]}} sets
 *   mustHave/mustLack are names checked in refs for presence alone (references, names hidden in strings)
 */
export function assertGap(id, { expected, actual, refs = [], mustHave = [], mustLack = [] }) {
  const has = new Set(actual);
  const want = new Set(expected);
  const referenced = new Set(refs);
  const diff = {
    missing: [...new Set([...expected.filter((x) => !has.has(x)), ...mustHave.filter((x) => !referenced.has(x)).map((x) => `ref:${x}`)])].sort(),
    extra: [...new Set([...actual.filter((x) => !want.has(x)), ...mustLack.filter((x) => referenced.has(x)).map((x) => `ref:${x}`)])].sort(),
  };
  const gap = GAPS[id] ?? {};
  assert.deepEqual(diff, { missing: [...(gap.missing ?? [])].sort(), extra: [...(gap.extra ?? [])].sort() }, `GAP ${JSON.stringify({ id, ...diff })}`);
}
