/**
 * Language packs — one row per language: the extensions it owns, the tree-sitter-wasm grammar that
 * parses each extension, and the separator its import paths use. The query for a grammar lives in
 * `scripts/queries/<grammar>.scm`; this table is the only place an extension is assigned. Pure.
 *
 * Capture names every query shares:
 * - `@import`          a specifier as written
 * - `@import.member`   a name imported from the `@import` of the same match; becomes `<import><sep><member>`
 * - `@import.<kind>`   a specifier of a special kind; becomes `<kind>:<text>` (Rust `mod x;` → `mod:x`)
 * - `@import.path`     a file path rather than a module name; becomes `path:<text>`
 * - `@exclude`         drops the `@import` on the same node (TypeScript `import type`)
 * - `@module`          a module, namespace or package name the file declares
 * Captures starting with `_` are helpers for predicates and are ignored.
 */

import path from 'node:path';

/** Capture name roots a query may use. */
export const CAPTURES = ['import', 'exclude', 'module'];

/**
 * @typedef {object} LangPack
 * @property {string} lang language id; the resolver and the regex fallback are keyed by it
 * @property {Record<string, string|null>} exts extension → grammar; null when no grammar reads it yet
 * @property {string} [sep] joins `@import` and `@import.member`
 * @property {import('./resolve.mjs').ResolveRule} [resolve] for languages without a resolver in graph.mjs
 */

/** @type {LangPack[]} */
export const PACKS = [
  {
    lang: 'js',
    exts: {
      '.ts': 'typescript', '.mts': 'typescript', '.cts': 'typescript', '.tsx': 'tsx',
      '.js': 'javascript', '.jsx': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript',
      '.vue': null, '.svelte': null,
    },
  },
  { lang: 'py', exts: { '.py': 'python' }, sep: '.' },
  { lang: 'go', exts: { '.go': 'go' } },
  { lang: 'java', exts: { '.java': 'java', '.kt': 'kotlin', '.kts': 'kotlin' }, sep: '.' },
  {
    lang: 'c',
    exts: { '.c': 'c', '.h': 'cpp', '.cc': 'cpp', '.cpp': 'cpp', '.cxx': 'cpp', '.hpp': 'cpp', '.hh': 'cpp' },
  },
  { lang: 'rust', exts: { '.rs': 'rust' }, sep: '::' },
  { lang: 'cs', exts: { '.cs': 'c_sharp' }, sep: '.', resolve: { sep: '.', exts: ['.cs'], index: true, std: ['System'] } },
];

const BY_EXT = new Map(PACKS.flatMap((p) => Object.entries(p.exts).map(([ext, grammar]) => [ext, { pack: p, grammar }])));

const entryOf = (file) => BY_EXT.get(path.extname(file).toLowerCase());

/**
 * Language of a file by extension, or null when code-map does not read it.
 * @param {string} file
 * @returns {string|null}
 */
export function langOf(file) {
  return entryOf(file)?.pack.lang ?? null;
}

/**
 * Grammar that parses a file, or null when none does.
 * @param {string} file
 * @returns {string|null}
 */
export function grammarOf(file) {
  return entryOf(file)?.grammar ?? null;
}

/**
 * The pack a language id names.
 * @param {string} lang
 * @returns {LangPack|undefined}
 */
export function packOf(lang) {
  return PACKS.find((p) => p.lang === lang);
}
