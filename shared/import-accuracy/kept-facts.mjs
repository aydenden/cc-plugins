/**
 * The facts code-map read from the pinned repositories, kept for every measurement that reads the same
 * file. A fact is used again only while the file's text and the code that reads its language are the
 * same: an edit of the graph reads nothing again, and one of a language's own rules reads that language
 * alone. They lie beside the other results of kept.mjs, and KEPT_RESULTS turns them off or elsewhere too.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { extractorSalt, openRepoCache, writeAtomic } from '../../plugins/code-map/scripts/lib/cache.mjs';
import { MAX_FILE_BYTES, packFact, packsByName, unpackFact } from '../../plugins/code-map/scripts/lib/fact-cache.mjs';
import { extractorsOf } from '../../plugins/code-map/scripts/lib/facts.mjs';
import { BUILT_IN_PACKS } from '../../plugins/code-map/scripts/lib/library-packs.mjs';
import { grammarOf, langOf } from '../../plugins/code-map/scripts/lib/packs.mjs';
import { folderOf, hashOf, readKept, writeKept } from './kept.mjs';

const LIB = new URL('../../plugins/code-map/scripts/lib/', import.meta.url);

// --- The code that reads a language ---

/** The modules facts come from; what they import is followed. */
const ENTRIES = ['facts.mjs', 'grammars.mjs'];
/** Tables with rows of single languages: the rows count for their own language, the rest for all. */
const TABLES = {
  'point-packs.mjs': { name: 'ROWS', reads: (row, family) => row.langs.includes(family) },
  'di-packs.mjs': { name: 'DI_PACKS', reads: (row, family, grammars) => row.grammars.some((g) => grammars.includes(g)) },
};
/** Modules called for the files of one language only (injections.mjs READERS, facts.mjs). */
const READERS = { 'constants-csharp.mjs': 'cs', 'exprs.mjs': 'js', 'fast-endpoints.mjs': 'cs', 'injections-csharp.mjs': 'cs', 'injections-nest.mjs': 'js', 'library-packs.mjs': 'js', 'origins.mjs': 'js', 'pack-rows.mjs': 'js', 'pack-schema.mjs': 'js', 'route-groups.mjs': 'cs', 'urls.mjs': 'js', 'versions.mjs': 'js' };
/** The rules of state libraries, which only JavaScript is read by. */
const PACKS = '../packs/';

/** The text of every module read to make a fact, by name. An import named in a comment is only a type. */
function modulesOf(lib) {
  const texts = new Map();
  const left = ENTRIES.map((f) => new URL(f, lib).href);
  while (left.length) {
    const at = left.pop();
    if (texts.has(at)) continue;
    const text = fs.readFileSync(new URL(at), 'utf8');
    texts.set(at, text);
    const code = text.replace(/^\s*(\/?\*|\/\/).*$/gm, '');
    for (const [, spec] of code.matchAll(/(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)) left.push(new URL(spec, at).href);
  }
  return new Map([...texts].map(([at, text]) => [at.slice(lib.href.length), text]).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** A module's text without the rows of its table. */
function withoutRows(file, text, name) {
  const parts = text.split(new RegExp(`^export const ${name} = \\[\\r?\\n[^]*?^\\];`, 'm'));
  if (parts.length !== 2) throw new Error(`${file}: the rows of ${name} were not found, so what they are kept under is unknown`);
  return parts.join('');
}

const asText = (rows) => JSON.stringify(rows, (key, v) => {
  if (typeof v === 'function') throw new Error(`a row holds a function at ${key}: what it calls would not be seen`);
  return v instanceof RegExp ? String(v) : v;
});

const versionOf = (lib, pkg) => {
  const file = new URL(`../../node_modules/${pkg}/package.json`, lib);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).version : 'none';
};

const codes = new Map();

/**
 * What facts are kept under: a hash of the code reading files of these language families.
 * @param {URL} [lib] the scripts/lib folder of a code-map
 * @returns {Promise<(families: string[]) => string>}
 */
export function factCode(lib = LIB) {
  if (!codes.has(lib.href)) codes.set(lib.href, readCode(lib));
  return codes.get(lib.href);
}

async function readCode(lib) {
  const { FAMILIES } = await import(new URL('points.mjs', lib).href);
  const modules = modulesOf(lib);
  const shared = [process.version, ...['web-tree-sitter', 'tree-sitter-wasm'].map((p) => versionOf(lib, p))];
  for (const [file, text] of modules) if (!READERS[file]) shared.push(file, TABLES[file] ? withoutRows(file, text, TABLES[file].name) : text);
  const tables = await Promise.all(Object.entries(TABLES).map(async ([file, { name, reads }]) => ({ rows: (await import(new URL(file, lib).href))[name], reads })));
  const packs = fs.readdirSync(new URL(PACKS, lib)).sort().flatMap((f) => [f, fs.readFileSync(new URL(PACKS + f, lib), 'utf8')]);
  const own = (family) => {
    const grammars = Object.keys(FAMILIES).filter((g) => FAMILIES[g] === family);
    return [family, ...tables.map(({ rows, reads }) => asText(rows.filter((r) => reads(r, family, grammars)))),
      ...Object.keys(READERS).filter((f) => READERS[f] === family).map((f) => modules.get(f)), ...(family === 'js' ? packs : [])];
  };
  return (families) => hashOf(...shared, ...families.flatMap(own));
}

// --- The languages a file may hold ---

const ALL = ['cs', 'java', 'js', 'kt', 'py'];
/** Grammars whose files hold no code of another language. */
const PLAIN = { c_sharp: 'cs', java: 'java', kotlin: 'kt', python: 'py' };
/** Grammars whose files hold JavaScript, and others only where the text names them (```csharp`…` ```). */
const WEB = new Set(['javascript', 'typescript', 'tsx', 'vue', 'svelte', 'astro', 'angular', 'css']);
const NAMED = { cs: /c_?sharp|c#/i, py: /python/i };

/**
 * The language families whose rules may read a part of a file.
 * @param {string} file @param {string} text
 * @returns {string[]} sorted
 */
export function familiesOf(file, text) {
  const grammar = grammarOf(file);
  if (PLAIN[grammar]) return [PLAIN[grammar]];
  if (!WEB.has(grammar)) return ALL;
  return ['js', ...Object.keys(NAMED).filter((f) => NAMED[f].test(text))].sort();
}

// --- Kept facts ---

const CODE_CHARS = 32;
const CODES_KEPT = 2;

/**
 * The kept facts of one repository.
 * @param {string} repo its name; the measurements share a clone by it
 * @param {{env?: object, dir?: string, lib?: URL}} [opts]
 * @returns {Promise<{get: (file: string, text: string) => object|undefined, add: (file: string, text: string, fact: object) => void, save: () => void}>}
 *   get: a fact of the caller's own, which it may change; add: keeps the fact as it is now
 */
export async function openFacts(repo, { env = process.env, dir = folderOf(env), lib = LIB } = {}) {
  if (env.KEPT_RESULTS === 'off') return { get: () => undefined, add() {}, save() {} };
  const code = await factCode(lib);
  const shelves = new Map();
  const shelfOf = (file, text) => {
    const families = familiesOf(file, text);
    const name = families.join('+');
    if (!shelves.has(name)) {
      const at = path.join(dir, `facts-${repo}-${name}-${code(families).slice(0, CODE_CHARS)}`);
      shelves.set(name, { at, facts: readKept(at) ?? new Map(), fresh: new Map() });
    }
    return shelves.get(name);
  };
  const keyOf = (file, text) => `${file}\0${hashOf(text).slice(0, 32)}`;
  return {
    get(file, text) {
      const kept = shelfOf(file, text).facts.get(keyOf(file, text));
      return kept && JSON.parse(kept);
    },
    add(file, text, fact) { shelfOf(file, text).fresh.set(keyOf(file, text), JSON.stringify(fact)); },
    save() {
      // read once more: another measurement of the repo may have added its own meanwhile
      for (const { at, fresh } of shelves.values()) {
        if (!fresh.size) continue;
        writeKept(at, new Map([...readKept(at) ?? [], ...fresh]));
        dropOldCodes(at);
      }
    },
  };
}

/** The facts of all repos take some 200 MB, and an edit of shared code writes them all again: only those of the codes used last stay. */
function dropOldCodes(at) {
  const dir = path.dirname(at);
  const name = path.basename(at).slice(0, -CODE_CHARS);
  const used = (f) => fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0;
  const mine = fs.readdirSync(dir).filter((f) => f.startsWith(name) && f.length === name.length + CODE_CHARS && !f.slice(name.length).includes('-'))
    .map((f) => path.join(dir, f)).filter((f) => f !== at).map((f) => ({ f, at: used(f) })).sort((a, b) => b.at - a.at);
  for (const { f } of mine.slice(CODES_KEPT - 1)) fs.rmSync(f, { force: true });
}

/**
 * As extractFacts() for the graph, reading only the files no measurement has read before.
 * @param {string} repo
 * @param {Array<{path: string, text: string}>} sources
 * @param {{grammars: object, extractFacts: Function}} codeMap
 * @param {Parameters<typeof openFacts>[1]} [opts]
 */
export async function keptFacts(repo, sources, { grammars, extractFacts }, opts) {
  const store = await openFacts(repo, opts);
  const known = new Map();
  for (const s of sources) {
    const fact = langOf(s.path) && store.get(s.path, s.text);
    if (fact) known.set(s.path, fact);
  }
  const left = sources.filter((s) => langOf(s.path) && !known.has(s.path));
  if (left.length) {
    const textOf = new Map(left.map((s) => [s.path, s.text]));
    for (const f of (await extractFacts(left, { grammars, forGraph: true })).facts) {
      store.add(f.path, textOf.get(f.path), f);
      known.set(f.path, f);
    }
    store.save();
  }
  const facts = sources.map((s) => known.get(s.path)).filter(Boolean);
  return { facts, extractors: extractorsOf(facts) };
}

// --- The cache of `extract` ---

/**
 * Run `extract` on a cache that already holds the kept facts, and keep the ones it had to read.
 * @template T
 * @param {string} repo @param {string} root its clone, unedited
 * @param {string} cacheDir an empty CODE_MAP_CACHE_DIR
 * @param {() => Promise<T>} extract
 * @param {Parameters<typeof openFacts>[1]} [opts]
 * @returns {Promise<T>}
 */
export async function withKeptFacts(repo, root, cacheDir, extract, opts) {
  const store = await openFacts(repo, opts);
  // the cache knows a file by its git blob, which is not the text on disk where git converts line endings
  const oids = new Map(execFileSync('git', ['-C', root, 'ls-files', '-s', '-z'], { encoding: 'utf8', maxBuffer: 1 << 28 })
    .split('\0').filter((l) => l.startsWith('100')).map((l) => [l.slice(l.indexOf('\t') + 1), l.split(' ')[1]]));
  const texts = new Map();
  const entries = {};
  for (const [file, oid] of oids) {
    const at = path.join(root, file);
    // `extract` skips a larger one only when it reads it
    if (!langOf(file) || fs.statSync(at).size > MAX_FILE_BYTES) continue;
    texts.set(file, fs.readFileSync(at, 'utf8'));
    const fact = store.get(file, texts.get(file));
    if (fact) entries[file] = { oid, fact: packFact(fact) };
  }
  const cached = path.join(openRepoCache(root, { env: { CODE_MAP_CACHE_DIR: cacheDir } }).dir, 'facts.json');
  // with no cached facts at all `extract` starts its workers early
  if (Object.keys(entries).length) writeAtomic(cached, JSON.stringify({ salt: extractorSalt(), packs: packsByName(BUILT_IN_PACKS), entries }));
  const result = await extract();
  if (Object.keys(entries).length < texts.size) {
    const now = JSON.parse(fs.readFileSync(cached, 'utf8')).entries;
    for (const [file, text] of texts) if (!Object.hasOwn(entries, file) && now[file]?.oid === oids.get(file)) store.add(file, text, unpackFact(file, now[file].fact));
    store.save();
  }
  return result;
}
