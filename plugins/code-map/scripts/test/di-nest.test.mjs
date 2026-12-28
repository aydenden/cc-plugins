// What NestJS source says about injection, read from real syntax and joined by the declaration a token leads to.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { extractFacts } from '../lib/facts.mjs';
import { openGrammars } from '../lib/grammars.mjs';
import { buildGraph, makeContext } from '../lib/graph.mjs';

const installed = fileURLToPath(new URL('../../node_modules', import.meta.url));
const needsInstall = fs.existsSync(`${installed}/web-tree-sitter`) ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

async function graphOf(sources) {
  const facts = await extractFacts(Object.entries(sources).map(([path, text]) => ({ path, text })), { grammars: await openGrammars(), forGraph: true });
  return buildGraph(facts, makeContext(Object.keys(sources)));
}
const di = (g) => g.links.filter((l) => l.kind === 'di').map((l) => `${l.from} -> ${l.to} ${l.key} ${l.conf}${l.ambiguous ? ' ?' : ''}`).sort();
const missing = (g) => g.unresolved.filter((u) => u.kind === 'di').map((u) => `${u.file}:${u.line} ${u.key} ${u.why}`);

const NEST = "import { Inject, Injectable, Module, Optional, forwardRef } from '@nestjs/common';";
const REPO = {
  'port.ts': 'export interface Port {}\nexport abstract class Base {}',
  'tokens.ts': "export const PORT = Symbol('port'); export const NAME = 'the.port'; export enum Names { Port = 'the.port' } export class Tokens { static readonly Port = Symbol('p'); static readonly Name = 'the.port'; static readonly In = { Port: 'the.port' }; } export const Map = { Port: Symbol('m') };",
  'impl.ts': "import { Port, Base } from './port'; export class Impl extends Base implements Port {}",
  'other.ts': "import { Port, Base } from './port'; export class Other extends Base implements Port {}",
};
const TOKENS = "import { PORT, NAME, Names, Tokens, Map } from './tokens'; import { Port, Base } from './port'; import { Impl } from './impl'; import { Other } from './other';";
/** The repo with one provider registered, and a service taking one constructor parameter. */
const app = (provider, param, more = {}) => ({
  ...REPO, 'm.module.ts': `${NEST} ${TOKENS} @Module({ providers: [${provider}] }) export class M {}`,
  'use.ts': `${NEST} ${TOKENS} @Injectable() export class Use { constructor(${param}) {} }`, ...more,
});
const from = async (sources, file = 'use.ts') => di(await graphOf(sources)).filter((l) => l.startsWith(`${file} `));

test('a token is matched by the declaration it leads to, however it is written', needsInstall, async () => {
  for (const [provide, inject, key] of [
    ['PORT', 'PORT', 'PORT'], ["'the.port'", "'the.port'", 'the.port'], ['NAME', "'the.port'", 'the.port'], ["'the.port'", 'Names.Port', 'the.port'],
    ['Names.Port', 'NAME', 'the.port'], ['Tokens.Port', 'Tokens.Port', 'Tokens.Port'], ['Tokens.Name', 'NAME', 'the.port'], ['Tokens.In.Port', 'NAME', 'the.port'], ['Map.Port', 'Map.Port', 'Map.Port'],
    ['PORT', 'forwardRef(() => PORT)', 'PORT'],
  ]) assert.deepEqual(await from(app(`{ provide: ${provide}, useClass: Impl }`, `@Inject(${inject}) private readonly p: Port`)), [`use.ts -> impl.ts ${key} fact`], `${provide} / ${inject}`);
  assert.deepEqual(await from(app('{ provide: PORT, useClass: Impl }', '@Inject(Tokens.Port) p: Port')), [], 'another token');
});

test('a class is a token: abstract, or replaced by another', needsInstall, async () => {
  assert.deepEqual(await from(app('{ provide: Base, useClass: Impl }', 'private readonly p: Base')), ['use.ts -> impl.ts Base fact']);
  assert.deepEqual(await from(app('{ provide: Impl, useClass: Other }', 'p: Impl')), ['use.ts -> other.ts Impl fact']);
  const g = await graphOf(app('Impl', 'p: Impl'));
  assert.deepEqual([di(g), missing(g)], [[], []], 'given by its own name, the import says it all');
  assert.deepEqual(await from(app('', 'p: Base')), ['use.ts -> impl.ts Base inferred ?', 'use.ts -> other.ts Base inferred ?'], 'registered nowhere');
});

test('every form of registering', needsInstall, async () => {
  const one = ['use.ts -> impl.ts PORT fact'];
  for (const provider of [
    '{ provide: PORT, useClass: Impl }', '{ provide: PORT, useExisting: Impl }', '{ provide: PORT, useValue: new Impl() }',
    '{ provide: PORT, useFactory: () => new Impl() }', '{ provide: PORT, useFactory: async () => { const x = new Impl(); await x.init(); return x; } }',
    '{ provide: PORT, useFactory() { return new Impl(); } }', '{ provide: PORT, useFactory: (i: Impl) => i, inject: [Impl] }',
    '{ provide: PORT, useFactory: (db) => db.getCustomRepository(Impl), inject: [Object] }', '{ provide: PORT, useExisting: NAME }, { provide: NAME, useClass: Impl }',
    '{ provide: PORT, useFactory: (...all) => all, inject: [Impl] }',
  ]) assert.deepEqual(await from(app(provider, '@Inject(PORT) p: Port')), one, provider);
  const both = ['use.ts -> impl.ts PORT fact ?', 'use.ts -> other.ts PORT fact ?'];
  for (const provider of ['{ provide: PORT, useClass: prod ? Impl : Other }', '{ provide: PORT, useFactory: () => prod ? new Impl() : new Other() }',
    '{ provide: PORT, useFactory: () => { const inner = new Impl(); return new Other(inner); } }', '{ provide: PORT, useClass: Impl }, { provide: PORT, useClass: Other }',
  ]) assert.deepEqual(await from(app(provider, '@Inject(PORT) p: Port')), both, provider);
});

test('a factory is followed through the function it calls, in a file of its own', needsInstall, async () => {
  const sources = app('portProvider', '@Inject(PORT) p: Port', {
    'provider.ts': `import type { Provider } from '@nestjs/common'; ${TOKENS} function make(kind: string) { switch (kind) { case 'a': return new Impl(); default: return new Other(); } }
      export const portProvider: Provider = { provide: PORT, useFactory: (c) => make(c.kind), inject: [NAME] };`,
  });
  assert.deepEqual(await from(sources), ['use.ts -> impl.ts PORT fact ?', 'use.ts -> other.ts PORT fact ?']);
});

test('what a factory passes on is asked for by the class it makes, and by the module', needsInstall, async () => {
  const sources = app('{ provide: PORT, useClass: Impl }, { provide: NAME, useFactory: (p: Port) => new Service(p), inject: [PORT] }', '', {
    'service.ts': "import { Port } from './port';\nexport class Service {\n  constructor(private readonly p: Port) {}\n}",
  });
  sources['m.module.ts'] = `import { Service } from './service'; ${sources['m.module.ts']}`;
  const g = await graphOf(sources);
  assert.deepEqual(di(g), ['m.module.ts -> impl.ts PORT fact', 'service.ts -> impl.ts PORT fact']);
  assert.equal(g.links.find((l) => l.from === 'service.ts').lines[0], 3, 'at its constructor');
});

test('every form of asking', needsInstall, async () => {
  const found = ['use.ts -> impl.ts PORT fact'];
  for (const [form, body] of Object.entries({
    'a property': '@Injectable() export class Use { @Inject(PORT) private readonly p: Port; }',
    'a parameter of a class with no decorator': 'export class Use { constructor(@Inject(PORT) p: Port) {} }',
    'a decorator of the repo': 'const InjectPort = () => Inject(PORT); @Injectable() export class Use { constructor(@InjectPort() p: Port) {} }',
    'a module reference': '@Injectable() export class Use { constructor(private readonly refs: ModuleRef) {} f() { return this.refs.get(PORT, { strict: false }); } }',
    'the application': 'async function main() { const app = await NestFactory.create(M); app.get(PORT); }',
  })) assert.deepEqual(await from({ ...app('{ provide: PORT, useClass: Impl }', ''), 'use.ts': `${NEST} ${TOKENS} ${body}` }), found, form);
  for (const [form, body] of Object.entries({
    'a class Nest does not make': 'export class Use { constructor(p: Base) {} }',
    'a decorator of a library': "import { InjectRepository } from 'lib'; @Injectable() export class Use { constructor(@InjectRepository(Impl) p: Base) {} }",
    'a map': 'const m = new global.Map(); m.get(PORT);',
  })) assert.deepEqual(await from({ ...app('{ provide: PORT, useClass: Impl }, { provide: Base, useClass: Impl }', ''), 'use.ts': `${NEST} ${TOKENS} ${body}` }), [], form);
});

test('names are followed through barrels, aliases, namespaces and default exports', needsInstall, async () => {
  const base = app('{ provide: PORT, useClass: Impl }', '');
  const barrels = { ...base, 'index.ts': "export * from './more';", 'more.ts': "export { PORT as Renamed } from './tokens'; import { PORT } from './tokens'; export { PORT as Again }; export default PORT;" };
  for (const [imports, name] of [["import { Renamed } from './index';", 'Renamed'], ["import { Again as X } from './index';", 'X'], ["import * as T from './tokens';", 'T.PORT'], ["import Token from './more';", 'Token']]) {
    const use = `${NEST} ${imports} @Injectable() export class Use { constructor(@Inject(${name}) p: unknown) {} }`;
    assert.deepEqual(await from({ ...barrels, 'use.ts': use }), ['use.ts -> impl.ts PORT fact'], imports);
  }
});

test('what cannot be told is reported, never silent', needsInstall, async () => {
  assert.deepEqual(missing(await graphOf(app('', '@Optional() @Inject(PORT) p?: Port'))), ['use.ts:1 PORT no-binding']);
  assert.deepEqual(missing(await graphOf(app('{ provide: PORT, useValue: { url: 1 } }', '@Inject(PORT) p: Port'))), ['use.ts:1 PORT no-class']);
  const required = `${NEST}\n@Injectable() export class Use { constructor(private readonly refs: ModuleRef) {}\n f() { let Ee: any; Ee = require('./ee/x'); return this.refs.get(Ee.Service); } }`;
  const g = await graphOf({ ...REPO, 'use.ts': required });
  assert.deepEqual(missing(g), ['use.ts:3 Ee.Service dynamic-token']);
  assert.equal(g.coverage.di.complete, false);
});

test('a token of a library is not recorded', needsInstall, async () => {
  const use = `${NEST} import { REQUEST } from '@nestjs/core'; import { Client } from 'lib'; @Injectable() export class Use { constructor(@Inject(REQUEST) r: Request, c: Client, n: string) {} }`;
  const config = "import { registerAs } from '@nestjs/config'; export const conf = registerAs('conf', () => ({ port: 1 }));";
  const byKey = `${NEST} import { conf } from './conf'; @Injectable() export class Keyed { constructor(@Inject(conf.KEY) c: unknown) {} }`;
  const g = await graphOf({ ...REPO, 'use.ts': use, 'conf.ts': config, 'keyed.ts': byKey });
  assert.deepEqual([di(g), missing(g)], [[], []]);
});

test('main code is not handed what the tests register, and Angular is not read', needsInstall, async () => {
  const sources = app('{ provide: PORT, useClass: Impl }', '@Inject(PORT) p: Port');
  assert.deepEqual(await from({ ...sources, 'use.spec.ts': `${NEST} ${TOKENS} class Mock {} const m = { provide: PORT, useClass: Mock };` }), ['use.ts -> impl.ts PORT fact']);
  const angular = Object.fromEntries(Object.entries(sources).map(([f, text]) => [f, text.replaceAll('@nestjs/common', '@angular/core')]));
  assert.deepEqual(di(await graphOf(angular)), []);
});
