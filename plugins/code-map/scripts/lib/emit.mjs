/**
 * One result, three shapes: Mermaid for a reader, text for a terminal or a log, JSON for another
 * tool. Every shape carries the same provenance line, so whoever reads the output later can tell
 * which command made it, from which commit, off which graph and when. Pure: result in, string out.
 */

import { renderCycles, renderFocus, withComment } from './render.mjs';

export const FORMATS = ['mermaid', 'text', 'json'];

/**
 * @typedef {object} Provenance
 * @property {string} version code-map's own version
 * @property {string} command
 * @property {string[]} args as the user wrote them
 * @property {string|null} head commit the tree was at; null outside git
 * @property {boolean} dirty whether the tree had edits on top of head
 * @property {string|null} builtAt when the graph read was extracted; null when the command read none
 * @property {string} at when the command ran
 * @property {string[]} [packs] the packs of this machine that found some of the links, by name and hash
 */

/**
 * @typedef {object} Result
 * @property {string} [title]
 * @property {Array<{id: string, role?: string, group?: string|null, count?: number, label?: string}>} nodes ids are repo paths unless a label is given
 * @property {Array<{from: string, to: string, label?: string, conf?: 'fact'|'inferred', change?: 'born'|'gone', imports?: string[]}>} edges an edge with a
 *   conf is an integration link, drawn apart from imports; one with a change came or went, and imports lists what is behind it
 * @property {string} [mermaid] the chart when it was drawn elsewhere; otherwise nodes are drawn boxed by group
 * @property {number} [maxFiles] files a drawn chart may hold before it leaves the rest off
 * @property {CycleReport} [cycles] cycles instead of a graph; nodes then only give labels
 */

/**
 * @typedef {object} CycleReport
 * @property {'files'|'boxes'|'folders'} unit what a node is
 * @property {number} among nodes looked at
 * @property {number} total cycles found
 * @property {number} involved nodes in any of them
 * @property {import('./cycles.mjs').Cycle[]} shown the first of them
 */

/**
 * The provenance as one line, without a comment marker.
 * @param {Provenance} p
 * @returns {string}
 */
export function provenanceLine(p) {
  const args = p.args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a));
  const head = p.head ? `${p.head.slice(0, 7)}${p.dirty ? '(dirty)' : ''}` : 'none';
  return [`code-map@${p.version} ${[p.command, ...args].join(' ')}`, `HEAD ${head}`, `graph ${p.builtAt ?? 'none'}`, ...(p.packs ? [`packs ${p.packs.join(', ')}`] : []), `at ${p.at}`].join(' | ');
}

/** The directory every path shares, with its trailing slash; '' when they share none. */
function sharedDir(paths) {
  if (!paths.length) return '';
  const dirs = paths.map((p) => p.split('/').slice(0, -1));
  let n = 0;
  while (dirs.every((d) => n < d.length && d[n] === dirs[0][n])) n++;
  return n ? `${dirs[0].slice(0, n).join('/')}/` : '';
}

/**
 * Write a result in one format.
 * @param {Result} result
 * @param {{format?: string, provenance?: Provenance}} [opts]
 * @returns {{text: string, dropped: number}} dropped: files, or cycles, a chart left off for size
 */
export function emit(result, { format = 'mermaid', provenance } = {}) {
  if (!FORMATS.includes(format)) throw new RangeError(`format "${format}" is not one of mermaid | text | json`);
  const line = provenance ? provenanceLine(provenance) : null;
  if (result.cycles) return emitCycles(result, { format, provenance, line });
  const { title, nodes = [], edges = [] } = result;
  if (format === 'json') {
    return { text: JSON.stringify({ provenance: provenance && { ...provenance, line }, title, nodes, edges }, null, 2), dropped: 0 };
  }
  const prefix = sharedDir(nodes.filter((n) => n.label === undefined).map((n) => n.id));
  const labelOf = new Map(nodes.map((n) => [n.id, n.label ?? n.id.slice(prefix.length)]));
  const short = (id) => labelOf.get(id) ?? (id.startsWith(prefix) ? id.slice(prefix.length) : id);
  if (format === 'mermaid') {
    let text = result.mermaid;
    let dropped = 0;
    if (text === undefined) {
      const groupOf = new Map(nodes.map((n) => [n.id, n.group ?? null]));
      ({ text, dropped } = renderFocus(
        { nodes: nodes.map((n) => ({ file: n.id, role: n.role })), edges },
        (f) => groupOf.get(f),
        { title, labelOf: short, ...(result.maxFiles ? { maxFiles: result.maxFiles } : {}) },
      ));
    }
    return { text: line ? withComment(text, line) : text, dropped };
  }
  return { text: textOf(result, { line, prefix, short }), dropped: 0 };
}

function textOf({ title, nodes = [], edges = [] }, { line, prefix, short }) {
  const out = [];
  if (line) out.push(`# ${line}`);
  if (title) out.push(title);
  if (prefix) out.push(`paths under ${prefix}`);
  if (nodes.length) {
    const roleWidth = Math.max(...nodes.map((n) => (n.role ?? '').length)) + 2;
    const countWidth = Math.max(0, ...nodes.map((n) => (n.count === undefined ? 0 : String(n.count).length)));
    const labelWidth = Math.max(...nodes.map((n) => short(n.id).length)) + 2;
    out.push('');
    for (const n of nodes) {
      let row = (n.role ?? '').padEnd(roleWidth);
      if (countWidth) row += `${String(n.count ?? '').padStart(countWidth)}  `;
      row += n.group ? `${short(n.id).padEnd(labelWidth)}[${n.group}]` : short(n.id);
      out.push(row.trimEnd());
    }
  }
  if (edges.length) {
    out.push('');
    for (const e of edges) {
      const notes = [e.label, e.conf === 'inferred' ? 'inferred' : null, e.change === 'born' ? 'new' : e.change].filter(Boolean);
      out.push(`${short(e.from)} -> ${short(e.to)}${notes.length ? `  (${notes.join(', ')})` : ''}`);
    }
  }
  return out.join('\n');
}

// --- cycles ---

const ONE = { files: 'file', boxes: 'box', folders: 'folder', cycles: 'cycle', imports: 'import' };
const count = (n, unit) => `${n} ${n === 1 ? ONE[unit] : unit}`;

const IMPORTS_SHOWN = 3;
const BACK_SHOWN = 8;

function emitCycles({ title, nodes = [], cycles }, { format, provenance, line }) {
  const { unit, among, total, involved, shown } = cycles;
  if (format === 'json') {
    const names = nodes.length && { names: Object.fromEntries(nodes.map((n) => [n.id, n.label])) };
    return { text: JSON.stringify({ provenance: provenance && { ...provenance, line }, title, unit, among, total, involved, ...names, cycles: shown }, null, 2), dropped: 0 };
  }
  const named = new Map(nodes.map((n) => [n.id, n.label]));
  const prefix = sharedDir(shown.flatMap((c) => c.nodes).filter((n) => !named.has(n)));
  const short = (id) => named.get(id) ?? id.slice(prefix.length);
  const none = `no cycles among ${count(among, unit)}`;
  if (format === 'mermaid') {
    const { text, dropped } = renderCycles(shown, { none, labelOf: short });
    return { text: line ? withComment(text, line) : text, dropped };
  }
  const out = line ? [`# ${line}`] : [];
  if (!total) return { text: [...out, none].join('\n'), dropped: 0 };
  out.push(`${count(total, 'cycles')} among ${count(among, unit)} (${count(involved, unit)} in them)`);
  if (prefix) out.push(`paths under ${prefix}`);
  out.push('');
  shown.forEach((c, i) => out.push(...cycleLines(c, i + 1, unit, short)));
  if (total > shown.length) out.push(`${count(total - shown.length, 'cycles').replace(' ', ' more ')}: --top ${total} lists them all`);
  return { text: out.join('\n'), dropped: 0 };
}

function cycleLines({ nodes, candidates, cuts, left, rough }, at, unit, short) {
  const cutting = left
    ? `cut ${cuts.length} of ${candidates} candidates, ${count(left, unit)} still in a cycle after that`
    : `cut ${cuts.length} and it is gone`;
  const lines = [`${at}. ${count(nodes.length, unit)}: ${cutting}`];
  if (rough) lines.push('   too large to try each candidate: these are the lightest');
  for (const { from, to, n, back, imports } of cuts) {
    lines.push(`   ${short(from)} -> ${short(to)}${unit === 'files' ? '' : `  (${count(n, 'imports')})`}`);
    if (imports) {
      const more = imports.length - IMPORTS_SHOWN;
      lines.push(`     ${imports.slice(0, IMPORTS_SHOWN).map((d) => `${d.from} -> ${d.to}`).join(', ')}${more > 0 ? ` (+${more} more)` : ''}`);
    }
    const way = back.map(short);
    const steps = way.length > BACK_SHOWN ? [...way.slice(0, 3), `… ${way.length - 5} more …`, ...way.slice(-2)] : way;
    lines.push(`     back: ${steps.join(' -> ')}`);
  }
  return lines;
}
