// What Spring source says about injection, read from real syntax and joined through the graph's own name lookup.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { extractFacts } from '../lib/facts.mjs';
import { openGrammars } from '../lib/grammars.mjs';
import { buildGraph, makeContext } from '../lib/graph.mjs';

const installed = fileURLToPath(new URL('../../node_modules', import.meta.url));
const needsInstall = fs.existsSync(`${installed}/web-tree-sitter`) ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

async function graphOf(sources, { grammars = true } = {}) {
  const facts = await extractFacts(Object.entries(sources).map(([path, text]) => ({ path, text })), { grammars: grammars ? await openGrammars() : null, forGraph: true });
  return buildGraph(facts, makeContext(Object.keys(sources)));
}
const di = (g) => g.links.filter((l) => l.kind === 'di').map((l) => `${l.from} -> ${l.to} ${l.key} ${l.conf}${l.ambiguous ? ' ?' : ''}`).sort();
const missing = (g) => g.unresolved.filter((u) => u.kind === 'di').map((u) => `${u.file}:${u.line} ${u.key} ${u.why}`);

const APP = {
  'p/Port.java': 'package p; public interface Port {}',
  'p/impl/Impl.java': 'package p.impl; import p.Port; @Service public class Impl implements Port {}',
};
/** The links out of p/A.java beside a port and its one registered implementation. */
const from = async (text, more = {}) => di(await graphOf({ ...APP, ...more, 'p/A.java': text })).filter((l) => l.startsWith('p/A.java'));
const FOUND = ['p/A.java -> p/impl/Impl.java Port fact'];

test('every form of injection asks for its type', needsInstall, async () => {
  for (const [form, text] of Object.entries({
    'one constructor': '@Service class A { private final Port port; A(Port port) { this.port = port; } }',
    'the marked one of two constructors': '@Service class A { A() {} @Autowired A(Port port) {} }',
    'a field': '@Service class A { @Autowired private Port port; }',
    'a field by the Jakarta annotation': '@Service class A { @Resource private Port port; }',
    'a setter': '@Service class A { @Autowired void setPort(Port port) {} }',
    'a Lombok constructor of the final fields': '@Service @RequiredArgsConstructor class A { private final Port port; }',
    'a Lombok constructor of a @NonNull field': '@Service @RequiredArgsConstructor class A { @NonNull private Port port; }',
    'a Lombok constructor of every field': '@Service @AllArgsConstructor class A { private Port port; }',
    'a parameter of a @Bean method': '@Configuration class A { @Bean Object x(Port port) { return port; } }',
    'a list': '@Service class A { A(List<Port> ports) {} }',
    'a map by name': '@Service class A { A(Map<String, ? extends Port> ports) {} }',
    'a provider of an optional': '@Service class A { A(ObjectProvider<Optional<Port>> port) {} }',
    'an array': '@Service class A { A(Port[] ports) {} }',
    'an abstract parent whose field is marked': 'abstract class A { @Autowired Port port; }',
  })) assert.deepEqual(await from(`package p; ${text}`), FOUND, form);
});

test('what is not injected asks for nothing', needsInstall, async () => {
  for (const [form, text] of Object.entries({
    'a class the container does not make': 'class A { A(Port port) {} }',
    'two constructors, none marked': '@Service class A { A() {} A(Port port) {} }',
    'a plain field': '@Service class A { private Port port; }',
    'a Lombok field given a value': '@Service @RequiredArgsConstructor class A { private final Port port = null; }',
    'a Lombok field that is static': '@Service @RequiredArgsConstructor class A { private static final Port PORT; }',
    'a Lombok field that is not final': '@Service @RequiredArgsConstructor class A { private Port port; }',
    'a setting': '@Service class A { A(@Value("${x}") Port port) {} }',
    'bound settings': '@ConfigurationProperties class A { A(Port port) {} }',
    'a method parameter': '@Service class A { void f(Port port) {} }',
  })) assert.deepEqual(await from(`package p; ${text}`), [], form);
});

test('a @Bean method registers the class it makes', needsInstall, async () => {
  const src = (body, returns = 'Port') => ({
    'p/Port.java': APP['p/Port.java'], 'p/Plain.java': 'package p; class Plain implements Port {}', 'p/Fake.java': 'package p; class Fake implements Port {}',
    'p/Config.java': `package p; @Configuration class Config { @Bean ${returns} port() { ${body} } }`,
    'p/A.java': 'package p; @Service class A { A(Port port) {} }',
  });
  const plain = ['p/A.java -> p/Plain.java Port fact'];
  assert.deepEqual(di(await graphOf(src('return new Plain();'))), plain);
  assert.deepEqual(di(await graphOf(src('var x = make(); return x;', 'Plain'))), plain);
  const guessed = ['p/A.java -> p/Fake.java Port inferred ?', 'p/A.java -> p/Plain.java Port inferred ?'];
  assert.deepEqual(di(await graphOf(src('return make();'))), guessed);
  assert.deepEqual(di(await graphOf(src('return new Port() { };'))), guessed, 'an anonymous class has no name to read');
  assert.deepEqual(di(await graphOf(src('run(() -> { return new Fake(); }); return make();'))), guessed, 'a return of a lambda is not the method\'s');
});

test('of two types with one name, the one the file means is asked for', needsInstall, async () => {
  const other = { 'q/Port.java': 'package q; public interface Port {}', 'q/Other.java': 'package q; @Component class Other implements Port {}' };
  assert.deepEqual(await from('package p; @Service class A { A(Port port) {} }', other), FOUND);
  assert.deepEqual(await from('package p; import q.Port; @Service class A { A(Port port) {} }', other), ['p/A.java -> q/Other.java Port fact']);
  assert.deepEqual(await from('package p; import org.lib.Port; @Service class A { A(Port port) {} }', other), []);
});

test('a nested type is asked for by its own name', needsInstall, async () => {
  const more = { 'p/Box.java': 'package p; class Box { interface Lid {} }', 'p/Cap.java': 'package p; @Component class Cap implements Box.Lid {}' };
  assert.deepEqual(await from('package p; @Service class A { A(Box.Lid lid) {} }', more), ['p/A.java -> p/Cap.java Lid fact']);
  assert.deepEqual(await from('package p; import p.Box.Lid; @Service class A { A(Lid lid) {} }', more), ['p/A.java -> p/Cap.java Lid fact']);
});

test('an implementation in the file of the type asked for is joined by the reference already', needsInstall, async () => {
  assert.deepEqual(await from('package p; @Service class A { A(Lid lid) {} }', { 'p/Lid.java': 'package p; interface Lid { @Component class Default implements Lid {} }' }), []);
});

test('main code is never handed a class of the tests; the tests are handed both', needsInstall, async () => {
  const src = {
    'm/src/main/java/p/Port.java': APP['p/Port.java'],
    'm/src/main/java/p/Impl.java': 'package p; @Service class Impl implements Port {}',
    'm/src/main/java/p/A.java': 'package p; @Service class A { A(Port port) {} }',
    'm/src/test/java/p/Fake.java': 'package p; @Component class Fake implements Port {}',
    'm/src/test/java/p/ATest.java': 'package p; class ATest { @Autowired Port port; }',
  };
  assert.deepEqual(di(await graphOf(src)), [
    'm/src/main/java/p/A.java -> m/src/main/java/p/Impl.java Port fact',
    'm/src/test/java/p/ATest.java -> m/src/main/java/p/Impl.java Port fact ?',
    'm/src/test/java/p/ATest.java -> m/src/test/java/p/Fake.java Port fact ?',
  ]);
});

test('a type a library implements at run time is reported as not found, with its line', needsInstall, async () => {
  const g = await graphOf({ 'p/Mapper.java': 'package p; interface Mapper {}', 'p/A.java': 'package p;\n@Service class A {\n  @Autowired Mapper mapper;\n}' });
  assert.deepEqual([di(g), missing(g)], [[], ['p/A.java:3 Mapper no-binding']]);
  assert.equal(g.coverage.di.complete, false);
});

test('without a grammar the Java files are named as unread', async () => {
  const g = await graphOf({ ...APP, 'p/A.java': 'package p; @Service class A { A(Port port) {} }' }, { grammars: false });
  assert.deepEqual(di(g), []);
  assert.deepEqual(g.coverage.di.gaps.map((x) => `${x.file} ${x.why}`), ['p/A.java unread', 'p/impl/Impl.java unread', 'p/Port.java unread']);
});

test('a type of a package is told by the whole name its import writes', needsInstall, async () => {
  const more = { 'p/impl/Mail.java': 'package p.impl; import org.lib.Sender; @Service class Mail implements Sender {}' };
  const asking = (head) => from(`package p; ${head} @Service class A { A(Sender s) {} }`, more);
  assert.deepEqual(await asking('import org.lib.Sender;'), ['p/A.java -> p/impl/Mail.java Sender fact']);
  assert.deepEqual(await asking('import org.other.Sender;'), [], 'the same name in another package');
  assert.deepEqual(await asking('import org.lib.*;'), [], 'a wildcard does not say the package');
});

test('a @Bean method returning a type of a package registers what it makes for that type', needsInstall, async () => {
  const more = {
    'p/impl/Mail.java': 'package p.impl; import org.lib.Base; import p.Port; public class Mail extends Base { public Mail(Port port) {} }',
    'p/Conf.java': 'package p; import org.lib.Sender; import p.impl.Mail; @Configuration class Conf { @Bean Sender s(Port port) { return new Mail(port); } }',
  };
  const g = await graphOf({ ...APP, ...more, 'p/A.java': 'package p; import org.lib.Sender; @Service class A { A(Sender s) {} }' });
  // the method makes Mail by hand, so it is the one handed the port
  assert.deepEqual(di(g), ['p/A.java -> p/impl/Mail.java Sender fact', 'p/Conf.java -> p/impl/Impl.java Port fact']);
});

test('settings are handed out as themselves, not as the type of a package they implement', needsInstall, async () => {
  const more = { 'p/impl/Props.java': 'package p.impl; import org.lib.Validator; @ConfigurationProperties public class Props implements Validator, p.Port {}' };
  assert.deepEqual(await from('package p; import org.lib.Validator; @Service class A { A(Validator v) {} }', more), []);
});

test('a @Bean method returning a type of a package without its class leaves the classes of the repo as a guess', needsInstall, async () => {
  const conf = (made) => ({ 'p/Conf.java': `package p; import org.lib.Sender; import org.lib.LibSender; @Configuration class Conf { @Bean Sender s() { return ${made}; } }` });
  const more = { 'p/impl/Mail.java': 'package p.impl; import org.lib.Sender; class Mail implements Sender {}', 'p/impl/Props.java': 'package p.impl; import org.lib.Sender; @ConfigurationProperties class Props implements Sender {}' };
  const ask = 'package p; import org.lib.Sender; @Service class A { A(Sender s) {} }';
  assert.deepEqual(await from(ask, { ...more, ...conf('Factory.build()') }), ['p/A.java -> p/impl/Mail.java Sender inferred']);
  assert.deepEqual(await from(ask, { ...more, ...conf('new LibSender()') }), [], 'the class written is of the package');
});
