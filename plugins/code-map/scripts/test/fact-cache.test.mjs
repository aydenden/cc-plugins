import assert from 'node:assert/strict';
import test from 'node:test';

import { blobOid, mergeFacts, planFacts } from '../lib/fact-cache.mjs';
import { extractFacts } from '../lib/facts.mjs';
import { openGrammars } from '../lib/grammars.mjs';

const grammars = await openGrammars();
const needsInstall = grammars ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

const fact = (path, extra = {}) => ({ path, lang: 'typescript', extractor: 'tree-sitter', imports: [], modules: [], uses: [], tags: [], defs: [], refs: [], binds: {}, ...extra });

test('a file whose blob is unchanged reuses its facts; a changed one is parsed again', () => {
  const cached = { salt: 's1', entries: { 'a.ts': { oid: 'aaa', fact: fact('a.ts', { imports: ['./b'] }) }, 'b.ts': { oid: 'bbb', fact: fact('b.ts') } } };
  const plan = planFacts([{ path: 'a.ts', oid: 'aaa' }, { path: 'b.ts', oid: 'b2' }], cached, 's1');
  assert.deepEqual([...plan.reused.keys()], ['a.ts']);
  assert.deepEqual(plan.reused.get('a.ts').imports, ['./b']);
  assert.deepEqual(plan.toParse, ['b.ts']);
});

test('facts written by another extractor, or no cache at all, are parsed again in full', () => {
  const cached = { salt: 'old', entries: { 'a.ts': { oid: 'aaa', fact: fact('a.ts') } } };
  assert.deepEqual(planFacts([{ path: 'a.ts', oid: 'aaa' }], cached, 'new').toParse, ['a.ts']);
  assert.deepEqual(planFacts([{ path: 'a.ts', oid: 'aaa' }], null, 'new').toParse, ['a.ts']);
});

test('merged facts follow the file order, name each language\'s extractor, and the next cache drops deleted files', () => {
  const files = [{ path: 'a.ts', oid: 'a1' }, { path: 'b.py', oid: 'b1' }, { path: 'c.ts', oid: 'c1' }];
  const reused = new Map([['c.ts', fact('c.ts', { extractor: 'regex' })]]);
  const parsed = [fact('b.py', { lang: 'python' }), fact('a.ts')];
  const { facts, extractors, cache } = mergeFacts(files, reused, parsed, 's1');
  assert.deepEqual(facts.map((f) => f.path), ['a.ts', 'b.py', 'c.ts']);
  assert.deepEqual(extractors, { typescript: 'mixed', python: 'tree-sitter' });
  assert.equal(cache.salt, 's1');
  assert.deepEqual(Object.keys(cache.entries), ['a.ts', 'b.py', 'c.ts']);
  assert.equal(cache.entries['b.py'].oid, 'b1');
});

test('an edit of one pack reads again only the files it says something of, before the edit or after', needsInstall, async () => {
  const pack = (name, ...call) => ({ format: 1, name, packages: { [`@wumpus/${name}`]: '*' }, points: [{ call, role: 'read', compare: 'whole', key: 0 }] });
  const texts = { 'glorp.ts': "useGlorp('a');", 'gnarl.ts': "useGnarl('a');", 'dig.ts': "dig('a');", 'none.ts': 'useGlorpish();', 'dig.py': 'dig("a")', 'whole.ts': "import '@wumpus/glorp/x';" };
  const files = Object.keys(texts).map((path) => ({ path, oid: path }));
  const [glorp, gnarl] = [pack('glorp', 'useGlorp'), pack('gnarl', 'useGnarl')];
  const packs = [glorp, gnarl];
  const { facts } = await extractFacts(files.map(({ path }) => ({ path, text: texts[path] })), { grammars, forGraph: true, packs });
  const { cache } = mergeFacts(files, new Map(), facts, 's1', packs);
  const asked = [];
  const again = (now, own = files) => { asked.length = 0; return planFacts(own, JSON.parse(JSON.stringify(cache)), 's1', { packs: now, textOf: (f) => { asked.push(f); return texts[f]; } }).toParse; };

  assert.deepEqual(again(packs), []);
  assert.deepEqual(asked, [], 'with the same packs no file is opened');
  assert.deepEqual(again([pack('glorp', 'useGlorp', 'dig'), gnarl]), ['glorp.ts', 'dig.ts', 'whole.ts']);
  assert.ok(!asked.includes('dig.py'), 'a pack says nothing of Python');
  assert.deepEqual(again([gnarl]), ['glorp.ts', 'whole.ts'], 'a pack that is gone');
  assert.deepEqual(again([...packs, pack('deep', 'dig')]), ['dig.ts'], 'a new one');
  assert.deepEqual(again(packs, files.map((f) => (f.path === 'glorp.ts' ? { ...f, packs: ['gnarl'] } : f))), ['glorp.ts'], 'one that no longer holds for a file');
  assert.deepEqual(planFacts(files, cache, 's1', { packs: [...packs, pack('deep', 'dig')] }).toParse, files.map((f) => f.path).filter((f) => f !== 'dig.py'), 'without the texts any file may be one');
});

test('a file a pack did not hold for is read again once it does', () => {
  const pack = { name: 'glorp', packages: { '@wumpus/glorp': '*' }, points: [{ call: 'useGlorp' }] };
  const files = [{ path: 'old/a.ts', oid: 'a', packs: [] }];
  const { cache } = mergeFacts(files, new Map(), [fact('old/a.ts')], 's1', [pack]);
  const again = (own) => planFacts([own], cache, 's1', { packs: [pack], textOf: () => 'useGlorp(1)' }).toParse;
  assert.deepEqual(again(files[0]), []);
  assert.deepEqual(again({ path: 'old/a.ts', oid: 'a' }), ['old/a.ts']);
});

test('a blob id is the one git gives the same bytes', () => {
  // `printf 'hello\n' | git hash-object --stdin`
  assert.equal(blobOid(Buffer.from('hello\n')), 'ce013625030ba8dba906f756967f9e9ca394464a');
  assert.equal(blobOid(Buffer.alloc(0)), 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
});

test('a file the extractor skipped has no fact and no cache entry', () => {
  const { facts, cache } = mergeFacts([{ path: 'a.ts', oid: 'a1' }, { path: 'x.unknown', oid: 'x1' }], new Map(), [fact('a.ts')], 's1');
  assert.deepEqual(facts.map((f) => f.path), ['a.ts']);
  assert.deepEqual(Object.keys(cache.entries), ['a.ts']);
});

test('the stored facts leave out what is empty in most files and the path they are stored under; read again they are the same', () => {
  const plain = fact('a.ts', { exports: [] });
  const full = fact('b.ts', { imports: ['./a'], defs: [{ name: 'b', kind: 'function' }], binds: { b: ['./a', 'a'] }, exports: [{ name: 'b' }], points: [{ kind: 'http' }] });
  const { cache } = mergeFacts([{ path: 'a.ts', oid: 'a1' }, { path: 'b.ts', oid: 'b1' }], new Map(), [plain, full], 's1');
  assert.deepEqual(cache.entries['a.ts'], { oid: 'a1', fact: { lang: 'typescript', extractor: 'tree-sitter', refs: [] } }, 'an empty list of refs says they were read');
  const { reused } = planFacts([{ path: 'a.ts', oid: 'a1' }, { path: 'b.ts', oid: 'b1' }], JSON.parse(JSON.stringify(cache)), 's1');
  assert.deepEqual([...reused.values()], [plain, full]);
});
