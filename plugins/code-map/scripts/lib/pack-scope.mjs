/**
 * Which packs hold for which files of a repository: the packs of this machine before those that come with
 * code-map, and each only where the versions its rules were read for are used. Pure.
 */

import { createHash } from 'node:crypto';
import path from 'node:path';

import { meets, rangeOf } from './versions.mjs';

/** @typedef {object} Pack as pack-schema.mjs has it, with `local` for one of this machine */

const DEPENDENCIES = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];

/**
 * What tells a pack from every other, and from itself before an edit.
 * @param {Pack} pack
 * @returns {string} 8 hex digits
 */
export const hashOfPack = (pack) => createHash('sha256').update(JSON.stringify(pack)).digest('hex').slice(0, 8);

/** One thing choosePacks() skipped, in a sentence. */
export const skippedText = ({ name, package: of, declared, at, range }) => `${name}: ${of} is ${declared} in ${at}, and the pack is for ${range}`;

/** Folder of each package.json → the versions it names, by package. */
function declaredVersions(manifests) {
  const out = new Map();
  for (const [file, text] of Object.entries(manifests)) {
    if (path.posix.basename(file) !== 'package.json') continue;
    let json;
    try { json = JSON.parse(text); } catch { continue; }
    out.set(path.posix.dirname(file), new Map(DEPENDENCIES.toReversed().flatMap((k) => Object.entries(json?.[k] ?? {}))));
  }
  return out;
}

/** The packs with what a local one is about taken out of those of code-map. */
function withLocal(builtIn, local, isUsed) {
  const replaced = [];
  const kept = builtIn.flatMap((pack) => {
    const namesake = local.find((p) => p.name === pack.name);
    const ownerOf = (name) => namesake ?? local.find((p) => Object.hasOwn(p.packages, name));
    const names = Object.keys(pack.packages);
    const taken = names.filter(ownerOf);
    if (!taken.length) return [pack];
    replaced.push({ name: pack.name, by: ownerOf(taken[0]).name, packages: taken });
    const left = names.filter((n) => !taken.includes(n));
    // a name it has alone would still take calls whose origin nothing says
    return left.some(isUsed) ? [{ ...pack, packages: Object.fromEntries(left.map((n) => [n, pack.packages[n]])) }] : [];
  });
  return { packs: [...local, ...kept], replaced };
}

/**
 * @param {{builtIn: Pack[], local?: Pack[], manifests?: Record<string, string>}} from manifests: path → text of every package.json
 * @returns {{packs: Pack[], namesFor: (file: string) => string[]|undefined, replaced: Array<{name: string, by: string, packages: string[]}>,
 *   skipped: Array<{name: string, package: string, range: string, declared: string, at: string}>}} packs: those that hold somewhere,
 *   the first to be asked first; namesFor: the packs that hold for a file, undefined for all; replaced: what a local pack took
 *   the place of; skipped: where a version is out of the range of a pack
 */
export function choosePacks({ builtIn, local = [], manifests = {} }) {
  const versions = declaredVersions(manifests);
  const { packs, replaced } = withLocal(builtIn, local.map((p) => ({ ...p, local: true })), (name) => [...versions.values()].some((v) => v.has(name)));
  const bounded = packs.flatMap((pack) => Object.entries(pack.packages).filter(([, range]) => range !== '*').map(([name, range]) => ({ pack, name, range, spans: rangeOf(range) })));

  /** The folders from one up to the root that have a package.json. */
  const above = (dir) => [...(versions.has(dir) ? [dir] : []), ...(dir === '.' ? [] : above(path.posix.dirname(dir)))];
  const misfit = ({ name, spans }, dirs) => {
    const at = dirs.find((d) => versions.get(d).has(name));
    if (at === undefined) return null;
    const declared = versions.get(at).get(name);
    const wanted = rangeOf(String(declared).replace(/^npm:.*@/, ''));
    return wanted && spans && !meets(wanted, spans) ? { declared, at } : null;
  };
  const outAt = new Map();
  const outOf = (dir) => {
    if (!outAt.has(dir)) { const dirs = above(dir); outAt.set(dir, new Set(bounded.filter((b) => misfit(b, dirs)).map((b) => b.pack.name))); }
    return outAt.get(dir);
  };

  const skipped = bounded.flatMap((b) => [...versions.keys()].filter((d) => versions.get(d).has(b.name)).flatMap((d) => {
    const found = misfit(b, [d]);
    return found ? [{ name: b.pack.name, package: b.name, range: b.range, declared: found.declared, at: path.posix.join(d, 'package.json') }] : [];
  }));
  const isOut = (pack) => {
    const users = [...versions.keys()].filter((d) => Object.keys(pack.packages).some((n) => versions.get(d).has(n)));
    return users.length > 0 && users.every((d) => outOf(d).has(pack.name));
  };
  const held = packs.filter((p) => !isOut(p));
  return {
    packs: held, replaced, skipped,
    namesFor(file) {
      const out = bounded.length ? outOf(path.posix.dirname(file)) : null;
      const names = out?.size ? held.filter((p) => !out.has(p.name)).map((p) => p.name) : null;
      return names && names.length < held.length ? names : undefined;
    },
  };
}
