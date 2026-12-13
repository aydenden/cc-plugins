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

const GH_STATUS = { added: 'A', removed: 'D', modified: 'M', renamed: 'R', copied: 'A', changed: 'M', unchanged: 'M' };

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
