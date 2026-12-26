// The states of an injected class: read from a registration (fact), guessed from `implements` (inferred),
// several at once (ambiguous), or not found — which is never silence.
import assert from 'node:assert/strict';
import test from 'node:test';

import { pairInjections } from '../lib/di.mjs';

const iface = (name, more = {}) => ({ name, line: 1, abstract: true, ...more });
const cls = (name, more = {}) => ({ name, line: 1, ...more });
const unit = (file, { types = [], wants = [], gives = [] }) => ({ file, types, wants, gives });
// every name is unique here, so the file declaring it answers a lookup
const pair = (units, opts) => {
  const owner = new Map(units.flatMap((u) => u.types.map((t) => [t.name, u.file])));
  return pairInjections(units, (_file, ref) => (owner.has(ref) ? { file: owner.get(ref), name: ref } : null), opts);
};
const arrows = (r) => r.links.map((l) => `${l.from.file}:${l.from.line} -> ${l.to.file} ${l.kind} ${l.key} ${l.conf}${l.ambiguous ? ' ?' : ''}`);
const gaps = (r) => r.unresolved.map((u) => `${u.point.file}:${u.point.line} ${u.point.kind} ${u.point.key} ${u.why}`);

const PORT = unit('Port.java', { types: [iface('Port')] });
const ASKS = unit('Shop.java', { types: [cls('Shop', { bean: true })], wants: [{ type: 'Port', line: 7, by: 'Shop' }] });

test('a registered class is a fact', () => {
  const r = pair([PORT, ASKS, unit('Impl.java', { types: [cls('Impl', { supers: ['Port'], bean: true })] })]);
  assert.deepEqual(arrows(r), ['Shop.java:7 -> Impl.java di Port fact']);
  assert.deepEqual(gaps(r), []);
});

test('a class found by implements alone is inferred', () => {
  const r = pair([PORT, ASKS, unit('Impl.java', { types: [cls('Impl', { supers: ['Port'] })] })]);
  assert.deepEqual(arrows(r), ['Shop.java:7 -> Impl.java di Port inferred']);
});

test('one fact keeps every guess out', () => {
  const r = pair([PORT, ASKS, unit('Impl.java', { types: [cls('Impl', { supers: ['Port'], bean: true })] }), unit('Fake.java', { types: [cls('Fake', { supers: ['Port'] })] })]);
  assert.deepEqual(arrows(r), ['Shop.java:7 -> Impl.java di Port fact']);
});

test('several classes are candidates, facts and guesses alike', () => {
  const two = (bean) => ['A', 'B'].map((n) => unit(`${n}.java`, { types: [cls(n, { supers: ['Port'], ...(bean && { bean }) })] }));
  assert.deepEqual(arrows(pair([PORT, ASKS, ...two(true)])), ['Shop.java:7 -> A.java di Port fact ?', 'Shop.java:7 -> B.java di Port fact ?']);
  assert.deepEqual(arrows(pair([PORT, ASKS, ...two(false)])), ['Shop.java:7 -> A.java di Port inferred ?', 'Shop.java:7 -> B.java di Port inferred ?']);
});

test('a class is reached through the types between it and the one asked for', () => {
  const r = pair([PORT, ASKS, unit('Base.java', { types: [cls('Base', { supers: ['Port'], abstract: true })] }), unit('Impl.java', { types: [cls('Impl', { supers: ['Base'], bean: true })] })]);
  assert.deepEqual(arrows(r), ['Shop.java:7 -> Impl.java di Port fact']);
});

test('nothing registered and nothing implementing it: no-binding', () => {
  const r = pair([PORT, ASKS]);
  assert.deepEqual(arrows(r), []);
  assert.deepEqual(gaps(r), ['Shop.java:7 di Port no-binding']);
  assert.equal(r.unresolved[0].point.of, 'Port.java', 'the file declaring the type is told too');
});

test('a registration that does not write the class: a guess when there is one, else no-class', () => {
  const config = unit('Config.java', { types: [cls('Config', { bean: true })], gives: [{ returns: 'Port', makes: [], line: 3 }] });
  assert.deepEqual(gaps(pair([PORT, ASKS, config])), ['Shop.java:7 di Port no-class']);
  const r = pair([PORT, ASKS, config, unit('Impl.java', { types: [cls('Impl', { supers: ['Port'] })] })]);
  assert.deepEqual([arrows(r), gaps(r)], [['Shop.java:7 -> Impl.java di Port inferred'], []]);
});

test('a registration writing the class, or returning a concrete one, is a fact', () => {
  const impl = unit('Impl.java', { types: [cls('Impl', { supers: ['Port'] })] });
  for (const give of [{ returns: 'Port', makes: ['Impl'], line: 3 }, { returns: 'Impl', makes: [], line: 3 }, { returns: 'Impl', makes: ['OutsideThing'], line: 3 }]) {
    assert.deepEqual(arrows(pair([PORT, ASKS, impl, unit('Config.java', { gives: [give] })])), ['Shop.java:7 -> Impl.java di Port fact']);
  }
});

test('a class asked for by its own type needs no link, and is not missing', () => {
  const asks = unit('Shop.java', { types: [cls('Shop', { bean: true })], wants: [{ type: 'Impl', line: 7, by: 'Shop' }] });
  for (const bean of [{ bean: true }, {}]) {
    const r = pair([asks, unit('Impl.java', { types: [cls('Impl', bean)] })]);
    assert.deepEqual([arrows(r), gaps(r)], [[], []]);
  }
});

test('a type outside the repo is not recorded', () => {
  const r = pair([unit('Shop.java', { types: [cls('Shop', { bean: true })], wants: [{ type: 'DataSource', line: 7, by: 'Shop' }] })]);
  assert.deepEqual([arrows(r), gaps(r)], [[], []]);
});

test('a constructor is injected only in a class the container makes', () => {
  const impl = unit('Impl.java', { types: [cls('Impl', { supers: ['Port'], bean: true })] });
  const plain = unit('Shop.java', { types: [cls('Shop')], wants: [{ type: 'Port', line: 7, by: 'Shop' }] });
  assert.deepEqual(arrows(pair([PORT, plain, impl])), []);
  const marked = unit('Shop.java', { types: [cls('Shop')], wants: [{ type: 'Port', line: 7 }] });
  assert.deepEqual(arrows(pair([PORT, marked, impl])), ['Shop.java:7 -> Impl.java di Port fact'], 'an annotation on the field says so by itself');
});

test('an annotation of the repo that carries a stereotype registers as the stereotype does', () => {
  const ann = unit('UseCase.java', { types: [iface('UseCase', { bean: true })] });
  const outer = unit('Loud.java', { types: [iface('Loud', { anns: ['UseCase', 'Loud'] })] });
  const r = pair([PORT, ann, outer, unit('Shop.java', { types: [cls('Shop', { anns: ['Loud'] })], wants: [{ type: 'Port', line: 7, by: 'Shop' }] }),
    unit('Impl.java', { types: [cls('Impl', { supers: ['Port'], anns: ['UseCase'] })] })]);
  assert.deepEqual(arrows(r), ['Shop.java:7 -> Impl.java di Port fact']);
});

test('one file asking twice for one type is one link', () => {
  const asks = unit('Shop.java', { types: [cls('Shop', { bean: true })], wants: [{ type: 'Port', line: 7, by: 'Shop' }, { type: 'Port', line: 9 }] });
  assert.deepEqual(arrows(pair([PORT, asks, unit('Impl.java', { types: [cls('Impl', { supers: ['Port'], bean: true })] })])), ['Shop.java:7 -> Impl.java di Port fact']);
  assert.deepEqual(gaps(pair([PORT, asks])), ['Shop.java:7 di Port no-binding']);
});

test('a registered implementation nobody was found to ask for is told apart from one that is asked for', () => {
  const impl = unit('Impl.java', { types: [cls('Impl', { supers: ['Port'], bean: true })] });
  assert.deepEqual(pair([PORT, impl]).unasked, [{ file: 'Impl.java', line: 1, name: 'Impl' }]);
  assert.deepEqual(pair([PORT, ASKS, impl]).unasked, []);
  assert.deepEqual(pair([unit('Web.java', { types: [cls('Web', { bean: true })] })]).unasked, [], 'a class that implements nothing is no implementation');
});

test('types that inherit each other in a circle end', () => {
  const r = pair([unit('A.java', { types: [iface('A', { supers: ['B'] })] }), unit('B.java', { types: [iface('B', { supers: ['A'] })] }),
    unit('Shop.java', { wants: [{ type: 'A', line: 2 }] })]);
  assert.deepEqual(gaps(r), ['Shop.java:2 di A no-binding']);
});

test('an absence may be claimed only when every file was read and everything asked for was found', () => {
  const impl = unit('Impl.java', { types: [cls('Impl', { supers: ['Port'], bean: true })] });
  assert.deepEqual(pair([PORT, ASKS, impl]).coverage, { complete: true, gaps: [] });
  assert.deepEqual(pair([PORT, ASKS], { unread: ['Old.java'] }).coverage, { complete: false, gaps: [{ file: 'Old.java', why: 'unread' }, { file: 'Shop.java', why: 'no-binding' }] });
});

test('a type of a package joins the class registered for it, and is neither guessed nor missing', () => {
  const opts = { packaged: (_file, ref) => (ref === 'Sender' ? 'org.lib.Sender' : null) };
  const asks = unit('Shop.java', { types: [cls('Shop', { bean: true })], wants: [{ type: 'Sender', line: 7, by: 'Shop' }] });
  const impl = (more) => unit('Mail.java', { types: [cls('Mail', { supers: ['Sender'], ...more })] });
  assert.deepEqual(arrows(pair([asks, impl({ bean: true })], opts)), ['Shop.java:7 -> Mail.java di Sender fact']);
  const r = pair([asks, impl()], opts);
  assert.deepEqual([arrows(r), gaps(r), r.coverage.complete], [[], [], true]);
  assert.deepEqual(arrows(pair([asks, impl({ bean: true })], { ...opts, together: () => false })), [], 'no program holds both');
});
