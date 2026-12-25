import assert from 'node:assert/strict';
import test from 'node:test';

import { emit } from '../lib/emit.mjs';

const provenance = {
  version: '9.9.9',
  command: 'focus',
  args: ['--file', 'src/app/b.ts'],
  head: '0123456789abcdef',
  dirty: true,
  builtAt: '2026-01-02T03:04:05.000Z',
  at: '2026-01-02T03:05:00.000Z',
};
const HEADER = 'code-map@9.9.9 focus --file src/app/b.ts | HEAD 0123456(dirty) | graph 2026-01-02T03:04:05.000Z | at 2026-01-02T03:05:00.000Z';

const files = {
  title: 'Who depends on src/app/b.ts',
  nodes: [
    { id: 'src/app/b.ts', role: 'focus', group: 'App' },
    { id: 'src/app/a.ts', role: 'user', group: 'App' },
    { id: 'src/lib/c.ts', role: 'dependency', group: 'Lib' },
  ],
  edges: [
    { from: 'src/app/a.ts', to: 'src/app/b.ts' },
    { from: 'src/app/b.ts', to: 'src/lib/c.ts', label: 'template' },
  ],
};

test('text and json carry the provenance as their first line, mermaid right under its diagram line', () => {
  assert.equal(emit(files, { format: 'text', provenance }).text.split('\n')[0], `# ${HEADER}`);
  assert.deepEqual(JSON.parse(emit(files, { format: 'json', provenance }).text).provenance, { ...provenance, line: HEADER });
  const mermaid = emit(files, { format: 'mermaid', provenance }).text.split('\n');
  assert.equal(mermaid[mermaid.findIndex((l) => l.startsWith('flowchart')) + 1], `%% ${HEADER}`);
});

test('a tree outside git and a result that read no graph say so instead of leaving a field out', () => {
  const line = emit(files, { format: 'text', provenance: { ...provenance, head: null, dirty: false, builtAt: null } }).text.split('\n')[0];
  assert.equal(line, '# code-map@9.9.9 focus --file src/app/b.ts | HEAD none | graph none | at 2026-01-02T03:05:00.000Z');
});

test('text names each file by its path under the directory all of them share, and lists every edge', () => {
  const text = emit(files, { format: 'text', provenance }).text.split('\n').slice(1);
  assert.deepEqual(text, [
    'Who depends on src/app/b.ts',
    'paths under src/',
    '',
    'focus       app/b.ts  [App]',
    'user        app/a.ts  [App]',
    'dependency  lib/c.ts  [Lib]',
    '',
    'app/a.ts -> app/b.ts',
    'app/b.ts -> lib/c.ts  (template)',
  ]);
});

test('json keeps whole paths so another tool can join them to the repo', () => {
  const out = JSON.parse(emit(files, { format: 'json', provenance }).text);
  assert.deepEqual(out.nodes.map((n) => n.id), ['src/app/b.ts', 'src/app/a.ts', 'src/lib/c.ts']);
  assert.deepEqual(out.edges[1], { from: 'src/app/b.ts', to: 'src/lib/c.ts', label: 'template' });
  assert.equal(out.title, 'Who depends on src/app/b.ts');
});

test('mermaid boxes files by group under the short label and keeps the whole path in the id', () => {
  const { text } = emit(files, { format: 'mermaid', provenance });
  assert.match(text, /subgraph grp\d+\["App"\]/);
  assert.match(text, /f_src_app_b_ts\["app\/b\.ts"\]/);
  assert.match(text, /f_src_app_b_ts -->\|template\| f_src_lib_c_ts/);
});

test('an edge with a confidence is a link: mermaid draws a fact thick and an inferred one dotted, text names the inferred', () => {
  const linked = {
    title: 'Path',
    nodes: [{ id: 'web/a.ts', role: 'focus' }, { id: 'srv/b.ts', role: 'dependency' }, { id: 'srv/c.ts', role: 'focus' }],
    edges: [
      { from: 'web/a.ts', to: 'srv/b.ts', label: 'http GET /users', conf: 'fact' },
      { from: 'srv/b.ts', to: 'srv/c.ts', label: 'state user', conf: 'inferred' },
    ],
  };
  const { text } = emit(linked, { format: 'mermaid', provenance });
  assert.match(text, /f_web_a_ts ==>\|http GET \/users\| f_srv_b_ts/);
  assert.match(text, /f_srv_b_ts -\.->\|state user\| f_srv_c_ts/);
  assert.deepEqual(emit(linked, { format: 'text', provenance }).text.split('\n').slice(-2), [
    'web/a.ts -> srv/b.ts  (http GET /users)',
    'srv/b.ts -> srv/c.ts  (state user, inferred)',
  ]);
});

test('mermaid draws at most the file limit and says how many it left off; text and json leave none off', () => {
  const many = { title: 't', nodes: Array.from({ length: 45 }, (_, i) => ({ id: `d/f${i}.ts`, role: 'user' })), edges: [] };
  assert.equal(emit(many, { format: 'mermaid', provenance }).dropped, 5);
  assert.equal(emit(many, { format: 'text', provenance }).dropped, 0);
});

test('a result already drawn as mermaid only gains the provenance line', () => {
  const drawn = { mermaid: '---\ntitle: x\n---\nstateDiagram-v2\n  [*] --> a', title: 'x', nodes: [], edges: [] };
  assert.equal(emit(drawn, { format: 'mermaid', provenance }).text, `---\ntitle: x\n---\nstateDiagram-v2\n%% ${HEADER}\n  [*] --> a`);
});

test('a ranked list keeps its counts in text', () => {
  const ranked = { title: 'Hubs', nodes: [{ id: 'src/x.ts', role: 'in', count: 12 }, { id: 'src/y/z.ts', role: 'out', count: 3 }], edges: [] };
  const lines = emit(ranked, { format: 'text', provenance }).text.split('\n');
  assert.deepEqual(lines.slice(4, 6), ['in   12  x.ts', 'out   3  y/z.ts']);
});

test('an unknown format is refused by name', () => {
  assert.throws(() => emit(files, { format: 'svg', provenance }), /format "svg".*mermaid \| text \| json/);
});

test('an arrow that came or went says so in text, and carries the imports behind it in JSON', () => {
  const result = {
    nodes: [{ id: 'web', label: 'Web' }, { id: 'db', label: 'DB' }],
    edges: [{ from: 'web', to: 'db', change: 'born', imports: ['web/a.ts -> db/d.ts'] }, { from: 'db', to: 'web', change: 'gone', imports: ['db/d.ts -> npm web'] }],
  };
  const text = emit(result, { format: 'text' }).text;
  assert.match(text, /^Web -> DB {2}\(new\)$/m);
  assert.match(text, /^DB -> Web {2}\(gone\)$/m);
  assert.deepEqual(JSON.parse(emit(result, { format: 'json' }).text).edges, result.edges);
});
