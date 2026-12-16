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

/** Asserts the declared names, the names that must be refs, and the names that live only in a string or comment. */
function check(f, { defs, refs, hidden = ['hidden_s', 'hidden_c'] }) {
  assertGap(`defs:${f.path}`, { expected: defs, actual: f.defs.map((d) => `${d.kind}:${d.name}`), refs: f.refs, mustHave: refs, mustLack: hidden });
}

test('Python declares classes, functions and module-level assignments', needsInstall, async () => {
  const f = await factOf('src/a.py', [
    'import os',
    'SCALE = 2',
    'LIMIT: int = 10',
    'class Shape(Base):',
    '    sides = 4',
    '    def draw(self, canvas):',
    '        local = load(canvas)',
    '        return local.render',
    'def helper_fn(x):',
    '    # note: hidden_c',
    '    return "hidden_s"',
    '@decorate',
    'async def fetch(): pass',
    'class Box:',
    '    @staticmethod',
    '    def make(): pass',
  ]);
  check(f, {
    defs: ['type:Shape', 'type:Box', 'function:draw', 'function:helper_fn', 'function:fetch', 'function:make', 'var:SCALE', 'var:LIMIT'],
    refs: ['load', 'render', 'Base', 'canvas'],
  });
});

test('Go declares types, functions, methods and package-level const and var', needsInstall, async () => {
  const f = await factOf('src/a.go', [
    'package main',
    'import "fmt"',
    'const Scale = 2',
    'const (',
    '  A = 1',
    '  B = 2',
    ')',
    'var counter int',
    'var (',
    '  x1, y1 = 1, 2',
    ')',
    'type Shape struct { Sides int }',
    'type Drawer interface { Draw() }',
    'type Alias = int',
    'type Celsius float64',
    'func (s *Shape) Draw() {',
    '  fmt.Println(load(s.Sides)) // hidden_c',
    '  _ = "hidden_s"',
    '}',
    'func helper(x int) int { return x }',
  ]);
  check(f, {
    defs: [
      'type:Shape', 'type:Drawer', 'type:Alias', 'type:Celsius',
      'function:Draw', 'function:helper',
      'var:Scale', 'var:A', 'var:B', 'var:counter', 'var:x1', 'var:y1',
    ],
    refs: ['load', 'Sides', 'Println', 'fmt'],
  });
});

test('Java declares classes, interfaces, enums, records, annotations and methods', needsInstall, async () => {
  const f = await factOf('src/A.java', [
    'package a;',
    'public class Shape extends Base implements Drawable {',
    '  static final int SCALE = 2;',
    '  Shape() {}',
    '  public void draw(Canvas c) {',
    '    int local = load(c);',
    '    String s = "hidden_s"; // hidden_c',
    '  }',
    '  static class Inner {}',
    '}',
    'interface Drawable { void draw(Canvas c); }',
    'enum Color { RED, GREEN }',
    'record Point(int x, int y) {}',
    '@interface Marker {}',
  ]);
  check(f, {
    defs: ['type:Shape', 'type:Inner', 'type:Drawable', 'type:Color', 'type:Point', 'type:Marker', 'function:draw'],
    refs: ['load', 'Canvas', 'Base'],
  });
});

test('Kotlin declares classes, objects, functions and top-level properties', needsInstall, async () => {
  const f = await factOf('src/a.kt', [
    'package a',
    'const val SCALE = 2',
    'val limit: Int = 10',
    'var counter = 0',
    'class Shape(val sides: Int) : Base() {',
    '  val inner = 1',
    '  fun draw(canvas: Canvas) {',
    '    val local = load(canvas)',
    '    println("hidden_s") // hidden_c',
    '  }',
    '  companion object { fun make() = Shape(1) }',
    '}',
    'interface Drawable { fun render() }',
    'object Registry { fun get() = 1 }',
    'enum class Color { RED, GREEN }',
    'typealias Alias = Int',
    'fun helper(x: Int): Int = x',
  ]);
  check(f, {
    defs: [
      'type:Shape', 'type:Drawable', 'type:Registry', 'type:Color', 'type:Alias',
      'function:draw', 'function:render', 'function:make', 'function:get', 'function:helper',
      'var:SCALE', 'var:limit', 'var:counter',
    ],
    refs: ['load', 'Canvas', 'Base', 'println'],
  });
});

test('C declares tagged types, typedefs, functions, macros and file-scope variables', needsInstall, async () => {
  const f = await factOf('src/a.c', [
    '#include <stdio.h>',
    '#define MAX 10',
    '#define SQUARE(x) ((x)*(x))',
    'static const int scale = 2;',
    'int counter;',
    'struct Shape { int sides; };',
    'union Num { int i; float f; };',
    'enum Color { RED, GREEN };',
    'typedef struct Pt { int x; } Point;',
    'typedef int myint;',
    'int helper(int x);',
    'static int draw(struct Shape *s) {',
    '  int local = load(s->sides); /* hidden_c */',
    '  puts("hidden_s");',
    '  return local;',
    '}',
    'struct Shape *make(void) { return 0; }',
  ]);
  check(f, {
    defs: [
      'type:Shape', 'type:Num', 'type:Color', 'type:Pt', 'type:Point', 'type:myint',
      'function:SQUARE', 'function:helper', 'function:draw', 'function:make',
      'var:MAX', 'var:scale', 'var:counter',
    ],
    refs: ['load', 'puts', 'sides', 'Shape'],
  });
});

test('C++ declares classes, aliases, templates, member and out-of-line functions, namespace variables', needsInstall, async () => {
  const f = await factOf('src/a.h', [
    '#include <vector>',
    'namespace geo {',
    'const int scale = 2;',
    'int counter = 0;',
    'class Shape : public Base {',
    'public:',
    '  int sides;',
    '  Shape();',
    '  void draw(Canvas &c) { auto local = load(c); }',
    '  int area() const;',
    '};',
    'struct Pt { int x; };',
    'enum class Color { Red, Green };',
    'using Alias = int;',
    'typedef int myint;',
    'template <typename T> class Box { T v; };',
    'template <typename T> T helper(T x) { return x; }',
    '}',
    'int geo::Shape::area() const { return 0; }',
    'int outside(int a) { const char *s = "hidden_s"; // hidden_c',
    '  return a; }',
  ]);
  check(f, {
    defs: [
      'type:Shape', 'type:Pt', 'type:Color', 'type:Alias', 'type:myint', 'type:Box',
      'function:draw', 'function:area', 'function:helper', 'function:outside',
      'var:scale', 'var:counter',
    ],
    refs: ['load', 'geo', 'Base', 'Canvas'],
  });
});

test('Objective-C declares classes, protocols, methods and C declarations', needsInstall, async () => {
  const f = await factOf('src/a.m', [
    '#import <Foundation/Foundation.h>',
    'NSString *const kScale = @"two";',
    'int counter = 0;',
    '@interface Shape : NSObject',
    '@property int sides;',
    '- (void)draw:(Canvas *)canvas;',
    '+ (Shape *)make;',
    '@end',
    '@protocol Drawable',
    '- (void)render;',
    '@end',
    '@implementation Shape',
    '- (void)draw:(Canvas *)canvas {',
    '  int local = load(canvas); // hidden_c',
    '  NSLog(@"hidden_s");',
    '}',
    '+ (Shape *)make { return nil; }',
    '@end',
    'typedef struct Pt { int x; } Point;',
    'enum Color { Red, Green };',
    'void helper(int x) {}',
  ]);
  check(f, {
    defs: [
      'type:Shape', 'type:Drawable', 'type:Pt', 'type:Point', 'type:Color',
      'function:draw', 'function:make', 'function:render', 'function:helper',
      'var:kScale', 'var:counter',
    ],
    refs: ['load', 'NSLog', 'canvas', 'NSObject'],
  });
});

test('CUDA declares structs, classes, kernels, device and host functions', needsInstall, async () => {
  const f = await factOf('src/a.cu', [
    '#include <cuda_runtime.h>',
    'const int scale = 2;',
    'struct Shape { int sides; };',
    'class Box { public: int v; };',
    '__global__ void kernel(float *d) {',
    '  int local = load(d[0]); // hidden_c',
    '  const char *s = "hidden_s";',
    '}',
    '__device__ int helper(int x) { return x; }',
    'void host(int n) { kernel<<<1, n>>>(0); }',
  ]);
  check(f, {
    defs: ['type:Shape', 'type:Box', 'function:kernel', 'function:helper', 'function:host', 'var:scale'],
    refs: ['load', 'kernel', 'sides'],
  });
});

test('Rust declares types, traits, functions, macros and module-level const and static', needsInstall, async () => {
  const f = await factOf('src/a.rs', [
    'use std::fmt;',
    'const SCALE: i32 = 2;',
    'static COUNTER: i32 = 0;',
    'pub struct Shape { sides: i32 }',
    'enum Color { Red, Green }',
    'union Num { i: i32 }',
    'trait Drawable { fn render(&self); }',
    'type Alias = i32;',
    'impl Shape {',
    '  fn draw(&self) {',
    '    let local = load(self.sides); // hidden_c',
    '    let s = "hidden_s";',
    '  }',
    '}',
    'fn helper(x: i32) -> i32 { x }',
    'macro_rules! square { ($x:expr) => { $x * $x }; }',
    'mod inner { pub fn nested() {} }',
  ]);
  check(f, {
    defs: [
      'type:Shape', 'type:Color', 'type:Num', 'type:Drawable', 'type:Alias',
      'function:render', 'function:draw', 'function:helper', 'function:square', 'function:nested',
      'var:SCALE', 'var:COUNTER',
    ],
    refs: ['load', 'sides', 'fmt'],
  });
});

test('Dart declares classes, mixins, extensions, functions and top-level variables', needsInstall, async () => {
  const f = await factOf('lib/a.dart', [
    "import 'package:a/a.dart';",
    'const scale = 2;',
    'final limit = 10;',
    'int counter = 0;',
    'class Shape extends Base {',
    '  int sides = 0;',
    '  Shape();',
    '  void draw(Canvas c) {',
    '    var local = load(c); // hidden_c',
    "    print('hidden_s');",
    '  }',
    '  static Shape make() => Shape();',
    '}',
    'abstract class Drawable { void render(); }',
    'mixin Paint { void paint() {} }',
    'enum Color { red, green }',
    'extension Ext on Shape { void extra() {} }',
    'typedef Alias = int;',
    'int helper(int x) => x;',
    'void main() {}',
  ]);
  check(f, {
    defs: [
      'type:Shape', 'type:Drawable', 'type:Paint', 'type:Color', 'type:Ext', 'type:Alias',
      'function:draw', 'function:make', 'function:render', 'function:paint', 'function:extra', 'function:helper', 'function:main',
      'var:scale', 'var:limit', 'var:counter',
    ],
    refs: ['load', 'print', 'Canvas', 'Base'],
  });
});

test('Swift declares types, protocols, functions and top-level bindings', needsInstall, async () => {
  const f = await factOf('Sources/a.swift', [
    'import Foundation',
    'let scale = 2',
    'var counter = 0',
    'class Shape: Base {',
    '  var sides = 0',
    '  init() {}',
    '  func draw(canvas: Canvas) {',
    '    let local = load(canvas) // hidden_c',
    '    print("hidden_s")',
    '  }',
    '}',
    'struct Pt { var x: Int }',
    'enum Color { case red, green }',
    'protocol Drawable { func render() }',
    'typealias Alias = Int',
    'extension Shape { func extra() {} }',
    'func helper(x: Int) -> Int { return x }',
    'actor Store {}',
  ]);
  check(f, {
    defs: [
      'type:Shape', 'type:Pt', 'type:Color', 'type:Drawable', 'type:Alias', 'type:Store',
      'function:draw', 'function:render', 'function:extra', 'function:helper',
      'var:scale', 'var:counter',
    ],
    refs: ['load', 'print', 'Canvas', 'Base'],
  });
});
