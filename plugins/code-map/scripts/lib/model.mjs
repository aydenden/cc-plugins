/**
 * The meaning layer: the groups Claude writes in model.json, laid over the fact layer (graph.json).
 * Pure — assigns files to groups, decides what is visible at the current zoom, and folds file
 * edges into edges between visible boxes.
 *
 * model.json shape (see references/model-schema.md):
 *   { name, exclude?: [glob], groups: [Group], outside?: [{id, name, packages: [glob]}],
 *     actors?: [{id, name}], links?: [{from, to, label?}] }
 *   Group = { id, name, summary?, paths?: [glob], quiet?: true, children?: [Group] }
 */

/**
 * Glob to RegExp: `**` crosses folders, `*` and `?` stay inside one.
 * @param {string} glob
 */
export function globRe(glob) {
  const body = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\/?/g, '\0')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/\0/g, '.*');
  return new RegExp(`^${body}$`);
}

const matchesAny = (globs = [], s) => globs.some((g) => globRe(g).test(s));

/** Every group with its ancestor chain, in tree order. */
function walk(groups, chain = [], out = []) {
  for (const g of groups) {
    const here = [...chain, g];
    out.push({ group: g, chain: here });
    if (g.children) walk(g.children, here, out);
  }
  return out;
}

/**
 * Check the model's shape. Returns problems instead of throwing so the caller can show them all at once.
 * @param {object} model
 * @returns {string[]}
 */
export function validateModel(model) {
  const problems = [];
  if (!model || !Array.isArray(model.groups) || !model.groups.length) return ['model.groups must be a non-empty array'];
  const ids = new Set();
  const add = (id, where) => {
    if (!id || typeof id !== 'string') problems.push(`${where}: missing id`);
    else if (ids.has(id)) problems.push(`duplicate id "${id}"`);
    else ids.add(id);
  };
  for (const { group } of walk(model.groups)) {
    add(group.id, 'group');
    if (!group.name) problems.push(`group "${group.id}": missing name`);
    if (!group.paths?.length && !group.children?.length) problems.push(`group "${group.id}": needs paths or children`);
  }
  for (const o of model.outside ?? []) add(o.id, 'outside');
  for (const a of model.actors ?? []) add(a.id, 'actor');
  for (const l of model.links ?? []) {
    for (const end of [l.from, l.to]) if (!ids.has(end)) problems.push(`link ${l.from}→${l.to}: unknown id "${end}"`);
  }
  return problems;
}

/**
 * Owner chain of each file: children are tried before their parent's own paths, so a parent's
 * `paths` acts as a fallback; among siblings the first match in tree order wins.
 * @param {object} model
 * @param {string[]} files
 * @returns {{owner: Map<string, string[]>, unplaced: string[], excluded: string[]}}
 */
export function assignFiles(model, files) {
  const owner = new Map();
  const unplaced = [];
  const excluded = [];
  const find = (groups, chain, file) => {
    for (const g of groups) {
      const here = [...chain, g.id];
      if (g.children) {
        const hit = find(g.children, here, file);
        if (hit) return hit;
      }
      if (matchesAny(g.paths, file)) return here;
    }
    return null;
  };
  for (const f of files) {
    if (matchesAny(model.exclude, f)) { excluded.push(f); continue; }
    const chain = find(model.groups, [], f);
    if (chain) owner.set(f, chain);
    else unplaced.push(f);
  }
  return { owner, unplaced, excluded };
}

/**
 * What is drawn at the current zoom and how files fold into it.
 * A file shows as the first closed group on its chain; when every group on the chain is open it shows as itself.
 * @param {object} model
 * @param {{files: string[], edges: Array<{from: string, to: string}>, externals: Record<string, string[]>}} graph
 * @param {{open?: string[]}} [opts]
 * @returns the view; `boxesOf` gives the two boxes a dependency joins, for a file of this graph or
 *   of an earlier one, and `chainOf` the groups that own such a file
 */
export function buildView(model, graph, { open = [] } = {}) {
  const opened = new Set(open);
  const all = walk(model.groups);
  const byId = new Map(all.map((e) => [e.group.id, e]));
  for (const id of opened) if (!byId.has(id)) throw new Error(`cannot open "${id}": no such group`);
  const { owner, unplaced, excluded } = assignFiles(model, graph.files);

  const quietIds = new Set(all.filter((e) => e.group.quiet).map((e) => e.group.id));
  const visibleOfChain = (chain) => chain.find((id) => !opened.has(id)) ?? null;
  // a deleted file is not in the graph any more but still belongs to a group for change overlays
  const absent = new Map();
  const chainOf = (file) => {
    if (owner.has(file)) return owner.get(file);
    if (!absent.has(file)) absent.set(file, assignFiles(model, [file]).owner.get(file));
    return absent.get(file);
  };
  const nodeOf = (file) => {
    const chain = chainOf(file);
    if (!chain) return null;
    return visibleOfChain(chain) ?? `file:${file}`;
  };
  const nodeOfId = (id) => {
    const e = byId.get(id);
    return e ? visibleOfChain(e.chain.map((g) => g.id)) ?? id : id;
  };
  const isQuiet = (file) => chainOf(file)?.some((id) => quietIds.has(id));
  const outsideOf = (pkg) => (model.outside ?? []).find((o) => matchesAny(o.packages, pkg));
  /**
   * @param {import('./compare.mjs').Dep} dep
   * @param {(file: string) => string} [now] today's name of a file, for a dependency of an earlier graph
   * @returns {{from: string, to: string}|null} null when the map draws no arrow for it
   */
  const boxesOf = (dep, now = (f) => f) => {
    // a file drawn as itself is the same box under its new name; a group's box stays where the file was
    const boxOf = (file) => {
      const box = nodeOf(file);
      const renamed = box?.startsWith('file:') ? nodeOf(now(file)) : null;
      return renamed?.startsWith('file:') ? renamed : box;
    };
    if (isQuiet(dep.from) || (!dep.external && isQuiet(dep.to))) return null;
    const from = boxOf(dep.from);
    const to = dep.external ? outsideOf(dep.to)?.id : boxOf(dep.to);
    return from && to && from !== to ? { from, to } : null;
  };

  const counts = new Map();
  const nodes = new Set();
  for (const f of owner.keys()) nodes.add(nodeOf(f));
  const bump = (from, to, label) => {
    if (from === to) return;
    const k = `${from}\0${to}\0${label ?? ''}`;
    counts.set(k, { from, to, label, n: (counts.get(k)?.n ?? 0) + 1 });
  };
  const bumpDep = (dep) => {
    const boxes = boxesOf(dep);
    if (boxes) bump(boxes.from, boxes.to);
  };
  for (const { from, to } of graph.edges) bumpDep({ from, to });

  const unmatchedExternals = {};
  for (const [pkg, users] of Object.entries(graph.externals ?? {})) {
    const out = outsideOf(pkg);
    if (!out) { unmatchedExternals[pkg] = users.length; continue; }
    nodes.add(out.id);
    for (const from of users) bumpDep({ from, to: pkg, external: true });
  }
  for (const l of model.links ?? []) {
    const from = nodeOfId(l.from);
    const to = nodeOfId(l.to);
    nodes.add(from); nodes.add(to);
    bump(from, to, l.label);
  }
  nodes.delete(null);

  // a labelled link and an import edge between the same boxes draw once, with the label
  const edges = [...counts.values()];
  const labelled = new Set(edges.filter((e) => e.label).map((e) => `${e.from}\0${e.to}`));
  const merged = edges.filter((e) => e.label || !labelled.has(`${e.from}\0${e.to}`));

  const fileCount = new Map();
  for (const f of owner.keys()) {
    const n = nodeOf(f);
    fileCount.set(n, (fileCount.get(n) ?? 0) + 1);
  }
  return { model, byId, opened, owner, nodes: [...nodes], edges: merged, unplaced, excluded, unmatchedExternals, fileCount, nodeOf, chainOf, boxesOf };
}

/** Arrows above which a map is too busy to read and viewWarnings says so. */
export const DEFAULT_MAX_EDGES = 25;

/**
 * Warnings the reader should act on before trusting the map.
 * @param {ReturnType<typeof buildView>} view
 * @param {{maxEdges?: number}} [opts]
 * @returns {string[]}
 */
export function viewWarnings(view, { maxEdges = DEFAULT_MAX_EDGES } = {}) {
  const w = [];
  if (view.unplaced.length) w.push(`${view.unplaced.length} file(s) unplaced — add them to a group's paths or to exclude`);
  if (view.edges.length > maxEdges) w.push(`${view.edges.length} arrows (> ${maxEdges}) — open fewer groups, mark a hub quiet, or draw one box at a time`);
  const groupNodes = view.nodes.filter((n) => view.byId.has(n) && !view.byId.get(n).group.quiet);
  const isGroupNode = new Set(groupNodes);
  for (const n of groupNodes) {
    const peers = new Set(view.edges.filter((e) => e.from === n || e.to === n).map((e) => (e.from === n ? e.to : e.from)));
    // A hub is measured against the group boxes only; outside packages and actors would inflate it.
    const groupPeers = [...peers].filter((p) => isGroupNode.has(p)).length;
    if (groupNodes.length > 3 && groupPeers >= groupNodes.length - 1) w.push(`"${n}" connects to every other box — split it or mark it quiet`);
    if (!peers.size && (view.fileCount.get(n) ?? 0) > 0) w.push(`"${n}" connects to nothing — merge it or add a link`);
  }
  return w;
}

/**
 * The group boxes with the most arrows, each with a pattern matching its files — the next sheets to
 * draw when one map holds too many arrows: one box and how it connects, rather than everything.
 * @param {ReturnType<typeof buildView>} view
 * @param {number} [top]
 * @returns {Array<{id: string, name: string, arrows: number, pattern: string}>} busiest first, ties by id
 */
export function busiestBoxes(view, top = 3) {
  const globsOf = (g) => [...(g.paths ?? []), ...(g.children ?? []).flatMap(globsOf)];
  return view.nodes.filter((n) => view.byId.has(n))
    .map((id) => ({ id, arrows: view.edges.filter((e) => e.from === id || e.to === id).length }))
    .filter((b) => b.arrows > 0)
    .sort((a, b) => b.arrows - a.arrows || a.id.localeCompare(b.id))
    .slice(0, top)
    .map(({ id, arrows }) => {
      const group = view.byId.get(id).group;
      return { id, name: group.name, arrows, pattern: globsOf(group).map((g) => globRe(g).source.replaceAll('\\/', '/')).join('|') };
    });
}

/**
 * Fold changed files onto visible boxes.
 * @param {ReturnType<typeof buildView>} view
 * @param {Array<{path: string, status: string, add?: number, del?: number}>} changes
 * @returns {{byNode: Map<string, {files: number, add: number, del: number, added: number}>, outside: string[]}}
 */
export function foldChanges(view, changes) {
  const byNode = new Map();
  const outside = [];
  for (const c of changes) {
    const n = view.nodeOf(c.path);
    if (!n) { outside.push(c.path); continue; }
    const s = byNode.get(n) ?? { files: 0, add: 0, del: 0, added: 0 };
    s.files++;
    s.add += c.add ?? 0;
    s.del += c.del ?? 0;
    if (c.status === 'A') s.added++;
    byNode.set(n, s);
  }
  return { byNode, outside };
}

/**
 * Top-level groups that contain at least one changed file — what "open the changes" opens.
 * @param {object} model
 * @param {string[]} files
 * @param {string[]} changedPaths
 */
export function groupsWithChanges(model, files, changedPaths) {
  const { owner } = assignFiles(model, [...new Set([...files, ...changedPaths])]);
  const out = new Set();
  for (const p of changedPaths) {
    const chain = owner.get(p);
    if (chain && model.groups.find((g) => g.id === chain[0])?.children) out.add(chain[0]);
  }
  return [...out];
}
