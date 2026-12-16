import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { extractFacts } from '../lib/facts.mjs';
import { openGrammars, readQueries } from '../lib/grammars.mjs';
import { CAPTURES, grammarOf, langOf, PACKS } from '../lib/packs.mjs';

const installed = fileURLToPath(new URL('../../node_modules', import.meta.url));
const needsInstall = fs.existsSync(`${installed}/web-tree-sitter`) ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };
const queries = readQueries();
const grammarNames = [...new Set(PACKS.flatMap((p) => Object.values(p.exts)).filter(Boolean))];

// --- the table ---

test('an extension belongs to at most one language', () => {
  const seen = new Map();
  for (const p of PACKS) for (const ext of Object.keys(p.exts)) {
    assert.ok(!seen.has(ext), `${ext} in ${seen.get(ext)} and ${p.lang}`);
    seen.set(ext, p.lang);
  }
});

test('extensions map to a language and a grammar', () => {
  assert.equal(langOf('a/b.tsx'), 'js');
  assert.equal(grammarOf('a/b.tsx'), 'tsx');
  assert.equal(langOf('x.KT'), 'java');
  assert.equal(grammarOf('x.kt'), 'kotlin');
  assert.equal(langOf('README.md'), null);
  assert.equal(grammarOf('README.md'), null);
});

test('every grammar a pack names has a query file', () => {
  for (const g of grammarNames) assert.ok(queries[g], `queries/${g}.scm`);
});

test('every query compiles against its grammar and uses only the shared capture names', needsInstall, async () => {
  const grammars = await openGrammars(installed);
  for (const g of grammarNames) {
    assert.ok(grammars.has(g), `tree-sitter-wasm ships ${g}`);
    const q = await grammars.query(g, queries[g]);
    for (const name of q.captureNames) {
      assert.ok(name.startsWith('_') || CAPTURES.some((c) => name === c || name.startsWith(`${c}.`)), `${g}: @${name}`);
    }
  }
});

// --- imports per grammar (expected values written from each language's syntax) ---

const CASES = [
  ['src/a.ts', [
    "import a from './a';",
    "import type { T } from './types';",
    "export type { U } from './more-types';",
    "export { b } from '../b.js';",
    "export * from './all';",
    "import './side';",
    "const c = require('c-lib');",
    "const d = await import('./d');",
    "const s = `import x from 'nope'`;",
    "// import y from 'comment'",
  ], ['./a', '../b.js', './all', './side', 'c-lib', './d']],
  ['src/v.tsx', ["import React from 'react';", 'export const V = () => <div/>;'], ['react']],
  ['src/m.js', ["const fs = require('node:fs');", "import('./lazy');"], ['node:fs', './lazy']],
  ['pkg/m.py', [
    'from __future__ import annotations',
    'from .models import User, Group',
    'from .. import sibling',
    'from pkg import (a,',
    '  b as bb)',
    'from x.y import *',
    'import os, json as j',
    'import a.b.c',
    '# import commented',
  ], ['.models', '.models.User', '.models.Group', '..', '..sibling', 'pkg', 'pkg.a', 'pkg.b', 'x.y', 'os', 'json', 'a.b.c']],
  ['main.go', ['package main', 'import "fmt"', 'import (', '\tx "example.com/m/pkg/util"', '\t_ "embed"', ')'], ['fmt', 'example.com/m/pkg/util', 'embed']],
  ['A.java', [
    'package com.acme.app;',
    'import com.acme.billing.Invoice;',
    'import static com.acme.Util.max;',
    'import com.acme.model.*;',
  ], ['com.acme.billing.Invoice', 'com.acme.Util.max', 'com.acme.model.*']],
  ['A.kt', [
    'package com.acme.app',
    'import com.acme.billing.Invoice',
    'import com.acme.model.*',
    'import com.acme.Util as U',
  ], ['com.acme.billing.Invoice', 'com.acme.model.*', 'com.acme.Util']],
  ['u.c', ['#include "util.h"', '#include <stdio.h>', '  #  include "sp/ace.h"'], ['"util.h"', '<stdio.h>', '"sp/ace.h"']],
  ['u.hpp', ['#include <vector>', '#include "a/b.hpp"', 'template <class T> class X {};'], ['<vector>', '"a/b.hpp"']],
  ['src/lib.rs', [
    'mod net;',
    'pub mod db;',
    'pub(crate) mod inner { fn f() {} }',
    'use crate::db::pool;',
    'use serde::Serialize;',
    'use std::{fs, io::Read};',
    'use super::super::x as y;',
    'use tokio::*;',
    'use regex;',
    '// use this comment',
  ], ['mod:net', 'mod:db', 'crate::db::pool', 'serde::Serialize', 'std::fs', 'std::io::Read', 'super::super::x', 'tokio', 'regex']],
  ['Web/Api.cs', [
    'using System;',
    'using Acme.Core;',
    'using static Acme.Util.MathX;',
    'using J = Newtonsoft.Json;',
    'global using Acme.Shared;',
    'namespace Acme.Web { class A {} }',
    'namespace Acme.Api;',
  ], ['System', 'Acme.Core', 'Acme.Util.MathX', 'Newtonsoft.Json', 'Acme.Shared'], ['Acme.Web', 'Acme.Api']],
];

for (const [file, lines, imports, modules = []] of CASES) {
  test(`${grammarOf(file)} imports: ${file}`, needsInstall, async () => {
    const grammars = await openGrammars(installed);
    const { facts } = await extractFacts([{ path: file, text: `${lines.join('\n')}\n` }], { grammars, queries });
    assert.equal(facts[0].extractor, 'tree-sitter');
    assert.deepEqual(facts[0].imports, imports);
    assert.deepEqual(facts[0].modules, modules);
  });
}
