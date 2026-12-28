/**
 * The regex extractor — the fallback for languages tree-sitter cannot read in this install (facts.mjs
 * decides). What regex cannot see (dynamic imports, macro-made modules) is missed rather than guessed.
 * Pure.
 */

/**
 * Import specifiers written in one file, by regex.
 * @param {string} lang a language id from packs.mjs
 * @param {string} text
 * @returns {string[]}
 */
export function specsOf(lang, text) {
  const all = (re, group = 1) => [...text.matchAll(re)].map((m) => m[group]);
  switch (lang) {
    case 'js':
      return [
        ...all(/(?:^|\n)\s*(?:import|export)(?!\s+type\b)[^'"`;]*?from\s*['"]([^'"]+)['"]/g),
        ...all(/(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g),
        ...all(/(?:\bimport|\brequire)\(\s*['"]([^'"]+)['"]\s*\)/g),
      ];
    case 'py':
      return [
        ...[...text.matchAll(/^\s*from\s+(\.*[\w.]*)\s+import\s+(?:\(([^)]*)\)|([\w \t,*]+))/gm)].flatMap((m) => {
          const names = (m[2] ?? m[3]).split(',').map((s) => s.trim().split(/\s+/)[0]).filter((s) => s && s !== '*');
          // "from pkg import mod" may name a submodule; resolve() falls back to the package when it is not one
          return [m[1], ...names.map((n) => `${m[1]}${m[1].endsWith('.') ? '' : '.'}${n}`)];
        }),
        ...all(/^\s*import\s+([\w., ]+)$/gm).flatMap((s) => s.split(',').map((x) => x.trim().split(/\s+/)[0])),
      ];
    case 'go': {
      const block = all(/^import\s*\(([^)]*)\)/gm).flatMap((b) => [...b.matchAll(/"([^"]+)"/g)].map((m) => m[1]));
      return [...block, ...all(/^import\s+(?:[\w.]+\s+)?"([^"]+)"/gm)];
    }
    case 'java':
      return all(/^\s*import\s+(?:static\s+)?([\w.]+(?:\.\*)?)\s*;?\s*$/gm);
    case 'c':
      return all(/^[ \t]*#[ \t]*include[ \t]*("[^"]+"|<[^>]+>)/gm);
    case 'rust':
      return [
        ...all(/^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;/gm).map((m) => `mod:${m}`),
        ...all(/\buse\s+([\w:]+)/g),
      ];
    default:
      return [];
  }
}
