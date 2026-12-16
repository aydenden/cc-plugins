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

// [file, source lines, expected imports in source order, expected modules]
const CASES = [
  ['a/Foo.m', [
    '#include "x.h"',
    '#include <y.h>',
    '#import "z.h"',
    '#import <Foo/Foo.h>',
    '@import Foundation;',
    '// #import "comment.h"',
    '@interface A : NSObject',
    '@end',
  ], ['"x.h"', '<y.h>', '"z.h"', '<Foo/Foo.h>']],
  ['a/Bar.mm', ['#import "b.h"', '@import UIKit;'], ['"b.h"']],
  ['k/kern.cu', [
    '#include "x.cuh"',
    '#include <cuda_runtime.h>',
    '// #include "comment.h"',
    '__global__ void k() {}',
  ], ['"x.cuh"', '<cuda_runtime.h>']],
  ['k/kern.cuh', ['#include "inner.cuh"'], ['"inner.cuh"']],
  ['lib/a.dart', [
    "import 'x.dart';",
    "import '../y.dart' as y;",
    "export 'z.dart';",
    "import 'package:a/b.dart';",
    "import 'dart:io';",
    'import "q.dart";',
    "import 'package:c/d.dart' show Q;",
    "part 'p.dart';",
    "// import 'comment.dart';",
    `var s = "import 'nope.dart';";`,
  ], ['path:x.dart', 'path:../y.dart', 'path:z.dart', 'package:a/b.dart', 'dart:io', 'path:q.dart', 'package:c/d.dart', 'path:p.dart']],
  ['Sources/A.swift', [
    'import Foundation',
    '@testable import MyCore',
    'import struct Foo.Bar',
    'import Foo.Sub',
    '// import Comment',
    'let s = "import Nope"',
  ], ['Foundation', 'MyCore', 'Foo']],
  ['src/main.zig', [
    'const std = @import("std");',
    'const x = @import("x.zig");',
    'const y = @import("../y.zig");',
    'const p = @import("pkg");',
    '// @import("comment.zig")',
    'const s = "@import(\\"nope\\")";',
  ], ['std', 'path:x.zig', 'path:../y.zig', 'pkg']],
  ['scripts/run.sh', [
    'source ./lib.sh',
    '. ./lib2.sh',
    'source "lib/x.sh"',
    '. lib/y.sh',
    'source "$DIR/z.sh"',
    'source $DIR/w.sh',
    'sourcefoo ./no.sh',
    '# source ./comment.sh',
    'echo "source ./nope.sh"',
  ], ['path:./lib.sh', 'path:./lib2.sh', 'path:lib/x.sh', 'path:lib/y.sh']],
  ['env.bash', ['source ./a.bash'], ['path:./a.bash']],
  ['ps/main.ps1', [
    '. ./x.ps1',
    '. $PSScriptRoot/y.ps1',
    'Import-Module ./mod.psm1',
    'import-module Az.Accounts',
    'IMPORT-MODULE Foo -Force',
    'Import-Module -Name Bar',
    'Import-Module .\\m4',
    'using module ./u.psm1',
    'using module Az.Storage',
    'using namespace System.IO',
    '& ./call.ps1',
    '# . ./comment.ps1',
    '$s = "Import-Module nope"',
  ], [
    'path:./x.ps1', 'path:$PSScriptRoot/y.ps1', 'path:./mod.psm1', 'Az.Accounts', 'Foo', 'Bar',
    'path:.\\m4', 'path:./u.psm1', 'Az.Storage',
  ]],
  ['ps/mod.psm1', [
    '. "$PSScriptRoot\\lib\\x.ps1"',
    "Import-Module 'lib\\m3.psm1'",
    'Import-Module "$PSScriptRoot\\m2.psm1"',
  ], ['path:$PSScriptRoot\\lib\\x.ps1', 'path:lib\\m3.psm1', 'path:$PSScriptRoot\\m2.psm1']],
  ['web/site.css', [
    '@import "x.css";',
    '@import url("y.css");',
    '@import url(z.css);',
    "@import 'w.css' screen;",
    '@import url("https://e.com/a.css");',
    '@import "//cdn/b.css";',
    '@import "http://h/c.css";',
    '/* @import "comment.css"; */',
    `a { content: "@import 'nope.css'"; }`,
  ], ['path:x.css', 'path:y.css', 'path:z.css', 'path:w.css']],
  ['contracts/K.sol', [
    'pragma solidity ^0.8.0;',
    'import "./x.sol";',
    'import {A, B} from "../y.sol";',
    'import * as C from "./z.sol";',
    'import "@openzeppelin/contracts/token/ERC20/ERC20.sol";',
    '// import "./comment.sol";',
    `contract K { string s = "import './nope.sol'"; }`,
  ], ['path:./x.sol', 'path:../y.sol', 'path:./z.sol', '@openzeppelin/contracts/token/ERC20/ERC20.sol']],
];

for (const [file, lines, imports, modules = []] of CASES) {
  test(`${grammarOf(file)} imports: ${file}`, needsInstall, async () => {
    const grammars = await openGrammars(installed);
    const { facts } = await extractFacts([{ path: file, text: `${lines.join('\n')}\n` }], { grammars });
    assert.equal(facts[0].extractor, 'tree-sitter');
    assertGap(`imports:${file}`, { expected: [...imports, ...modules.map((m) => `module:${m}`)], actual: [...facts[0].imports, ...facts[0].modules.map((m) => `module:${m}`)] });
  });
}
