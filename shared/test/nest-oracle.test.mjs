import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { nestEdges, nestInjections, nestProgram } from '../import-accuracy/nest-oracle.mjs';

const NEST = "import { Controller, forwardRef, Global, Inject, Injectable, Module, Optional } from '@nestjs/common';\nimport { ModuleRef } from '@nestjs/core';\n";

/** The oracle over a repo written to a temporary folder. */
function repo(t, sources) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nest-oracle-')));
  t.after(() => fs.rmSync(root, { recursive: true }));
  for (const [f, text] of Object.entries(sources)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), f.endsWith('.ts') && !text.startsWith('//plain') ? NEST + text : text);
  }
  const files = Object.keys(sources);
  return nestProgram(root, files, files.filter((f) => f.endsWith('.ts')));
}
/** What each asked-for type or token gets: its class of answer and the files behind it. */
const answers = (index) => Object.fromEntries(nestInjections(index).points.map((p) => [`${p.file} ${p.wants}`, [p.class, p.impls]]));

test('a token is matched by what it is, whichever way it is written', (t) => {
  const got = answers(repo(t, {
    'tokens.ts': "export const SYM = Symbol('a'); export const STR = 'str'; export enum E { X = 'ex' } export class Ids { static readonly Y = Symbol('y'); }",
    'port.ts': 'export interface Port {} export abstract class Base {}',
    'a.ts': "import { Base, Port } from './port'; @Injectable() export class A extends Base implements Port {}",
    'use.ts': "import { SYM, E, Ids } from './tokens'; import type { Port } from './port'; import { Base } from './port'; import { A } from './a';\n"
      + "@Injectable() export class Use { constructor(@Inject(SYM) a: Port, @Inject('str') b: string, @Inject(E.X) c: number, @Inject(Ids.Y) d: symbol, e: Base, f: A, g: ModuleRef, @Inject(forwardRef(() => A)) h: any) {} }",
    'mod.ts': "import { SYM, STR, E, Ids } from './tokens'; import { Base } from './port'; import { A } from './a'; import { Use } from './use';\n"
      + 'const more = [{ provide: STR, useClass: A }, { provide: E.X, useExisting: A }];\n'
      + '@Module({ providers: [A, Use, { provide: SYM, useClass: A }, ...more, { provide: Ids.Y, useFactory: () => new A() }, { provide: Base, useExisting: A }] }) export class Mod {}',
  }));
  assert.deepEqual(got, {
    'use.ts Port': ['one', ['a.ts']], 'use.ts string': ['one', ['a.ts']], 'use.ts number': ['one', ['a.ts']], 'use.ts symbol': ['one', ['a.ts']],
    'use.ts Base': ['one', ['a.ts']], 'use.ts A': ['itself', ['a.ts']], 'use.ts ModuleRef': ['outside', []], 'use.ts any': ['itself', ['a.ts']],
  });
});

test('a provider is found where the consumer can see it: its module, then what the imported ones export, then global ones', (t) => {
  const two = (exports) => ({
    'port.ts': 'export abstract class Port {}',
    'a.ts': "import { Port } from './port'; export class A extends Port {}",
    'b.ts': "import { Port } from './port'; export class B extends Port {}",
    'use.ts': "import { Port } from './port'; @Injectable() export class Use { constructor(p: Port) {} }",
    'ma.ts': `import { Port } from './port'; import { A } from './a'; @Module({ providers: [{ provide: Port, useClass: A }], exports: [${exports}] }) export class Ma {}`,
    'mb.ts': "import { Port } from './port'; import { B } from './b'; @Global() @Module({ providers: [{ provide: Port, useClass: B }], exports: [Port] }) export class Mb {}",
    'mod.ts': "import { Ma } from './ma'; import { Use } from './use'; @Module({ imports: [Ma], providers: [Use] }) export class Mod {}",
  });
  const { points } = nestInjections(repo(t, two('Port')));
  assert.deepEqual(points.map((p) => [p.class, p.impls, p.anywhere]), [['one', ['a.ts'], ['a.ts', 'b.ts']]]);
  assert.deepEqual(answers(repo(t, two(''))), { 'use.ts Port': ['one', ['b.ts']] });
});

test('a condition, a switch in a factory and a list each give every class they can', (t) => {
  const got = answers(repo(t, {
    'port.ts': 'export interface Port {}',
    'a.ts': "import type { Port } from './port'; @Injectable() export class A implements Port {}",
    'b.ts': "import type { Port } from './port'; @Injectable() export class B implements Port {}",
    'use.ts': "import type { Port } from './port'; @Injectable() export class Use { constructor(@Inject('cond') a: Port, @Inject('switch') b: Port[], @Inject('all') c: Port | null, @Inject('value') d: string) {} }",
    'mod.ts': "import { A } from './a'; import { B } from './b'; import { Use } from './use';\n"
      + "function make(k: string) { switch (k) { case 'a': return new A(); default: return new B(); } }\nconst ALL = [A, B];\n"
      + "@Module({ providers: [Use, A, B, { provide: 'cond', useClass: process.env.X ? A : B }, { provide: 'switch', useFactory: (k: string) => make(k), inject: ['value'] },\n"
      + "{ provide: 'all', useFactory: (...all: unknown[]) => all, inject: ALL }, { provide: 'value', useValue: 'x' }] }) export class Mod {}",
  }));
  const both = ['many', ['a.ts', 'b.ts']];
  assert.deepEqual(got, { 'use.ts Port': both, 'use.ts Port[]': both, 'use.ts Port | null': both, 'use.ts string': ['config', []],
    "mod.ts 'value'": ['config', []], 'mod.ts A': ['itself', ['a.ts']], 'mod.ts B': ['itself', ['b.ts']] });
});

test('a class a factory makes gets what is injected into the factory, and its wrapper does not hide it', (t) => {
  const { points } = nestInjections(repo(t, {
    'port.ts': 'export interface Repo {} export interface Job {}',
    'repo.ts': "import type { Repo } from './port'; export class SqlRepo implements Repo {}",
    'job.ts': "import type { Job, Repo } from './port'; export class RealJob implements Job { constructor(private readonly repo: Repo) {} }",
    'wrap.ts': "import type { Job } from './port'; export class Wrap implements Job { constructor(private readonly job: Job) {} }",
    'use.ts': "import type { Job } from './port'; @Controller() export class Use { constructor(@Inject('job') job: Job) {} }",
    'mod.ts': "import { SqlRepo } from './repo'; import { RealJob } from './job'; import { Wrap } from './wrap'; import { Use } from './use';\n"
      + "@Module({ controllers: [Use], providers: [{ provide: 'repo', useClass: SqlRepo }, { provide: 'job', useFactory: (repo) => { const job = new RealJob(repo); return new Wrap(job); }, inject: ['repo'] }] }) export class Mod {}",
  }));
  assert.deepEqual(points.map((p) => [p.file, p.how, p.impls]), [
    ['use.ts', 'constructor, @Inject(token)', ['wrap.ts', 'job.ts']],
    ['mod.ts', 'factory inject', ['repo.ts']],
    ['job.ts', 'constructor, filled by a factory', ['repo.ts']],
  ]);
});

test('dynamic modules add to the class they name, and what cannot be read is not called absent', (t) => {
  const got = answers(repo(t, {
    'a.ts': '@Injectable() export class A {}', 'b.ts': '@Injectable() export class B {}', 'c.ts': '@Injectable() export class C {}',
    'dyn.ts': "import { A } from './a'; @Module({}) export class Dyn { static forRoot() { return { module: Dyn, providers: [A], exports: [A] }; } }",
    'use.ts': "import { A } from './a'; import { B } from './b';\n"
      + "@Injectable() export class Use { constructor(a: A, @Optional() b: B, private readonly ref: ModuleRef, @Inject('gone') c: A) {} go() { const X: any = require('./x'); return [this.ref.get(X.Y), this.ref.get(A)]; } }",
    'mod.ts': "import { Dyn } from './dyn'; import { Use } from './use'; @Module({ imports: [Dyn.forRoot()], providers: [Use] }) export class Mod {}",
  }));
  assert.deepEqual(got['use.ts B'], ['none', []]);
  assert.deepEqual(got['use.ts X.Y'], ['opaque', []]);
});

test('an inherited constructor belongs to the subclass that is registered', (t) => {
  const { points } = nestInjections(repo(t, {
    'a.ts': '@Injectable() export class A {}',
    'base.ts': "import { A } from './a'; @Injectable() export class Kept { constructor(a: A) {} } @Injectable() export class Left { constructor(a: A) {} }",
    'use.ts': "import { A } from './a'; import { Kept, Left } from './base'; @Injectable() export class One extends Kept {} @Injectable() export class Two extends Left { constructor(a: A) { super(a); } }",
    'mod.ts': "import { A } from './a'; import { One, Two } from './use'; @Module({ providers: [A, One, Two] }) export class Mod {}",
  }));
  assert.deepEqual(points.map((p) => `${p.file} ${p.bean} ${p.class}`).sort(), ['base.ts Kept itself', 'use.ts Two itself']);
});

test('edges are run-time imports, and an unbuilt workspace package is left out of the score', (t) => {
  const { edges, unsure } = nestEdges(repo(t, {
    'a.ts': '//plain\nexport class A {}', 'b.ts': '//plain\nexport interface B {}',
    'use.ts': "//plain\nimport { A } from './a'; import type { B } from './b'; import { C } from '@glorp/lib';",
    'lib/package.json': '{ "name": "@glorp/lib", "main": "dist/index.js" }', 'lib/src/index.ts': '//plain\nexport class C {}',
  }));
  assert.deepEqual([...edges.get('use.ts').keys()], ['a.ts']);
  assert.deepEqual([...unsure.get('use.ts')], ['lib/src/index.ts']);
});
