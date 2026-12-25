/**
 * Reading a commit without checking it out: what `git ls-tree` and `git cat-file` print, and the
 * two ends a range names. Pure: parses command output.
 */

/**
 * `git ls-tree -r -z <commit>` output → the commit's files.
 * @param {string} lsTreeZ
 * @returns {{files: string[], oids: Map<string, string>}} files: regular files and symbolic links;
 *   oids: blob id by path, for regular files only — a link's blob holds its target, not source
 */
export function parseTree(lsTreeZ) {
  const files = [];
  const oids = new Map();
  for (const line of lsTreeZ.split('\0')) {
    const m = /^(100|120)\d{3} blob ([0-9a-f]+)\t(.+)$/s.exec(line);
    if (!m) continue;
    files.push(m[3]);
    if (m[1] === '100') oids.set(m[3], m[2]);
  }
  return { files, oids };
}

/**
 * `git cat-file --batch` output → the blobs, in the order they were asked for.
 * @param {Buffer} out
 * @returns {Buffer[]}
 */
export function parseBatch(out) {
  const blobs = [];
  for (let at = 0; at < out.length;) {
    const nl = out.indexOf(10, at);
    const header = out.toString('utf8', at, nl < 0 ? out.length : nl);
    const m = /^[0-9a-f]+ blob (\d+)$/.exec(header);
    if (!m) throw new Error(`git cat-file: expected a blob, got "${header}"`);
    const end = nl + 1 + Number(m[1]);
    blobs.push(out.subarray(nl + 1, end));
    at = end + 1;
  }
  return blobs;
}

/**
 * The two ends `git diff <range>` compares.
 * @param {string} range
 * @returns {{from: string, to: string, mergeBase: boolean}|null} mergeBase: the left end is the
 *   merge base of the two; null when the range names no second end
 */
export function rangeEnds(range) {
  const m = /^(.*?)(\.{2,3})(.*)$/.exec(range);
  return m && { from: m[1] || 'HEAD', to: m[3] || 'HEAD', mergeBase: m[2] === '...' };
}
