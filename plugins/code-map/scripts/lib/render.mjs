/**
 * Mermaid text for the structure map and the state chart. Pure: views in, strings out.
 * Mermaid text is the output on purpose — GitHub, Claude artifacts and most chat surfaces render it,
 * so nothing has to be installed to see it.
 */

const safeId = (prefix, id) => `${prefix}_${String(id).replace(/[^A-Za-z0-9_]/g, '_')}`;
const label = (s) => String(s).replace(/"/g, '#quot;').replace(/[<>]/g, (c) => (c === '<' ? '#lt;' : '#gt;'));

/**
 * Put a comment line right under the diagram's type line. Mermaid skips `%%` lines; above the
 * type line it would sit inside or before the `---` front matter, which must come first.
 * @param {string} text Mermaid
 * @param {string} comment without the `%%`
 * @returns {string}
 */
export function withComment(text, comment) {
  const lines = text.split('\n');
  const at = lines.findIndex((l) => /^(flowchart|graph|stateDiagram-v2|sequenceDiagram)\b/.test(l));
  if (at < 0) return text;
  lines.splice(at + 1, 0, `%% ${comment}`);
  return lines.join('\n');
}

const CHANGE_CLASSES = [
  'classDef changed fill:#fff3bf,stroke:#f08c00,stroke-width:2px',
  'classDef added fill:#d3f9d8,stroke:#2f9e44,stroke-width:2px',
  'classDef quiet fill:#f1f3f5,stroke:#adb5bd,color:#868e96',
];

// what a change did to an arrow, told by its shape and word as well as its colour
const CHANGED_ARROWS = {
  born: { arrow: '==>|new|', style: 'stroke:#2f9e44,stroke-width:3px' },
  gone: { arrow: '-.->|gone|', style: 'stroke:#e03131,stroke-width:2px' },
};

/**
 * Structure map as a Mermaid flowchart.
 * @param {ReturnType<import('./model.mjs').buildView>} view an edge with a `change` (compare.mjs overlayDeps) is drawn apart
 * @param {{changes?: ReturnType<import('./model.mjs').foldChanges>, summaries?: boolean, direction?: string}} [opts]
 * @returns {string}
 */
export function renderStructure(view, { changes, summaries = false, direction = 'LR' } = {}) {
  const { model, byId, opened } = view;
  const visible = new Set(view.nodes);
  if (changes) for (const n of changes.byNode.keys()) visible.add(n);
  const idOf = (n) => (n.startsWith('file:') ? safeId('f', n.slice(5)) : byId.has(n) ? safeId('g', n) : safeId('x', n));
  const lines = [`flowchart ${direction}`];
  const classes = [];

  /** Escaped box text; the only markup it carries is the <br/> and <i> added here. */
  const boxText = (n) => {
    if (n.startsWith('file:')) return label(n.slice(5).split('/').pop());
    const g = byId.get(n)?.group;
    let text = label(g.name);
    const count = view.fileCount.get(n);
    if (count) text += ` (${count})`;
    if (summaries && g.summary) text += `<br/><i>${label(g.summary)}</i>`;
    return text;
  };
  const decorate = (n) => {
    const c = changes?.byNode.get(n);
    if (!c) return '';
    return `<br/>+${c.add} −${c.del}${c.files > 1 ? ` · ${c.files} files` : ''}`;
  };
  const emitNode = (n, pad) => {
    lines.push(`${pad}${idOf(n)}["${boxText(n)}${decorate(n)}"]`);
    const c = changes?.byNode.get(n);
    if (c) classes.push(`class ${idOf(n)} ${c.added === c.files ? 'added' : 'changed'}`);
    else if (byId.get(n)?.group.quiet) classes.push(`class ${idOf(n)} quiet`);
  };

  const emitGroup = (g, pad) => {
    if (opened.has(g.id)) {
      lines.push(`${pad}subgraph ${safeId('g', g.id)}["${label(g.name)}"]`);
      for (const child of g.children ?? []) emitGroup(child, `${pad}  `);
      for (const n of visible) {
        if (n.startsWith('file:') && view.byId.has(g.id)) {
          const f = n.slice(5);
          const chain = view.chainOf(f) ?? [];
          if (chain[chain.length - 1] === g.id && chain.every((id) => opened.has(id))) emitNode(n, `${pad}  `);
        }
      }
      lines.push(`${pad}end`);
    } else if (visible.has(g.id)) {
      emitNode(g.id, pad);
    }
  };

  lines.push(`  subgraph ${safeId('sys', 'root')}["${label(model.name ?? 'System')}"]`);
  for (const g of model.groups) emitGroup(g, '    ');
  lines.push('  end');
  for (const a of model.actors ?? []) if (visible.has(a.id)) lines.push(`  ${idOf(a.id)}(["${label(a.name)}"])`);
  for (const o of model.outside ?? []) if (visible.has(o.id)) lines.push(`  ${idOf(o.id)}{{"${label(o.name)}"}}`);

  for (const e of view.edges) {
    const arrow = CHANGED_ARROWS[e.change]?.arrow ?? (e.label ? `-->|${label(e.label)}|` : '-->');
    lines.push(`  ${idOf(e.from)} ${arrow} ${idOf(e.to)}`);
  }
  for (const [change, { style }] of Object.entries(CHANGED_ARROWS)) {
    // Mermaid knows an arrow by its position among those written above
    const at = view.edges.flatMap((e, i) => (e.change === change ? [i] : []));
    if (at.length) lines.push(`  linkStyle ${at.join(',')} ${style}`);
  }
  if (classes.length || [...visible].some((n) => byId.get(n)?.group.quiet)) {
    lines.push(...CHANGE_CLASSES.map((c) => `  ${c}`), ...classes.map((c) => `  ${c}`));
  }
  return lines.join('\n');
}

// a link (an edge with a confidence) stands apart from imports, and a guessed one looks weaker
const ARROW = { fact: '==>', inferred: '-.->' };

/**
 * A focus graph of files, boxed by the group that owns them.
 * @param {{nodes: Array<{file: string, role: 'focus'|'user'|'dependency'|'definition'}>, edges: Array<{from: string, to: string, label?: string, conf?: 'fact'|'inferred'}>}} focus
 * @param {(file: string) => string|null} groupName name of the group a file belongs to, or null
 * @param {{title?: string, maxFiles?: number, labelOf?: (file: string) => string}} [opts] labelOf: box text for a file, the whole path by default
 * @returns {{text: string, dropped: number}}
 */
export function renderFocus(focus, groupName, { title, maxFiles = 40, labelOf = (f) => f } = {}) {
  const kept = focus.nodes.slice(0, maxFiles);
  const keep = new Set(kept.map((n) => n.file));
  const lines = ['flowchart LR'];
  if (title) lines.unshift('---', `title: ${title.replace(/\n/g, ' ')}`, '---');
  const byGroup = new Map();
  for (const n of kept) {
    const g = groupName(n.file) ?? 'Unplaced';
    (byGroup.get(g) ?? byGroup.set(g, []).get(g)).push(n);
  }
  let gi = 0;
  for (const [g, nodes] of byGroup) {
    lines.push(`  subgraph grp${gi++}["${label(g)}"]`);
    for (const n of nodes) lines.push(`    ${safeId('f', n.file)}["${label(labelOf(n.file))}"]`);
    lines.push('  end');
  }
  for (const e of focus.edges) {
    if (keep.has(e.from) && keep.has(e.to)) lines.push(`  ${safeId('f', e.from)} ${ARROW[e.conf] ?? '-->'}${e.label ? `|${label(e.label)}|` : ''} ${safeId('f', e.to)}`);
  }
  lines.push('  classDef focus fill:#d0ebff,stroke:#1c7ed6,stroke-width:2.5px');
  for (const n of kept) if (n.role === 'focus' || n.role === 'definition') lines.push(`  class ${safeId('f', n.file)} focus`);
  return { text: lines.join('\n'), dropped: focus.nodes.length - kept.length };
}

/**
 * Cycles as a flowchart, a frame for each: only the loops that pass through an edge to cut, since
 * a large cycle drawn whole cannot be read.
 * @param {import('./cycles.mjs').Cycle[]} cycles
 * @param {{none: string, labelOf?: (id: string) => string, maxNodes?: number}} opts none: what the
 *   chart says when there is no cycle
 * @returns {{text: string, dropped: number}} dropped: cycles left off for size
 */
export function renderCycles(cycles, { none, labelOf = (id) => id, maxNodes = 40 }) {
  const lines = ['flowchart LR'];
  if (!cycles.length) return { text: [...lines, `  none["${label(none)}"]`].join('\n'), dropped: 0 };
  const arrows = [];
  const marked = [];
  let boxes = 0;
  let drawn = 0;
  for (const cycle of cycles) {
    const ids = new Map();
    const edges = new Map();
    for (const { from, to, back } of cycle.cuts) {
      const added = back.filter((n) => !ids.has(n)).length;
      if (arrows.length + edges.size && boxes + ids.size + added > maxNodes) break;
      for (const n of back) if (!ids.has(n)) ids.set(n, `c${drawn}_${ids.size}`);
      back.slice(1).forEach((n, i) => { const key = `${back[i]}\0${n}`; if (!edges.has(key)) edges.set(key, false); });
      edges.set(`${from}\0${to}`, true);
    }
    if (!edges.size) break;
    lines.push(`  subgraph cyc${drawn}["${drawn + 1}"]`, ...[...ids].map(([n, id]) => `    ${id}["${label(labelOf(n))}"]`), '  end');
    for (const [key, isCut] of edges) {
      const [from, to] = key.split('\0');
      if (isCut) marked.push(arrows.length);
      arrows.push(`  ${ids.get(from)} ${isCut ? '-.->|cut|' : '-->'} ${ids.get(to)}`);
    }
    boxes += ids.size;
    drawn++;
  }
  lines.push(...arrows, `  linkStyle ${marked.join(',')} ${CHANGED_ARROWS.gone.style}`);
  return { text: lines.join('\n'), dropped: cycles.length - drawn };
}

const STATE_CLASSES = [
  'classDef breaks fill:#ffecee,stroke:#e72e3b,stroke-width:2.5px,color:#cd2834',
  'classDef mayBreak fill:#fff3e6,stroke:#e8730c,stroke-width:2.5px,color:#b85a06',
  'classDef bugPath stroke:#1680f3,stroke-width:2.5px',
];

/**
 * A counterexample as Mermaid sequenceDiagram. Lanes get short ids so any name is safe.
 * @param {NonNullable<ReturnType<import('./check.mjs').sequenceOf>>} seq
 * @returns {string}
 */
export function renderSequence(seq) {
  const lines = [];
  if (seq.title) lines.push('---', `title: ${seq.title.replace(/\n/g, ' ')}`, '---');
  lines.push('sequenceDiagram');
  const id = new Map(seq.lanes.map((l, i) => [l, `L${i}`]));
  // `;` ends a statement and `#` starts an entity in a sequence message
  const text = (s) => label(String(s).replace(/#/g, '#35;').replace(/;/g, '#59;').replace(/\n/g, ' '));
  for (const l of seq.lanes) lines.push(`  participant ${id.get(l)} as ${text(l)}`);
  for (const r of seq.rows) {
    if (r.kind === 'note') lines.push(`  Note over ${id.get(r.lane)}: ${text(r.text)}`);
    else lines.push(`  ${id.get(r.from)}${r.lost ? '-x' : '->>'}${id.get(r.to)}: ${text(r.text)}`);
  }
  return lines.join('\n');
}

/**
 * State chart as Mermaid stateDiagram-v2.
 * @param {{title?: string, states: Array<{id: string, label: string, mark?: 'breaks'|'mayBreak', bugPath?: boolean}>,
 *          starts: string[], arrows: Array<{from: string, to: string, label: string}>}} chart
 * @returns {string}
 */
export function renderStates(chart) {
  const lines = [];
  if (chart.title) lines.push('---', `title: ${chart.title.replace(/\n/g, ' ')}`, '---');
  lines.push('stateDiagram-v2');
  for (const s of chart.states) lines.push(`  state "${label(s.label)}" as ${s.id}`);
  for (const s of chart.starts) lines.push(`  [*] --> ${s}`);
  for (const a of chart.arrows) lines.push(`  ${a.from} --> ${a.to}${a.label ? ` : ${a.label.replace(/[:;]/g, ' ')}` : ''}`);
  const marks = chart.states.filter((s) => s.mark || s.bugPath);
  if (marks.length) {
    lines.push(...STATE_CLASSES.map((c) => `  ${c}`));
    for (const s of marks) {
      if (s.mark) lines.push(`  class ${s.id} ${s.mark}`);
      else lines.push(`  class ${s.id} bugPath`);
    }
  }
  return lines.join('\n');
}
