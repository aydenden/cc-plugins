/**
 * Per-file fact cache — which source files can reuse the facts of an earlier extract.
 *
 * A file is keyed by its git blob id, so an unchanged file is recognised without parsing it again.
 * The whole cache carries a salt naming the extractor that wrote it; facts from another extractor
 * may differ for the same source, so a salt mismatch discards everything. An edit of a pack touches only
 * the files that pack says something of. Pure: no disk.
 */

import { createHash } from 'node:crypto';

import { extractorsOf, readsPacks } from './facts.mjs';
import { isMentioned } from './pack-rows.mjs';
import { hashOfPack } from './pack-scope.mjs';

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
 * @typedef {{salt: string, packs: Record<string, string>, entries: Record<string, {oid: string, fact: StoredFact, without?: string[]}>}} FactCache
 *   packs: the hash of each pack the facts were read by; without: those that did not hold for a file
 * @typedef {{path: string, oid: string, packs?: string[]}} Keyed packs: the names of the packs that hold for a file; all when not given
 */

/** The hash of each pack, by its name, as a cache keeps them. */
export const packHashes = (packs) => Object.fromEntries(packs.map((p) => [p.name, hashOfPack(p)]));

/**
 * Whether the facts of a file are what the packs of now would give.
 * @param {Record<string, string>} then hash of each pack the cache was written with
 */
function packChanges(packs, then) {
  const now = packHashes(packs);
  const same = Object.keys(now).join() === Object.keys(then).join() && packs.every((p) => then[p.name] === now[p.name]);
  return ({ path, packs: own }, { fact, without = [] }, textOf) => {
    if ((same && !own && !without.length) || !readsPacks(path)) return true;
    const holds = (name) => !own || own.includes(name);
    const held = (name) => Object.hasOwn(then, name) && !without.includes(name);
    const isKept = (name) => holds(name) && held(name) && then[name] === now[name];
    if (fact.packs?.some((name) => !isKept(name))) return false;
    const added = packs.filter((p) => holds(p.name) && !isKept(p.name));
    if (!added.length) return true;
    const text = textOf?.(path);
    return text !== undefined && !added.some((p) => isMentioned(p, text));
  };
}

/**
 * Decide which files reuse cached facts and which are parsed.
 * @param {Keyed[]} files source files in extract order
 * @param {FactCache|null} cached
 * @param {string} salt the current extractor's
 * @param {{packs?: import('./pack-scope.mjs').Pack[], textOf?: (path: string) => string}} [opts] textOf: asked only for files a new or edited
 *   pack may say something of; without it they are parsed
 * @returns {{reused: Map<string, import('./facts.mjs').Fact>, toParse: string[]}}
 */
export function planFacts(files, cached, salt, { packs = [], textOf } = {}) {
  const entries = cached?.salt === salt ? cached.entries : {};
  const isCurrent = packChanges(packs, cached?.packs ?? {});
  const reused = new Map();
  const toParse = [];
  for (const file of files) {
    const { path, oid } = file;
    const hit = Object.hasOwn(entries, path) ? entries[path] : null;
    if (hit && hit.oid === oid && isCurrent(file, hit, textOf)) reused.set(path, unpackFact(path, hit.fact));
    else toParse.push(path);
  }
  return { reused, toParse };
}

/**
 * Join reused and freshly parsed facts back into extract order, and build the cache to store next.
 * @param {Keyed[]} files
 * @param {Map<string, import('./facts.mjs').Fact>} reused
 * @param {import('./facts.mjs').Fact[]} parsed facts of the files planFacts sent to parsing
 * @param {string} salt
 * @param {import('./pack-scope.mjs').Pack[]} [packs]
 * @returns {{facts: import('./facts.mjs').Fact[], extractors: Record<string, string>, cache: FactCache}}
 */
export function mergeFacts(files, reused, parsed, salt, packs = []) {
  const byPath = new Map(parsed.map((f) => [f.path, f]));
  const facts = [];
  const entries = {};
  for (const { path, oid, packs: own } of files) {
    const fact = reused.get(path) ?? byPath.get(path);
    if (!fact) continue;
    facts.push(fact);
    entries[path] = { oid, fact: packFact(fact), ...(own && { without: packs.map((p) => p.name).filter((n) => !own.includes(n)) }) };
  }
  return { facts, extractors: extractorsOf(facts), cache: { salt, packs: packHashes(packs), entries } };
}
