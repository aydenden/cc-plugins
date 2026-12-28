/**
 * Scoring for state links: the oracle's writes and reads against code-map's `state` links. Pure.
 *
 * A wanted pair is a write and a file that reads the same declaration: a file often reads one key in
 * several places (the options, then the hook around them), and a link to any of them tells the reader
 * what changes. Pairs inside one file are left out, as are links of other state scopes (store paths,
 * cache tags, documents).
 *
 * A link between two declarations is right when both spell the same key in one package. Two apps of one
 * repository do not share a store, so the same key in another package is wrong.
 */
const pct = (n, d) => (d ? Math.round((n / d) * 10000) / 100 : null);
const at = (file, line) => `${file}:${line}`;

/** Whether a write's key covers a read's; a value not known may be anything. */
const covers = (match, w, r) => (match === 'prefix' ? w.length <= r.length : w.length === r.length) && w.every((s, i) => s === null || r[i] === null || s === r[i]);
/** Whether a write and a read meet through a declaration both name. */
const meets = (w, r) => w.keys.some((a) => r.keys.some((b) => a.ids.some((id) => b.ids.includes(id)) && covers(w.match, a.segments, b.segments)));
const sameKey = (w, r) => w.keys.some((a) => r.keys.some((b) => covers(w.match, a.segments, b.segments)));

/**
 * @param {import('./state-oracle.mjs').Site[]} sites
 * @param {Array<{from: string, to: string, kind: string, key: string, lines: [number, number]}>} links code-map's links, of every kind
 * @param {Array<{file: string, line: number, kind: string, why: string}>} unresolved code-map's
 * @param {(f: string) => boolean} isTest its sites and links are left out
 * @returns {{wanted: object[], missed: object[], wrong: object[], unjudged: object[], left: Record<string, number>, summary: object}}
 */
export function scoreState(sites, links, unresolved, isTest) {
  const mine = sites.filter((s) => !isTest(s.file));
  const byPlace = Map.groupBy(mine, (s) => at(s.file, s.line));
  const reads = mine.filter((s) => s.role === 'read');
  const pairs = new Map(); // two keys of one write that meet the same reads are one pair
  for (const w of mine) if (w.role === 'write') for (const key of w.keys) {
    const met = reads.filter((r) => r.kind === w.kind && r.file !== w.file && meets({ ...w, keys: [key] }, r));
    for (const [to, rs] of Map.groupBy(met, (r) => r.file)) {
      const lines = [...new Set(rs.map((r) => r.line))];
      const id = [at(w.file, w.line), to, ...lines].join('\0');
      if (!pairs.has(id)) pairs.set(id, { kind: w.kind, from: w.file, line: w.line, to, lines, key: key.segments.map((s) => s ?? '*').join('/') });
    }
  }
  const wanted = [...pairs.values()];

  const scored = links.filter((l) => l.kind === 'state' && /^(action|query)(\/|$)/.test(l.key) && l.from !== l.to && !isTest(l.from) && !isTest(l.to));
  const drawn = new Set(scored.map((l) => `${at(l.from, l.lines[0])}\0${at(l.to, l.lines[1])}`));
  const blocked = new Map(unresolved.filter((u) => u.kind === 'state').map((u) => [at(u.file, u.line), u.why]));
  const missed = wanted.filter((p) => !p.lines.some((l) => drawn.has(`${at(p.from, p.line)}\0${at(p.to, l)}`)))
    .map((p) => ({ ...p, how: [at(p.from, p.line), ...p.lines.map((l) => at(p.to, l))].map((x) => blocked.get(x)).find(Boolean) ?? 'silent' }));

  const [wrong, unjudged] = [[], []];
  let same = 0;
  for (const l of scored) {
    const kind = l.key.split('/')[0];
    const ends = [[l.from, 'write'], [l.to, 'read']].map(([file, role], i) => (byPlace.get(at(file, l.lines[i])) ?? []).filter((s) => s.role === role && s.kind === kind));
    const met = ends[0].flatMap((w) => ends[1].map((r) => [w, r]));
    if (met.some(([w, r]) => meets(w, r))) continue;
    if (!met.length || ends.flat().some((s) => s.why.length)) unjudged.push(l);
    else if (met.some(([w, r]) => sameKey(w, r) && w.home === r.home)) same++;
    else wrong.push({ ...l, how: met.some(([w, r]) => sameKey(w, r)) ? 'another package' : 'another key' });
  }
  const left = {};
  for (const s of mine) for (const why of s.why) { const k = `${s.kind} ${s.role}: ${why}`; left[k] = (left[k] ?? 0) + 1; }
  return {
    wanted, missed, wrong, unjudged, left,
    summary: {
      sites: mine.length, 'left out': mine.filter((s) => s.why.length).length, pairs: wanted.length, recall: pct(wanted.length - missed.length, wanted.length),
      silent: missed.filter((m) => m.how === 'silent').length, links: scored.length, wrong: wrong.length, 'same key': same, unjudged: unjudged.length,
    },
  };
}
