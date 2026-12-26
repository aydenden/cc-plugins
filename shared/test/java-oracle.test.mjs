import assert from 'node:assert/strict';
import { test } from 'node:test';

import { openGrammars } from '../../plugins/code-map/scripts/lib/grammars.mjs';
import { javaEdges, javaIndex, readJava, springInjections } from '../import-accuracy/java-oracle.mjs';

const grammars = await openGrammars();
const indexOf = async (sources) => javaIndex(await Promise.all(Object.entries(sources).map(async ([f, text]) => readJava(f, (await grammars.parse('java', text)).rootNode))));
const edges = async (sources, from) => Object.fromEntries(javaEdges(await indexOf(sources)).get(from));

test('a name is looked up in the order Java does', async () => {
  const lib = { 'p/Pet.java': 'package p; public class Pet {}', 'q/Pet.java': 'package q; public class Pet {}', 'q/Cat.java': 'package q; public class Cat { public static class Paw {} }', 'q/Dog.java': 'package q; public class Dog {}' };
  assert.deepEqual(await edges({ ...lib, 'p/A.java': 'package p; import q.*; class A { Pet a; Cat b; }' }, 'p/A.java'), { 'p/Pet.java': 'package', 'q/Cat.java': 'wildcard' });
  assert.deepEqual(await edges({ ...lib, 'p/A.java': 'package p; import q.Pet; class A { Pet a; }' }, 'p/A.java'), { 'q/Pet.java': 'import' });
  assert.deepEqual(await edges({ ...lib, 'p/A.java': 'package p; class A { class Pet {} Pet a; q.Dog d; }' }, 'p/A.java'), { 'q/Dog.java': 'qualified' });
  assert.deepEqual(await edges({ ...lib, 'p/A.java': 'package p; class A<Pet> { Pet a; }' }, 'p/A.java'), {});
  assert.deepEqual(await edges({ ...lib, 'p/A.java': 'package p; import q.Cat; class A extends Cat { Paw a; }' }, 'p/A.java'), { 'q/Cat.java': 'import' });
  assert.deepEqual(await edges({ ...lib, 'p/A.java': 'package p; import org.x.Pet; class A { Pet a; }' }, 'p/A.java'), {});
});

test('expressions name types too, and the nearest of two modules wins', async () => {
  const src = { 'm/p/Util.java': 'package p; class Util {}', 'n/p/Util.java': 'package p; class Util {}', 'n/p/A.java': 'package p; class A { int x = Util.of(1); }' };
  assert.deepEqual(await edges(src, 'n/p/A.java'), { 'n/p/Util.java': 'package' });
});

test('an injection point is told by what fills it', async () => {
  const index = await indexOf({
    'Pay.java': 'package p; interface Pay {}',
    'CardPay.java': 'package p; @Component class CardPay implements Pay {}',
    'FakePay.java': 'package p; class FakePay implements Pay {}',
    'Log.java': 'package p; interface Log {}',
    'Conf.java': 'package p; @Configuration class Conf { @Bean Log log() { return new FileLog(); } @Bean Mail mail() { return make(); } }',
    'FileLog.java': 'package p; class FileLog implements Log {}',
    'Mail.java': 'package p; interface Mail {}',
    'Repo.java': 'package p; interface Repo {}',
    'Props.java': 'package p; @ConfigurationProperties class Props {}',
    'Rule.java': 'package p; interface Rule {}',
    'R1.java': 'package p; @Service class R1 implements Rule {}',
    'R2.java': 'package p; @Service class R2 implements Rule {}',
    'Shop.java': 'package p; @Service @RequiredArgsConstructor class Shop { final Pay a; final Log b; final Mail c; final Repo d; final Props e; final List<Rule> f; final Clock g; static final Pay NO = null; int n; }',
  });
  const got = Object.fromEntries(springInjections(index).map((p) => [p.wants, [p.class, p.impls]]));
  assert.deepEqual(got, {
    Pay: ['one', ['CardPay.java']], Log: ['one', ['FileLog.java']], Mail: ['config', []], Repo: ['none', []],
    Props: ['itself', ['Props.java']], Rule: ['many', ['R1.java', 'R2.java']], Clock: ['outside', []],
  });
});

test('constructors, fields and setters are read as Spring reads them', async () => {
  const index = await indexOf({
    'A.java': 'package p; class A {}',
    'One.java': 'package p; @Service class One { One(A a) {} }',
    'Two.java': 'package p; @Service class Two { Two() {} Two(A a) {} }',
    'Three.java': 'package p; @Service class Three { @Autowired A a; @Autowired void set(A b) {} A plain; }',
    'Four.java': 'package p; class Four { @Autowired A a; }',
  });
  assert.deepEqual(springInjections(index).map((p) => `${p.file} ${p.how}`), ['One.java constructor', 'Three.java field', 'Three.java method']);
});

test('a bean behind a type of a library is told by the whole name, and settings are no such bean', async () => {
  const index = await indexOf({
    'Mail.java': 'package p; import org.lib.Sender; @Service class Mail implements Sender {}',
    'Props.java': 'package p; import org.lib.Validator; @ConfigurationProperties class Props implements Validator {}',
    'Conf.java': 'package p; import org.lib.Clock; @Configuration class Conf { @Bean Clock c() { return new Tick(); } }',
    'Tick.java': 'package p; class Tick extends Base {}',
    'A.java': 'package p; import org.lib.*; import org.lib.Sender; import org.lib.Validator; import org.lib.Clock; @Service class A { A(Sender a, Validator b, Clock c) {} }',
    'B.java': 'package p; import org.other.Sender; @Service class B { B(Sender a) {} }',
    'C.java': 'package p; import org.lib.*; @Service class C { C(Sender a) {} }',
  });
  assert.deepEqual(springInjections(index).map((p) => `${p.file} ${p.wants} ${p.class} ${p.impls}`),
    ['A.java Sender one Mail.java', 'A.java Validator outside ', 'A.java Clock one Tick.java', 'B.java Sender outside ', 'C.java Sender outside ']);
});

test('a type of a library is `config` where a method returns it and writes no class', async () => {
  const of = async (made) => springInjections(await indexOf({
    'Mail.java': 'package p; import org.lib.Sender; class Mail implements Sender {}',
    'Conf.java': `package p; import org.lib.Sender; import org.lib.LibSender; @Configuration class Conf { @Bean Sender s() { return ${made}; } }`,
    'A.java': 'package p; import org.lib.Sender; @Service class A { A(Sender a) {} }',
  })).map((p) => `${p.class} ${p.subtypes}`);
  assert.deepEqual([await of('make()'), await of('new LibSender()')], [['config Mail.java'], ['outside ']]);
});
