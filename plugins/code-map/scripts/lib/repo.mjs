/**
 * Where a folder the CLI was pointed at sits in its repository. Pure: the caller resolves both
 * paths on disk first.
 */

const norm = (p, caseless) => {
  const s = p.replaceAll('\\', '/').replace(/\/+$/, '');
  return caseless ? s.toLowerCase() : s;
};

/**
 * The path from the repo root to a folder strictly inside it.
 * @param {string} dir the folder given as --repo or the working folder, resolved
 * @param {string} root the repo root git reports
 * @param {{caseless: boolean}} opts whether the file system ignores case (Windows, macOS default)
 * @returns {string|null} `a/b/` with a trailing slash, as --prefix takes it; null at the root or outside
 */
export function subfolderOf(dir, root, { caseless }) {
  const d = norm(dir, caseless);
  const r = norm(root, caseless);
  if (!d.startsWith(`${r}/`)) return null;
  // sliced from the original so the folder keeps the case it has on disk
  return `${dir.replaceAll('\\', '/').replace(/\/+$/, '').slice(r.length + 1)}/`;
}
