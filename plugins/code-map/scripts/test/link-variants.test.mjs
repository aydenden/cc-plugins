// The rows of link-forms.mjs that make links, each written the other ways link-variants.mjs knows: the links stay.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { extractFacts } from '../lib/facts.mjs';
import { openGrammars } from '../lib/grammars.mjs';
import { buildGraph, isManifest, makeContext } from '../lib/graph.mjs';
import { FORMS, wrongIn } from './link-forms.mjs';
import { VARIANTS } from './link-variants.mjs';

const installed = fileURLToPath(new URL('../../node_modules', import.meta.url));
const needsInstall = fs.existsSync(`${installed}/web-tree-sitter`) ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

// opened once: each opening takes room in the parser that is not given back
let opened;
const grammarsOnce = () => (opened ??= openGrammars(installed));

const NOT_NAMED_SO = 'a function whose name does not say it sends is followed only where a URL is written in the call or its module is plainly of the repository, or the cached facts would swell';
const A_VALUE = 'past the start of a key a call is a value, whatever it returns';
/** Variants that mean something else to the extractor on purpose, by variant and row, with the reason. */
const UNFIT = {
  alias: { 'fetch-wrapped-options': NOT_NAMED_SO, 'fetch-wrapped-twice': NOT_NAMED_SO },
  constant: { 'fetch-wrapped-options': NOT_NAMED_SO, 'fetch-wrapped-twice': NOT_NAMED_SO },
  imported: { 'fetch-wrapped-options': NOT_NAMED_SO, 'fetch-wrapped-twice': NOT_NAMED_SO },
  member: { 'fetch-wrapped-options': NOT_NAMED_SO, 'fetch-wrapped-twice': NOT_NAMED_SO },
  function: {
    'fetch-wrapped-options': NOT_NAMED_SO, 'fetch-wrapped-twice': NOT_NAMED_SO,
    'tanstack-options-spread': A_VALUE, 'angular-environment-base': A_VALUE, 'angular-http-resource-built': A_VALUE,
  },
};

const NAMESPACE_CALL = 'a request function called on a namespace is not followed';
const FAR_NAME = 'a constant of another file is not followed in the name of a thunk, a tag or an event';
const WHOLE_URL = 'a base is put before a whole URL that a constant holds';
const far = Object.fromEntries(['rtk-thunk', 'rtk-thunk-namespace', 'rtk-query', 'signalr'].map((id) => [id, FAR_NAME]));
/** Variants known to lose or make up a link, by variant and row, with what is missing in the extractor. */
const GAPS = {
  namespace: { 'fetch-wrapped': NAMESPACE_CALL, 'fetch-wrapped-base': NAMESPACE_CALL, 'fetch-wrapped-twice': NAMESPACE_CALL },
  constant: { 'call-own-base': WHOLE_URL },
  imported: { ...far, 'call-own-base': WHOLE_URL },
  function: { ...far, 'call-own-base': WHOLE_URL },
  member: { ...far, 'call-own-base': WHOLE_URL },
  method: { 'fetch-wrapped-options': 'a method a constant holds is taken for GET' },
};

const LINKING = Object.entries(FORMS).filter(([, row]) => row.links?.length);

/** What a row written another way gets wrong; its outcome is told at the paths the variant gives its files. */
async function wrongAs({ path = (f) => f }, row, files) {
  const at = (outcome) => outcome.replace(/(^| -> )(\S+:\d+)/g, (_, before, site) => before + path(site));
  const sources = Object.entries(files).map(([file, lines]) => ({ path: file, text: lines.join('\n') }));
  const extracted = await extractFacts(sources, { grammars: await grammarsOnce(), forGraph: true });
  const graph = buildGraph(extracted, makeContext(sources.map((s) => s.path), Object.fromEntries(sources.filter((s) => isManifest(s.path)).map((s) => [s.path, s.text]))));
  return wrongIn({
    files, links: row.links.map(at), unresolved: row.unresolved?.map(at),
    excluded: Object.fromEntries(Object.entries(row.excluded ?? {}).map(([site, why]) => [at(site), why])),
  }, extracted.facts, graph);
}

for (const [name, variant] of Object.entries(VARIANTS)) {
  test(`the links are the same with ${variant.does} [${name}]`, needsInstall, async () => {
    let made = 0;
    for (const [id, row] of LINKING) {
      const files = variant.make(row.files);
      if (!files) continue;
      made++;
      const wrong = await wrongAs(variant, row, files);
      const known = UNFIT[name]?.[id] ?? GAPS[name]?.[id];
      if (known) assert.notDeepEqual(wrong, {}, `${id} is right as well: remove its entry (${known})`);
      else assert.deepEqual(wrong, {}, `${id}\n${Object.entries(files).map(([file, lines]) => `-- ${file}\n${lines.join('\n')}`).join('\n')}`);
    }
    assert.ok(made, 'no row has anything this variant changes');
  });
}

test('an exception names a row the variant changes', () => {
  for (const [name, rows] of [...Object.entries(UNFIT), ...Object.entries(GAPS)]) for (const id of Object.keys(rows)) {
    assert.ok(FORMS[id]?.links?.length && VARIANTS[name].make(FORMS[id].files), `${name} of ${id}`);
  }
});

test('a variant changes the lines it means to, each at its number', () => {
  const files = { 'a.ts': ["import { key, load as go } from './b';", "export const a = () => go(key, { key: 'key' }); // @http"], 'b.ts': ["export const key = '/x';"] };
  assert.deepEqual(VARIANTS.renamed.make(files)['a.ts'], ["import { key as keyToo, load as goToo } from './b';", "export const a = () => goToo(keyToo, { key: 'key' }); // @http"]);
  assert.deepEqual(VARIANTS.namespace.make(files)['a.ts'], ["import * as Ns0 from './b';", "export const a = () => Ns0.load(Ns0.key, { key: 'key' }); // @http"]);
  assert.equal(VARIANTS.renamed.make({ 'b.ts': files['b.ts'] }), null);
  for (const [id, row] of LINKING) for (const [name, { make, path = (f) => f }] of Object.entries(VARIANTS)) {
    const changed = make(row.files);
    if (changed) for (const [file, lines] of Object.entries(row.files)) assert.equal(changed[path(file)].length, lines.length, `${name} of ${id}: ${file}`);
  }
});
