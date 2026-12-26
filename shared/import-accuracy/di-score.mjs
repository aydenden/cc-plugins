/**
 * Scoring for injected classes: the oracle's injection points against code-map's `di` links. Pure.
 *
 * A pair is a file that is handed a class and the file of that class. Where the class stands in the
 * file of the type asked for, the reference to the type already joins the two, so such a pair is
 * neither wanted nor wrong.
 *
 * Where the oracle found no class written, a guess cannot be held to a registration. It is right when
 * the oracle too finds that class under the type; the pair is not wanted, since nothing says it is handed.
 */
const pct = (n, d) => (d ? Math.round((n / d) * 10000) / 100 : null);

/**
 * @param {Array<{file: string, type: string|null, impls: string[], subtypes?: string[], class: string}>} points as java-oracle.mjs springInjections
 * @param {Array<{from: string, to: string, kind: string, conf: 'fact'|'inferred'}>} links code-map's links, of every kind
 * @param {Map<string, Set<string>>} drawn code-map's import edges, file → files
 * @param {(f: string) => boolean} isTest the oracles read no injection of a test, so its links are left out
 * @returns {{missed: object[], wrong: object[], summary: object}}
 */
export function scoreDi(points, links, drawn, isTest) {
  const key = (from, to) => `${from}\0${to}`;
  const wanted = new Map();
  const allowed = new Set();
  const guessable = new Set();
  for (const p of points) if (!p.impls.length) for (const sub of p.subtypes ?? []) guessable.add(key(p.file, sub));
  for (const p of points) for (const impl of p.impls) {
    if (impl === p.file) continue;
    allowed.add(key(p.file, impl));
    if (p.class !== 'itself' && impl !== p.type) wanted.set(key(p.file, impl), { from: p.file, to: impl });
  }
  const mine = new Map(); // one per pair, a fact before a guess
  for (const l of links) {
    if (l.kind !== 'di' || l.from === l.to || isTest(l.from) || isTest(l.to)) continue;
    const k = key(l.from, l.to);
    if (mine.get(k)?.conf !== 'fact') mine.set(k, { from: l.from, to: l.to, conf: l.conf });
  }
  const missed = [...wanted].filter(([k, { from, to }]) => !mine.has(k) && !drawn.get(from)?.has(to)).map(([, p]) => p);
  const wrong = [...mine].filter(([k, l]) => !allowed.has(k) && !(l.conf === 'inferred' && guessable.has(k))).map(([, l]) => l);
  const right = (conf) => {
    const l = [...mine.values()].filter((x) => x.conf === conf);
    return pct(l.length - wrong.filter((x) => x.conf === conf).length, l.length);
  };
  return { missed, wrong, summary: { pairs: wanted.size, recall: pct(wanted.size - missed.length, wanted.size), links: mine.size, 'precision, fact': right('fact'), 'precision, inferred': right('inferred') } };
}

/**
 * What each file is told about what it is handed: how many of its links are facts and how many guesses,
 * `?` where there are several candidates, and how many it asks for in vain, by reason. A right link that
 * turns from a fact into a guess is no disagreement, so this is what shows it.
 * @param {Array<{from: string, to: string, kind: string, conf: string, ambiguous?: true}>} links
 * @param {Array<{file: string, kind: string, why: string}>} unresolved
 * @param {(f: string) => boolean} isTest
 * @returns {Record<string, string>} file → as `fact 2, inferred ? 3, no-class 1`
 */
export function statesOf(links, unresolved, isTest) {
  const files = new Map();
  const count = (file, state) => { const of = files.get(file) ?? files.set(file, new Map()).get(file); of.set(state, (of.get(state) ?? 0) + 1); };
  for (const l of links) if (l.kind === 'di' && !isTest(l.from) && !isTest(l.to)) count(l.from, l.ambiguous ? `${l.conf} ?` : l.conf);
  for (const u of unresolved) if (u.kind === 'di' && !isTest(u.file)) count(u.file, u.why);
  return Object.fromEntries([...files].sort(([a], [b]) => (a < b ? -1 : 1)).map(([f, of]) => [f, [...of].sort().map(([s, n]) => `${s} ${n}`).join(', ')]));
}

/**
 * What a run is compared by: the scored counts, the states of each file and every disagreement by name.
 * @param {{summary: {edges: number, unscored: number}, missed: object[], wrong: object[], di: ReturnType<typeof scoreDi>, states: Record<string, string>}} r
 * @param {'import'|'all'} guard whether the injected classes are held to the baseline too
 */
export function diRecordOf({ summary, missed, wrong, di, states }, guard) {
  const line = (what) => ({ from, to, conf }) => `${what}${conf ? ` ${conf}` : ''} ${from} → ${to}`;
  return {
    edges: summary.edges, unscored: summary.unscored, ...(guard === 'all' && { pairs: di.summary.pairs, links: di.summary.links, states }),
    disagreements: [
      ...missed.map(line('missed')), ...wrong.map(line('wrong')),
      ...(guard === 'all' ? [...di.missed.map(line('di missed')), ...di.wrong.map(line('di wrong'))] : []),
    ].sort(),
  };
}
