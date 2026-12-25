/**
 * One result, three shapes: Mermaid for a reader, text for a terminal or a log, JSON for another
 * tool. Every shape carries the same provenance line, so whoever reads the output later can tell
 * which command made it, from which commit, off which graph and when. Pure: result in, string out.
 */

import { renderFocus, withComment } from './render.mjs';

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
 */

/**
 * @typedef {object} Result
 * @property {string} [title]
 * @property {Array<{id: string, role?: string, group?: string|null, count?: number, label?: string}>} nodes ids are repo paths unless a label is given
 * @property {Array<{from: string, to: string, label?: string, conf?: 'fact'|'inferred', change?: 'born'|'gone', imports?: string[]}>} edges an edge with a
 *   conf is an integration link, drawn apart from imports; one with a change came or went, and imports lists what is behind it
 * @property {string} [mermaid] the chart when it was drawn elsewhere; otherwise nodes are drawn boxed by group
 * @property {number} [maxFiles] files a drawn chart may hold before it leaves the rest off
 */

/**
 * The provenance as one line, without a comment marker.
 * @param {Provenance} p
 * @returns {string}
 */
export function provenanceLine(p) {
  const args = p.args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a));
  const head = p.head ? `${p.head.slice(0, 7)}${p.dirty ? '(dirty)' : ''}` : 'none';
  return [`code-map@${p.version} ${[p.command, ...args].join(' ')}`, `HEAD ${head}`, `graph ${p.builtAt ?? 'none'}`, `at ${p.at}`].join(' | ');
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
 * @returns {{text: string, dropped: number}} dropped: files a chart left off for size
 */
export function emit(result, { format = 'mermaid', provenance } = {}) {
  if (!FORMATS.includes(format)) throw new RangeError(`format "${format}" is not one of mermaid | text | json`);
  const line = provenance ? provenanceLine(provenance) : null;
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
