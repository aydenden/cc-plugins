import assert from 'node:assert/strict';
import test from 'node:test';

import { buildGraph, makeContext, resolve } from '../lib/graph.mjs';
import { resolveByRule } from '../lib/resolve.mjs';

const ctxOf = (files, modules = {}) => ({ ...makeContext(files), modules: new Map(Object.entries(modules)) });

// --- path: specifiers ---

test('a path: specifier resolves beside the importing file, with or without its extension', () => {
  const ctx = ctxOf(['lib/a.rb', 'lib/sub/b.rb', 'styles/base.css']);
  const rule = { exts: ['.rb'] };
  assert.deepEqual(resolveByRule(rule, 'lib/a.rb', 'path:sub/b', ctx), { files: ['lib/sub/b.rb'] });
  assert.deepEqual(resolveByRule(rule, 'lib/sub/b.rb', 'path:../a.rb', ctx), { files: ['lib/a.rb'] });
  assert.deepEqual(resolveByRule({ exts: [] }, 'styles/x.css', 'path:./base.css', ctx), { files: ['styles/base.css'] });
});

test('🚨 a path: specifier that names no file is dropped, never reported as an outside package', () => {
  assert.equal(resolveByRule({ exts: ['.sh'] }, 'run.sh', 'path:./missing', ctxOf(['run.sh'])), null);
});

test('a path: specifier starting with / is taken from the repo root', () => {
  const ctx = ctxOf(['scripts/env.sh', 'tools/run.sh']);
  assert.deepEqual(resolveByRule({ exts: ['.sh'] }, 'tools/run.sh', 'path:/scripts/env', ctx), { files: ['scripts/env.sh'] });
});

// --- module names ---

test('a module name resolves to the file whose path ends in it, under any root', () => {
  const ctx = ctxOf(['src/Data/Map.hs', 'app/Main.hs', 'lua/net/http.lua', 'lua/net/init.lua']);
  assert.deepEqual(resolveByRule({ sep: '.', exts: ['.hs'] }, 'app/Main.hs', 'Data.Map', ctx), { files: ['src/Data/Map.hs'] });
  assert.deepEqual(resolveByRule({ sep: '.', exts: ['.lua', '/init.lua'] }, 'x.lua', 'net.http', ctx), { files: ['lua/net/http.lua'] });
  assert.deepEqual(resolveByRule({ sep: '.', exts: ['.lua', '/init.lua'] }, 'x.lua', 'net', ctx), { files: ['lua/net/init.lua'] });
});

test('a declared module wins over the file path', () => {
  const ctx = ctxOf(['lib/acme/billing.ex', 'lib/other.ex'], { 'Acme.Billing': ['lib/other.ex'] });
  assert.deepEqual(resolveByRule({ sep: '.', exts: ['.ex'], index: true }, 'x.ex', 'Acme.Billing', ctx), { files: ['lib/other.ex'] });
});

test('a namespace import links every file that declares the namespace', () => {
  const ctx = ctxOf(['A/X.cs', 'A/Y.cs', 'B/Z.cs'], { 'Acme.Core': ['A/X.cs', 'A/Y.cs'] });
  assert.deepEqual(resolveByRule({ sep: '.', exts: ['.cs'], index: true }, 'B/Z.cs', 'Acme.Core', ctx), { files: ['A/X.cs', 'A/Y.cs'] });
});

test('a type import picks the file named after the type inside its namespace', () => {
  const ctx = ctxOf(['core/Invoice.scala', 'core/Order.scala'], { 'acme.core': ['core/Invoice.scala', 'core/Order.scala'] });
  const rule = { sep: '.', exts: ['.scala'], index: true };
  assert.deepEqual(resolveByRule(rule, 'x.scala', 'acme.core.Invoice', ctx), { files: ['core/Invoice.scala'] });
  assert.deepEqual(resolveByRule(rule, 'x.scala', 'acme.core.*', ctx), { files: ['core/Invoice.scala', 'core/Order.scala'] });
});

test('unresolved names are outside packages by their first segment, except the language library', () => {
  const ctx = ctxOf(['a.pm']);
  const rule = { sep: '::', exts: ['.pm'], std: ['strict', 'warnings'] };
  assert.deepEqual(resolveByRule(rule, 'a.pm', 'Mojo::Base', ctx), { external: 'Mojo' });
  assert.equal(resolveByRule(rule, 'a.pm', 'strict', ctx), null);
  assert.equal(resolveByRule({ ...rule, external: false }, 'a.pm', 'Mojo::Base', ctx), null);
});

test('module file names can be lower-cased or snake-cased from the module name', () => {
  const ctx = ctxOf(['src/parser.ml', 'lib/my_app/http_client.ex']);
  assert.deepEqual(resolveByRule({ exts: ['.ml'], fileCase: 'uncap' }, 'src/main.ml', 'Parser', ctx), { files: ['src/parser.ml'] });
  assert.deepEqual(resolveByRule({ sep: '.', exts: ['.ex'], fileCase: 'snake' }, 'x.ex', 'MyApp.HTTPClient', ctx), { files: ['lib/my_app/http_client.ex'] });
});

test('dashes in a module name become underscores in its file name', () => {
  const ctx = ctxOf(['src/my_app/core_util.clj']);
  assert.deepEqual(resolveByRule({ sep: '.', exts: ['.clj'], fileCase: 'dash' }, 'x.clj', 'my-app.core-util', ctx), { files: ['src/my_app/core_util.clj'] });
});

test('rewrites turn a written specifier into one the rule can resolve', () => {
  const ctx = ctxOf(['tools/lib/util.ps1', 'tools/run.ps1']);
  const rule = { exts: ['.ps1'], rewrite: [['^path:\\$PSScriptRoot', 'path:.'], ['\\\\', '/']] };
  assert.deepEqual(resolveByRule(rule, 'tools/run.ps1', 'path:$PSScriptRoot\\lib\\util.ps1', ctx), { files: ['tools/lib/util.ps1'] });
});

// --- languages with a resolver of their own ---

test('Dart: relative files, local package paths under lib/, outside packages, and the SDK', () => {
  const ctx = ctxOf(['lib/src/a.dart', 'lib/b.dart', 'test/t.dart']);
  assert.deepEqual(resolve('dart', 'lib/b.dart', 'path:src/a.dart', ctx), { files: ['lib/src/a.dart'] });
  assert.deepEqual(resolve('dart', 'test/t.dart', 'package:myapp/src/a.dart', ctx), { files: ['lib/src/a.dart'] });
  assert.deepEqual(resolve('dart', 'lib/b.dart', 'package:http/http.dart', ctx), { external: 'http' });
  assert.equal(resolve('dart', 'lib/b.dart', 'dart:io', ctx), null);
});

test('Swift: a module of this repo links to its target folder; others are outside packages', () => {
  const ctx = ctxOf(['Sources/Core/A.swift', 'Sources/Core/B.swift', 'Sources/App/main.swift']);
  assert.deepEqual(resolve('swift', 'Sources/App/main.swift', 'Core', ctx), { files: ['Sources/Core/A.swift', 'Sources/Core/B.swift'] });
  assert.deepEqual(resolve('swift', 'Sources/App/main.swift', 'Alamofire', ctx), { external: 'Alamofire' });
  assert.equal(resolve('swift', 'Sources/App/main.swift', 'Foundation', ctx), null);
});

// --- the graph builds the module index from facts ---

test('the graph links namespace imports through modules the facts declare', () => {
  const facts = [
    { path: 'Core/Invoice.cs', lang: 'cs', extractor: 'tree-sitter', imports: [], modules: ['Acme.Core'], defs: [{ name: 'Invoice', kind: 'type' }], refs: [] },
    { path: 'Web/Api.cs', lang: 'cs', extractor: 'tree-sitter', imports: ['Acme.Core', 'Newtonsoft.Json'], modules: ['Acme.Web'], defs: [], refs: ['Invoice'] },
  ];
  const g = buildGraph({ facts, extractors: { cs: 'tree-sitter' } }, makeContext(facts.map((f) => f.path)));
  assert.deepEqual(g.edges, [{ from: 'Web/Api.cs', to: 'Core/Invoice.cs', kind: 'import' }]);
  assert.deepEqual(g.externals, { Newtonsoft: ['Web/Api.cs'] });
});
