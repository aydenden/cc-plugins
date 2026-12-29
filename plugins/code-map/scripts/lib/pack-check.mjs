/**
 * What tells whether a pack says what its library does: its own examples, the functions of the library the
 * repository calls that it does not name, and the links it makes there. Pure: the grammars are handed in.
 */

import { extractFacts } from './facts.mjs';
import { buildGraph, makeContext } from './graph.mjs';
import { isMentioned, packageOf, pointRows } from './pack-rows.mjs';

/** @typedef {{name: string, files: Record<string, string|string[]>, links: string[]}} Example links: `a.ts:2 -> b.ts:1`, each write to what it reaches */

const list = (x) => (x === undefined ? [] : [x].flat());
const place = ({ file, line }) => `${file}:${line}`;
const ends = (l) => [`${l.from}:${l.lines[0]}`, `${l.to}:${l.lines[1]}`];

/** What a row is about, for a message: `points[2] stash`. */
const rowName = (pack, i) => { const r = pack.points[i]; return `points[${i}] ${list(r.call ?? r.method ?? r.property ?? r.variable).join('|')}`; };

// --- Examples ---

/**
 * What is wrong with the form of a list of examples.
 * @param {unknown} examples
 * @returns {string[]}
 */
export function exampleErrors(examples) {
  if (!Array.isArray(examples)) return ['the examples are a list of {"name", "files", "links"}'];
  const isLines = (v) => typeof v === 'string' || (Array.isArray(v) && v.every((x) => typeof x === 'string'));
  return examples.flatMap((e, i) => [
    ...(typeof e?.name === 'string' ? [] : [`examples[${i}]: "name" says what it shows`]),
    ...(e?.files && Object.keys(e.files).length && Object.values(e.files).every(isLines) ? [] : [`examples[${i}]: "files" is an object of paths, each with its text or a list of its lines`]),
    ...(Array.isArray(e?.links) && e.links.every((l) => /^\S+:\d+ -> \S+:\d+$/.test(l)) ? [] : [`examples[${i}]: "links" is a list of "file:line -> file:line"`]),
  ]);
}

async function runExample({ files }, packs, grammars) {
  const sources = Object.entries(files).map(([path, text]) => ({ path, text: list(text).join('\n') }));
  return buildGraph(await extractFacts(sources, { grammars, forGraph: true, packs }), makeContext(sources.map((s) => s.path)), { packs, detail: true });
}

/** Why an example gave what it gave: how each call was taken, and which were not read. */
function reasons(g, pack) {
  return [
    ...g.taken.filter((p) => p.pack === pack.name).map((p) => `${place(p)} taken as ${p.role} by ${p.at.map((i) => rowName(pack, i)).join(' or ')}`),
    ...g.unresolved.filter((u) => u.kind === 'state' && u.why !== 'noted').map((u) => `${place(u)} key not read (${u.why})`),
    ...g.unsure.filter((u) => u.kind === 'state').map((u) => `${place(u)} nothing says what ${u.call} is of`),
  ];
}

/** What a pack is shown to do by its examples, row by row. */
function shownRows(pack, runs) {
  const linked = new Set();
  const apart = new Set();
  for (const { example, g } of runs) {
    const text = Object.values(example.files).flatMap(list).join('\n');
    const links = g.links.filter((l) => l.kind === 'state').map(ends);
    for (const p of g.taken) {
      if (p.pack !== pack.name) continue;
      const mine = links.filter((l) => l.includes(place(p)));
      const others = g.taken.filter((o) => o.role !== p.role && o.role !== 'noted' && place(o) !== place(p));
      // rows about different calls of one meaning are read as one: only the text says which of them was called
      for (const i of p.at.filter((at) => p.at.length === 1 || isMentioned({ packages: { '\0': '*' }, points: [pack.points[at]] }, text))) {
        if (mine.length || p.role === 'noted') linked.add(i);
        if (others.some((o) => !mine.some((l) => l.includes(place(o))))) apart.add(i);
      }
    }
  }
  return { linked, apart };
}

/**
 * Run the examples of a pack, and hold them against its rows: each needs one that links through it and one with something
 * it must not link to, but for a write that may reach everything and a call that is only noted.
 * @param {object} pack
 * @param {Example[]} examples
 * @param {{packs: object[], grammars: import('./grammars.mjs').Grammars}} opts packs: all that hold, this one among them
 * @returns {Promise<{failed: number, lines: string[]}>}
 */
export async function runExamples(pack, examples, { packs, grammars }) {
  const lines = [];
  let failed = 0;
  const fail = (text, more = []) => { failed++; lines.push(`FAIL ${text}`, ...more.map((m) => `       ${m}`)); };
  for (const r of pointRows(pack)) if (r.match.callee === '^(?!)') fail(`${r.at.map((i) => rowName(pack, i)).join(', ')}: no name a file would call it by. Beside it, name the function or the method`);
  const runs = [];
  for (const example of examples) {
    const g = await runExample(example, packs, grammars);
    runs.push({ example, g });
    const got = [...new Set(g.links.filter((l) => l.kind === 'state').map((l) => ends(l).join(' -> ')))];
    const wrong = [...example.links.filter((l) => !got.includes(l)).map((l) => `missing ${l}`), ...got.filter((l) => !example.links.includes(l)).map((l) => `extra   ${l}`)];
    if (wrong.length) fail(example.name, [...wrong, ...reasons(g, pack)]);
    else lines.push(`ok   ${example.name}`);
  }
  const { linked, apart } = shownRows(pack, runs);
  pack.points.forEach((r, i) => {
    if (!linked.has(i)) fail(r.role === 'noted' ? `no example calls ${rowName(pack, i)}` : `no example links through ${rowName(pack, i)}`);
    else if (r.role !== 'noted' && !(r.optional && r.prefix) && !apart.has(i)) fail(`no example shows something ${rowName(pack, i)} must not link to`);
  });
  return { failed, lines };
}

// --- What the repository calls ---

/** Files whose calls are of tests, stories and stand-ins, not of the application. */
const ASIDE = /[._-](spec|test|cy|e2e|stories)\.[cm]?[jt]sx?$|(^|\/)(__tests__|__mocks__|tests?|e2e|testing|mocks?|fixtures)\//i;
/** Whether a file is of the application itself. */
export const isOfApp = (file) => !ASIDE.test(file);
/** What an array, a promise or a stream has as well: said of a value of the library, it is no call of it. */
const OF_VALUES = /[)#]\.pipe$|\(\)\.(map|filter|reduce|some|every|find|findIndex|slice|join|concat|flatMap|sort|includes|indexOf|then|catch|finally|toString|replace|split|trim)$/;
/** A function, a member, what a function returns and a member of that: what lies deeper is of no package any more. */
const NAMED = /^[\w$]+(\.[\w$]+|(\(\)|#)\.[\w$]+|\(\)(\.[\w$]+\(\))?)?$/;

/**
 * @typedef {{file: string, line: number, spec: string, path: string, as?: string}} Call a call of a library, by the way from what its
 *   module exports (origins.mjs Found); as: the name a default export was imported by
 */

/** Whether a pack says something of a call, or says why not. */
function isNamed({ rows, values, ignores }, { spec, path, as }, name) {
  const made = /^([\w$]+)\(\)/.exec(path)?.[1];
  const inValues = (called) => values.has(called) || values.has(`${spec}#${called}`);
  return rows.some(({ library: l }) => l.ways.includes(path) || l.ways.includes(`${spec} ${path}`) || (path === 'default' && l.defaults.includes(as)))
    || inValues(path) || (made !== undefined && inValues(made))
    || [name, `${name.replace(/\.[\w$]+$/, '')}.*`].some((n) => ignores.has(n) || ignores.has(`${spec}#${n}`));
}

/**
 * The functions of a library called in the application that a pack does not name, the most called first.
 * @param {Call[]} calls
 * @param {object} pack
 * @returns {Array<{name: string, package: string, count: number, file: string, line: number}>} with the first call of each
 */
export function unnamedCalls(calls, pack) {
  const known = { rows: pointRows(pack), values: new Set((pack.values ?? []).map((v) => v.call)), ignores: new Set(Object.keys(pack.ignores ?? {})) };
  const names = calls.filter((c) => Object.hasOwn(pack.packages, packageOf(c.spec)) && !ASIDE.test(c.file))
    .map((c) => ({ ...c, name: c.as ? c.path.replace(/^default(?![\w$])/, c.as) : c.path }))
    .filter((c) => NAMED.test(c.name) && !OF_VALUES.test(c.name) && !isNamed(known, c, c.name));
  return [...Map.groupBy(names, (c) => c.name)].map(([name, cs]) => ({ name, package: packageOf(cs[0].spec), count: cs.length, file: cs[0].file, line: cs[0].line }))
    .sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1));
}

// --- The links it makes ---

export const SAMPLE = 20;
const FEW_READS = 4; // of so few, half says nothing

/** Whether the cells after the first of a key are all values not known: any two such keys meet. */
const isLoose = (key) => { const cells = key.split('/').slice(2); return cells.length > 0 && cells.every((c) => c.includes(':param')); };

/**
 * Links to look at, spread over the keys, those that say least first.
 * @template {{key: string}} L
 * @param {L[]} links
 * @returns {L[]}
 */
export function sampleOf(links, size = SAMPLE) {
  const keys = [...Map.groupBy(links, (l) => l.key).values()].sort((a, b) => isLoose(b[0].key) - isLoose(a[0].key));
  const out = [];
  for (let round = 0; out.length < size && keys.some((ls) => ls.length > round); round++) {
    // of the links of one key, far apart ones: neighbours are mostly of one file
    for (const ls of keys) if (ls.length > round && out.length < size) out.push(ls[(round * Math.max(1, Math.floor(ls.length / size))) % ls.length]);
  }
  return [...new Set(out)];
}

/**
 * The writes that reach more than half of what is read.
 * @param {Array<{from: string, to: string, lines: [number, number]}>} links
 * @param {number} reads places read
 */
export function wideWrites(links, reads) {
  if (reads <= FEW_READS) return [];
  return [...Map.groupBy(links, (l) => ends(l)[0])].map(([, ls]) => ({ file: ls[0].from, line: ls[0].lines[0], reached: new Set(ls.map((l) => ends(l)[1])).size })).filter((w) => w.reached > reads / 2);
}
