/**
 * Per-file fact cache — which source files can reuse the facts of an earlier extract.
 *
 * A file is keyed by its git blob id, so an unchanged file is recognised without parsing it again.
 * The whole cache carries a salt naming the extractor that wrote it; facts from another extractor
 * may differ for the same source, so a salt mismatch discards everything. Pure: no disk.
 */

import { createHash } from 'node:crypto';

import { extractorsOf } from './facts.mjs';

/** A larger file is not read: it is generated or vendored, and holds up everything around it. */
export const MAX_FILE_BYTES = 1024 * 1024;

/**
 * The git blob id of some bytes, so a file git already hashed in its index needs no reading.
 * @param {Buffer} bytes
 * @returns {string} 40 hex digits
 */
export function blobOid(bytes) {
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

/** What a fact always has, empty in most files. */
const EMPTY = { imports: [], modules: [], uses: [], tags: [], defs: [], binds: {}, exports: [] };
const isEmpty = (v) => Object.keys(v).length === 0;

/**
 * A fact as it is stored, under its path: without the path and what is empty in most files.
 * @param {import('./facts.mjs').Fact} fact
 * @returns {StoredFact}
 */
export function packFact({ path, ...fact }) {
  return Object.fromEntries(Object.entries(fact).filter(([k, v]) => !(k in EMPTY && isEmpty(v))));
}

/**
 * The fact a stored one was made from.
 * @param {string} path
 * @param {StoredFact} stored
 * @returns {import('./facts.mjs').Fact}
 */
export function unpackFact(path, stored) {
  const empty = Object.fromEntries(Object.entries(EMPTY).filter(([k]) => !(k in stored)).map(([k, v]) => [k, structuredClone(v)]));
  return { path, ...stored, ...empty };
}

/**
 * @typedef {Partial<Omit<import('./facts.mjs').Fact, 'path'>>} StoredFact
 * @typedef {{salt: string, entries: Record<string, {oid: string, fact: StoredFact}>}} FactCache
 */

/**
 * Decide which files reuse cached facts and which are parsed.
 * @param {Array<{path: string, oid: string}>} files source files in extract order
 * @param {FactCache|null} cached
 * @param {string} salt the current extractor's
 * @returns {{reused: Map<string, import('./facts.mjs').Fact>, toParse: string[]}}
 */
export function planFacts(files, cached, salt) {
  const entries = cached?.salt === salt ? cached.entries : {};
  const reused = new Map();
  const toParse = [];
  for (const { path, oid } of files) {
    const hit = Object.hasOwn(entries, path) ? entries[path] : null;
    if (hit && hit.oid === oid) reused.set(path, unpackFact(path, hit.fact));
    else toParse.push(path);
  }
  return { reused, toParse };
}

/**
 * Join reused and freshly parsed facts back into extract order, and build the cache to store next.
 * @param {Array<{path: string, oid: string}>} files
 * @param {Map<string, import('./facts.mjs').Fact>} reused
 * @param {import('./facts.mjs').Fact[]} parsed facts of the files planFacts sent to parsing
 * @param {string} salt
 * @returns {{facts: import('./facts.mjs').Fact[], extractors: Record<string, string>, cache: FactCache}}
 */
export function mergeFacts(files, reused, parsed, salt) {
  const byPath = new Map(parsed.map((f) => [f.path, f]));
  const facts = [];
  const entries = {};
  for (const { path, oid } of files) {
    const fact = reused.get(path) ?? byPath.get(path);
    if (!fact) continue;
    facts.push(fact);
    entries[path] = { oid, fact: packFact(fact) };
  }
  return { facts, extractors: extractorsOf(facts), cache: { salt, entries } };
}
