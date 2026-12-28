// The constants and functions a JavaScript or TypeScript file declares, kept as data other files can follow.
import assert from 'node:assert/strict';
import test from 'node:test';

import { extractFacts } from '../lib/facts.mjs';
import { openGrammars } from '../lib/grammars.mjs';

const grammars = await openGrammars();
const needsInstall = grammars ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

/** The values of one file; `{}` when the fact carries none. */
async function valuesOf(text, path = 'keys.ts') {
  const { facts } = await extractFacts([{ path, text }], { grammars, forGraph: true });
  return facts[0].values ?? {};
}
/** What `const x = …` is kept as. */
const valueOf = async (code) => (await valuesOf(`const x = ${code};`)).x;

const text = (s) => ({ text: s });
const ref = (s) => ({ ref: s });

test('an array keeps its cells in place, with what is spread and what is not known', needsInstall, async () => {
  assert.deepEqual(await valueOf("['todo', id, ...rest, 3 > 2] as const"), { list: [text('todo'), ref('id'), { spread: ref('rest') }, null] });
});

test('an object keeps its members, nested ones, and the objects spread into it', needsInstall, async () => {
  assert.deepEqual(await valueOf("{ all: ['a'], 'in-quotes': 'b', sub: { c: 'c' }, short, ...base }"), {
    obj: { all: { list: [text('a')] }, 'in-quotes': text('b'), sub: { obj: { c: text('c') } }, short: ref('short') }, with: [ref('base')],
  });
});

test('a template and a sum keep their parts in order', needsInstall, async () => {
  assert.deepEqual(await valueOf('`${base}/users/${1 > 2}`'), { tmpl: [ref('base'), '/users/', null] });
  assert.deepEqual(await valueOf("base + '/users'"), { tmpl: [ref('base'), '/users'] });
  assert.deepEqual(await valueOf('`plain`'), text('plain'));
});

test('a member and an element of what a call returns', needsInstall, async () => {
  assert.deepEqual(await valueOf("make('a').key"), { of: { call: 'make', args: [text('a')] }, at: 'key' });
  assert.deepEqual(await valueOf("make('a')[1]"), { of: { call: 'make', args: [text('a')] }, at: 1 });
  assert.deepEqual(await valueOf('keys.all.key'), ref('keys.all.key'));
});

test('of an array a function passed along gives, an object is a cell not known', needsInstall, async () => {
  assert.deepEqual(await valueOf("createQueryKeys('todos', { list: (f) => ({ queryKey: [{ f }] }), rows: [{ a: 1 }] })"),
    { call: 'createQueryKeys', args: [text('todos'), { obj: { list: { fn: [{ obj: { queryKey: { list: [null] } } }] }, rows: null } }] });
});

test('names taken apart from a value lead to their part of it', needsInstall, async () => {
  const made = { call: 'make', args: [text('a')] };
  assert.deepEqual(await valuesOf("export const [a, , b] = make('a');"), { a: { of: made, at: 0 }, b: { of: made, at: 2 } });
  assert.deepEqual(await valuesOf('export const { add, remove: drop } = slice.actions;'), { add: ref('slice.actions.add'), drop: ref('slice.actions.remove') });
});

test('a function is what it returns, with its parameters by position', needsInstall, async () => {
  assert.deepEqual(await valueOf("(id) => ['todo', id]"), { fn: [{ list: [text('todo'), { param: 0, id: true }] }] });
  assert.deepEqual(await valueOf("({ id }, ...more) => ['todo', id, more]"), { fn: [{ list: [text('todo'), { of: { param: 0 }, at: 'id' }, { param: 1, rest: true }] }] });
  assert.deepEqual(await valueOf("(q) => ['todo', q.page]"), { fn: [{ list: [text('todo'), { of: { param: 0 }, at: 'page' }] }] });
  assert.deepEqual(await valuesOf("export function key(id: string) { const root = 'todo'; if (!id) return [root]; return [root, id]; }"), {
    key: { fn: [{ list: [text('todo')] }, { list: [text('todo'), { param: 0, id: true }] }] },
  });
  assert.deepEqual(await valuesOf("export function key(id = 1) { return ['todo', id]; }", 'keys.js'), { key: { fn: [{ list: [text('todo'), { param: 0 }] }] } });
});

test('an answer or a side that is not known is said to be there; nothing returned is no answer', needsInstall, async () => {
  assert.deepEqual(await valueOf("(id) => { if (!id) return null; if (id > 1) return id > 2; return ['a']; }"), { fn: [{ list: [text('a')] }, null] });
  assert.deepEqual(await valueOf("(id) => { if (!id) return; return ['a']; }"), { fn: [{ list: [text('a')] }] });
  assert.deepEqual(await valueOf("on ? ['a'] : 1 > 2"), { any: [{ list: [text('a')] }, null] });
  assert.deepEqual(await valueOf("on ? ['a'] : undefined"), { list: [text('a')] });
});

test('a getter is its value, a method a function', needsInstall, async () => {
  assert.deepEqual(await valueOf("{ get all() { return ['a']; }, one(id) { return ['a', id]; } }"), {
    obj: { all: { list: [text('a')] }, one: { fn: [{ list: [text('a'), { param: 0, id: true }] }] } },
  });
});

test('a name of the function around is never taken for one of the file', needsInstall, async () => {
  assert.deepEqual(await valueOf("(root) => (id) => ['todo', root, id]"), { fn: [{ fn: [{ list: [text('todo'), null, { param: 0, id: true }] }] }] });
  assert.deepEqual(await valuesOf("function f() { for (const root of all) return ['todo', root]; }"), { f: { fn: [{ list: [text('todo'), null] }] } });
});

test('what changes after it is made is not known', needsInstall, async () => {
  assert.deepEqual(await valuesOf("export const f = (id) => { const parts = ['todo']; if (id) parts.push(id); return parts; };"), {});
  assert.deepEqual(await valuesOf("let base = '/a'; base = '/b';"), {});
  assert.deepEqual(await valuesOf("const keys = { a: 'a' }; keys.a = 'b';"), {});
  assert.deepEqual(await valuesOf("export const f = (id) => { let key = 'a'; key += id; return ['todo', key]; };"), { f: { fn: [{ list: [text('todo'), null] }] } });
  assert.deepEqual(await valuesOf("let base = '/a'; if (base >= 1 || base == 2) go(base);"), { base: text('/a') });
  assert.deepEqual(await valuesOf("const base = '/a'; const f = ({ base = 'none' }) => { go(base); };"), { base: text('/a') }, 'a constant is never set again: another of its name is');
  assert.deepEqual(await valuesOf("const keys = { all: ['a'] }; keys.all = ['b'];"), {}, 'what a constant holds may change');
  assert.deepEqual(await valuesOf("const f = () => { const key = 'a'; g((key = 1) => key); return ['todo', key]; };"), { f: { fn: [{ list: [text('todo'), text('a')] }] } });
});

test('members of an enum and static fields stand under their type', needsInstall, async () => {
  assert.deepEqual(await valuesOf("enum Key { Todo = 'todo', N = 1 } class Keys { static all = ['a']; own = 'b'; }"), { 'Key.Todo': text('todo'), 'Keys.all': { list: [text('a')] } });
});

test('what a module exports by default, under a name or not', needsInstall, async () => {
  assert.deepEqual(await valuesOf("const keys = ['a']; export default keys;"), { keys: { list: [text('a')] }, default: ref('keys') });
  assert.deepEqual(await valuesOf("export default { all: ['a'] };"), { default: { obj: { all: { list: [text('a')] } } } });
});

test('what can be no key is left out: it would swell the cached facts', needsInstall, async () => {
  assert.deepEqual(await valuesOf(`
    export const columns = [{ header: 'Name' }, { header: 'Age' }];
    export const long = '${'x'.repeat(121)}';
    export const count = 3;
    export const log = () => { console.log('a'); };
    const lib = require('./lib'); const parsed = JSON.parse('[]'); const merged = Object.assign({}, { a: 'a' });
    export const make = () => new Wumpus();
    export const later = async () => ['a']; const wrapped = wrap(async () => ['a']);
    export function useTodos() { return useQuery({ queryKey: ['todo'] }); }
    export function TodoList() { return cond ? 'a' : 'b'; }
  `), {});
});

test('a string of several lines and a table too large to be keys are left out', needsInstall, async () => {
  assert.deepEqual(await valuesOf("const code = `a\nb`; const cases = [`a\nb`, 'c']; const page = `${head}\nb`;"), {});
  const table = (n) => `{ ${Array.from({ length: n }, (_, i) => `k${i}: 'value ${i}'`).join(', ')} }`;
  assert.equal(Object.keys((await valueOf(table(100))).obj).length, 100);
  assert.equal(await valueOf(table(1000)), undefined);
  const factory = `{ label: 'x', ${Array.from({ length: 300 }, (_, i) => `k${i}: (id) => ['key ${i}', id]`).join(', ')} }`;
  const kept = Object.keys((await valueOf(factory)).obj);
  assert.deepEqual([kept.length, kept[0]], [300, 'k0'], 'a large key factory keeps what gives a key');
});

test('of what a function returns only what a key can start with is kept', needsInstall, async () => {
  assert.deepEqual(await valuesOf("export const f = (a) => ({ id: a.id, a, n: 1 }); export const id = (t) => t.id;"), {});
  assert.deepEqual(await valueOf("(id) => ({ queryKey: ['todo', id], id })"), { fn: [{ obj: { queryKey: { list: [text('todo'), { param: 0, id: true }] } } }] });
  assert.deepEqual(await valueOf("(x) => x"), { fn: [{ param: 0 }] });
});

test('a function too large or with too many answers to be a key is left out, and so is a table of rows', needsInstall, async () => {
  const cases = (n) => `(a) => { switch (a) { ${Array.from({ length: n }, (_, i) => `case ${i}: return ['k${i}'];`).join(' ')} } }`;
  assert.equal((await valueOf(cases(4))).fn.length, 4);
  assert.equal(await valueOf(cases(5)), undefined);
  assert.equal(await valueOf(`() => ({ ${Array.from({ length: 40 }, (_, i) => `name${i}: 'value ${i}'`).join(', ')} })`), undefined);
  assert.equal(await valueOf("(a) => ({ ...a })"), undefined);
  assert.equal(await valueOf("[['a', 'A'], ['b', 'B']]"), undefined);
});

test('a function handed to a call is kept only where it returns an array', needsInstall, async () => {
  assert.equal(await valueOf("wrap(async (req) => { return json({ ok: 'yes' }); })"), undefined, 'and a call given nothing known makes nothing known');
  assert.deepEqual(await valueOf('keyOf()'), { call: 'keyOf' });
  assert.deepEqual(await valueOf("makeKeys('todo', { list: (page) => [page], one: (id) => ({ queryKey: [id] }), ask: () => get('/a') })"), {
    call: 'makeKeys', args: [text('todo'), { obj: { list: { fn: [{ list: [{ param: 0 }] }] }, one: { fn: [{ obj: { queryKey: { list: [{ param: 0, id: true }] } } }] }, ask: null } }],
  });
});

test('names given to a call with nothing beside them to be named by are left out', needsInstall, async () => {
  assert.deepEqual(await valueOf("shape({ id: 1, tags: list(['a']), box: { width: 2, align: 'left' } })"), { call: 'shape', args: [{ obj: { tags: { call: 'list', args: [{ list: [text('a')] }] }, box: { obj: { align: text('left') } } } }] });
});

test('an array the language is told to keep as it is stays', needsInstall, async () => {
  assert.deepEqual(await valueOf("Object.freeze(['a'])"), { call: 'Object.freeze', args: [{ list: [text('a')] }] });
});

test('what a library is told to make keeps the names it is given, known or not', needsInstall, async () => {
  assert.deepEqual(await valueOf("createQueryKeys('todo', { all: null })"), { call: 'createQueryKeys', args: [text('todo'), { obj: { all: null } }] });
  assert.deepEqual(await valueOf("createSlice({ name: 'todo', reducers: { add(state) { state.n += 1; }, drop: adapter.removeOne } })"), {
    call: 'createSlice', args: [{ obj: { name: text('todo'), reducers: { obj: { add: null, drop: ref('adapter.removeOne') } } } }],
  });
});
