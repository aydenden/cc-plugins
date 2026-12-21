/**
 * Changed-file lists from git and gh, normalised to one shape. Pure: parses command output text.
 *
 * Sources and their ceilings (references/change-sources.md):
 *   git diff (local clone)           no ceiling — preferred
 *   gh api pulls/{n}/files --paginate up to 3000 files
 *   gh pr view --json files          100 files (GraphQL files(first: 100)) — not used
 */

/** @typedef {{path: string, status: 'A'|'M'|'D'|'R', add: number, del: number, from?: string}} Change */

/**
 * `git diff --name-status -M` lines → status by path.
 * @param {string} text
 * @returns {Map<string, {status: string, from?: string}>}
 */
export function parseNameStatus(text) {
  const out = new Map();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const [code, a, b] = line.split('\t');
    const s = code[0];
    if (s === 'R' || s === 'C') out.set(b, { status: s === 'R' ? 'R' : 'A', from: s === 'R' ? a : undefined });
    else out.set(a, { status: s === 'T' ? 'M' : s });
  }
  return out;
}

/** Expand git's rename shorthand `dir/{old => new}/f` or `old => new` to the new path. */
function renamedTo(p) {
  const brace = /^(.*)\{(.*) => (.*)\}(.*)$/.exec(p);
  if (brace) return `${brace[1]}${brace[3]}${brace[4]}`.replace(/\/\//g, '/');
  const plain = /^(.*) => (.*)$/.exec(p);
  return plain ? plain[2] : p;
}

/**
 * `git diff --numstat -M` lines → line counts by path. Binary files show "-" and count as 0.
 * @param {string} text
 * @returns {Map<string, {add: number, del: number}>}
 */
export function parseNumstat(text) {
  const out = new Map();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const [add, del, ...rest] = line.split('\t');
    out.set(renamedTo(rest.join('\t')), { add: add === '-' ? 0 : Number(add), del: del === '-' ? 0 : Number(del) });
  }
  return out;
}

/**
 * Join name-status and numstat output into changes, plus untracked files as additions.
 * @param {string} nameStatus
 * @param {string} numstat
 * @param {string[]} [untracked]
 * @returns {Change[]}
 */
export function gitChanges(nameStatus, numstat, untracked = []) {
  const status = parseNameStatus(nameStatus);
  const counts = parseNumstat(numstat);
  const changes = [...status].map(([path, s]) => ({ path, status: s.status, ...(counts.get(path) ?? { add: 0, del: 0 }), ...(s.from ? { from: s.from } : {}) }));
  for (const p of untracked) if (!status.has(p)) changes.push({ path: p, status: 'A', add: 0, del: 0 });
  return changes.sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * The files of a working tree, and the blob ids git already holds for those whose working copy
 * matches the index, from `git ls-files -s -z` and `git status --porcelain -z --untracked-files=all`.
 * Files deleted from the working tree are left out; untracked files come after the tracked ones.
 * @param {string} stageZ
 * @param {string} statusZ
 * @returns {{files: string[], oids: Map<string, string>}}
 */
export function worktreeFiles(stageZ, statusZ) {
  const untracked = [];
  const gone = new Set();
  const edited = new Set();
  const fields = statusZ.split('\0');
  for (let i = 0; i < fields.length; i++) {
    const entry = fields[i];
    if (entry.length < 4) continue;
    const [x, y, p] = [entry[0], entry[1], entry.slice(3)];
    // a rename or copy is followed by a field holding its source path
    if ('RC'.includes(x) || 'RC'.includes(y)) i++;
    if (x === '?') untracked.push(p);
    else if (y !== ' ') {
      edited.add(p);
      if (y === 'D') gone.add(p);
    }
  }
  const files = [];
  const oids = new Map();
  for (const line of stageZ.split('\0')) {
    const m = /^\d+ ([0-9a-f]+) (\d)\t(.+)$/.exec(line);
    if (!m || gone.has(m[3])) continue;
    // a conflicted file has one line per stage, and no single blob
    if (m[2] === '0' && !edited.has(m[3])) oids.set(m[3], m[1]);
    if (files[files.length - 1] !== m[3]) files.push(m[3]);
  }
  return { files: [...files, ...untracked], oids };
}

/** Changed files listed one by one before the rest are left to the counts. */
export const CHANGES_LISTED = 50;

/**
 * Counts that fit a screen however long the change list is: files and lines by status, overall and
 * per folder (the first two directories; files at the root go under '.').
 * @param {Change[]} changes
 * @returns {{total: {files: number, add: number, del: number}, folders: Array<{folder: string, files: number, add: number, del: number}>}}
 *   both also carry a count per status that occurs (A, M, D, R)
 */
export function summarize(changes) {
  const tally = (into, c) => {
    into.files += 1;
    into.add += c.add;
    into.del += c.del;
    into[c.status] = (into[c.status] ?? 0) + 1;
  };
  const total = { files: 0, add: 0, del: 0 };
  const byFolder = new Map();
  for (const c of changes) {
    tally(total, c);
    const dirs = c.path.split('/').slice(0, -1);
    const folder = dirs.length ? dirs.slice(0, 2).join('/') : '.';
    if (!byFolder.has(folder)) byFolder.set(folder, { folder, files: 0, add: 0, del: 0 });
    tally(byFolder.get(folder), c);
  }
  const folders = [...byFolder.values()].sort((a, b) => b.files - a.files || a.folder.localeCompare(b.folder));
  return { total, folders };
}

const GH_STATUS ={ added: 'A', removed: 'D', modified: 'M', renamed: 'R', copied: 'A', changed: 'M', unchanged: 'M' };

/**
 * Lines of `gh api … pulls/{n}/files --jq '.[] | [.status, .filename, .additions, .deletions, (.previous_filename // "")] | @tsv'`.
 * @param {string} tsv
 * @returns {Change[]}
 */
export function ghChanges(tsv) {
  return tsv
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => {
      const [status, path, add, del, from] = l.split('\t');
      const s = GH_STATUS[status];
      if (!s) throw new Error(`unknown file status from GitHub: "${status}"`);
      return { path, status: s, add: Number(add), del: Number(del), ...(from ? { from } : {}) };
    })
    .sort((a, b) => a.path.localeCompare(b.path));
}
