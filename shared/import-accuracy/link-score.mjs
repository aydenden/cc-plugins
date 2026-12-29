/**
 * What the integration links of a repo add up to, and how a run differs from its baseline. Pure.
 *
 * Injected classes are left out: di-baseline.json holds those by name.
 */
import path from 'node:path';

const GROWTH = 0.15;

const tally = (labels) => {
  const counts = {};
  for (const l of labels.toSorted()) counts[l] = (counts[l] ?? 0) + 1;
  return counts;
};

/**
 * @typedef {{links: Record<string, number>, unresolved: Record<string, number>, unsure: Record<string, number>, factsBytes: number}} Totals
 *   links by `kind conf`, with ` ?` where several candidates tie; unresolved by `kind why`; unsure by `library call`
 * @param {{links?: object[], unresolved?: object[], unsure?: object[]}} graph as `extract` caches it
 * @param {number} factsBytes size of the facts cached beside it
 * @returns {Totals}
 */
export function totalsOf({ links = [], unresolved = [], unsure = [] }, factsBytes) {
  return {
    links: tally(links.filter((l) => l.kind !== 'di').map((l) => `${l.kind} ${l.conf}${l.ambiguous ? ' ?' : ''}`)),
    unresolved: tally(unresolved.filter((u) => u.kind !== 'di').map((u) => `${u.kind} ${u.why}`)),
    unsure: Object.fromEntries(unsure.map((u) => [`${u.library} ${u.call}`, u.count]).sort(([a], [b]) => (a < b ? -1 : 1))),
    factsBytes,
  };
}

/**
 * Everything a run differs in from its baseline, one line each.
 * @param {string} repo @param {Totals|undefined} was @param {Totals} now
 * @returns {string[]}
 */
export function changesOf(repo, was, now) {
  if (!was) return [`${repo}: not in the baseline`];
  const out = ['links', 'unresolved', 'unsure'].flatMap((part) => [...new Set([...Object.keys(was[part]), ...Object.keys(now[part])])].sort()
    .filter((k) => (was[part][k] ?? 0) !== (now[part][k] ?? 0)).map((k) => `${repo}: ${part}, ${k} ${was[part][k] ?? 0} → ${now[part][k] ?? 0}`));
  if (now.factsBytes > was.factsBytes * (1 + GROWTH)) out.push(`${repo}: facts.json ${was.factsBytes} → ${now.factsBytes} bytes, more than ${GROWTH * 100}% larger`);
  return out;
}

/**
 * The baseline once a run is accepted. The size stays the one growth is measured from: taken anew each time,
 * any growth would pass in steps. To start from another, remove the repo from the baseline first.
 * @param {Totals|undefined} was @param {Totals} now
 * @returns {Totals}
 */
export const accepted = (was, now) => ({ ...now, factsBytes: was?.factsBytes ?? now.factsBytes });

/**
 * Links whose ends may have nothing to do with each other: in two packages of one repository, or a test
 * and the code outside tests. By kind.
 * @param {Array<{from: string, to: string, kind: string}>} links
 * @param {string[]} manifests the repo's package.json files
 * @param {(f: string) => boolean} isTest
 * @returns {{packages: Record<string, number>, tests: Record<string, number>}}
 */
export function crossingsOf(links, manifests, isTest) {
  const homes = manifests.map((f) => path.posix.dirname(f)).sort((a, b) => b.length - a.length);
  const homeOf = (f) => homes.find((d) => d === '.' || f.startsWith(`${d}/`)) ?? '.';
  const kinds = (crosses) => tally(links.filter((l) => l.kind !== 'di' && crosses(l)).map((l) => l.kind));
  return { packages: kinds((l) => homeOf(l.from) !== homeOf(l.to)), tests: kinds((l) => isTest(l.from) !== isTest(l.to)) };
}
