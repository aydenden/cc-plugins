/**
 * Language packs — one row per language: the extensions it owns, the tree-sitter-wasm grammar that
 * parses each extension, and how its resolver reads a specifier (`sep`, `keepQuotes`, `resolve`).
 * Reading a grammar's tree needs no row of its own: syntax.mjs reads every grammar by tree-sitter's
 * node naming conventions. This table is the only place an extension is assigned. Pure.
 */

import path from 'node:path';

/**
 * @typedef {object} LangPack
 * @property {string} lang language id; the resolver and the regex fallback are keyed by it
 * @property {Record<string, string|null>} exts extension → grammar; null when no grammar reads it yet
 * @property {string} [sep] joins `@import` segments and `@import.member`
 * @property {boolean} [keepQuotes] keep a specifier's quotes, for resolvers that read the delimiters
 * @property {Record<string, 'module'|'path'|'literal'>} [importCalls] functions whose call is an import,
 *   by what the argument names: a module, a file, or whatever a JS literal says (anything else is no
 *   import); without it no call is one
 * @property {string[]} [packages] the language declares packages, whose types a file names without an
 *   import; the extensions listed are narrowed to the types they name (graph.mjs packageTargets)
 * @property {import('./resolve.mjs').ResolveRule} [resolve] for languages without a resolver in graph.mjs
 */

/** @type {LangPack[]} */
export const PACKS = [
  {
    lang: 'js',
    importCalls: { import: 'literal', require: 'literal' },
    exts: {
      '.ts': 'typescript', '.mts': 'typescript', '.cts': 'typescript', '.tsx': 'tsx',
      '.js': 'javascript', '.jsx': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript',
      '.vue': 'vue', '.svelte': 'svelte', '.astro': 'astro',
    },
  },
  { lang: 'py', exts: { '.py': 'python' }, sep: '.' },
  { lang: 'go', exts: { '.go': 'go' } },
  // a Kotlin wildcard also brings in top-level functions, which are no types: only .java is narrowed
  { lang: 'java', exts: { '.java': 'java', '.kt': 'kotlin', '.kts': 'kotlin' }, sep: '.', packages: ['.java'] },
  {
    lang: 'c',
    keepQuotes: true,
    exts: {
      '.c': 'c', '.h': 'cpp', '.cc': 'cpp', '.cpp': 'cpp', '.cxx': 'cpp', '.hpp': 'cpp', '.hh': 'cpp',
      '.m': 'objc', '.mm': 'objc', '.cu': 'cuda', '.cuh': 'cuda',
    },
  },
  { lang: 'rust', exts: { '.rs': 'rust' }, sep: '::' },
  { lang: 'dart', exts: { '.dart': 'dart' } },
  { lang: 'swift', exts: { '.swift': 'swift' } },
  {
    lang: 'cs',
    exts: { '.cs': 'c_sharp', '.razor': 'razor', '.cshtml': 'razor' },
    sep: '.',
    resolve: { sep: '.', exts: ['.cs'], index: true, std: ['System'], narrow: 'types' },
  },
  { lang: 'scala', exts: { '.scala': 'scala', '.sc': 'scala' }, sep: '.', resolve: { sep: '.', exts: ['.scala'], index: true, std: ['scala', 'java', 'javax'] } },
  { lang: 'groovy', importCalls: { load: 'path' }, exts: { '.groovy': 'groovy', '.gradle': 'groovy' }, sep: '.', resolve: { sep: '.', exts: ['.groovy', '.java'], index: true, std: ['java', 'javax', 'groovy'] } },
  { lang: 'php', exts: { '.php': 'php' }, sep: '\\', resolve: { sep: '\\', exts: ['.php'], index: true } },
  { lang: 'ruby', importCalls: { require: 'module', require_relative: 'path', load: 'path' }, exts: { '.rb': 'ruby', '.rake': 'ruby' }, resolve: { exts: ['.rb'] } },
  { lang: 'lua', importCalls: { require: 'module', dofile: 'path' }, exts: { '.lua': 'lua' }, resolve: { sep: '.', exts: ['.lua', '/init.lua'] } },
  {
    lang: 'perl',
    exts: { '.pl': 'perl', '.pm': 'perl', '.t': 'perl' },
    sep: '::',
    resolve: { sep: '::', exts: ['.pm', '.pl'], index: true, std: ['strict', 'warnings', 'utf8', 'lib', 'vars', 'constant', 'parent', 'base', 'feature', 'Carp', 'Exporter', 'POSIX', 'Data', 'File', 'Scalar', 'List', 'Getopt', 'Time', 'IO'] },
  },
  { lang: 'r', importCalls: { library: 'module', require: 'module', source: 'path' }, exts: { '.r': 'r' }, resolve: { exts: ['.R', '.r'] } },
  {
    lang: 'julia',
    exts: { '.jl': 'julia' },
    sep: '.',
    resolve: { sep: '.', exts: ['.jl'], index: true, std: ['Base', 'Core', 'LinearAlgebra', 'Statistics', 'Random', 'Dates', 'Printf', 'Test', 'Distributed', 'Sockets', 'Pkg', 'InteractiveUtils', 'Serialization', 'SparseArrays', 'Unicode', 'Markdown', 'Logging', 'Libdl', 'UUIDs', 'SHA', 'TOML', 'Downloads', 'Mmap', 'REPL', 'Profile'] },
  },
  {
    lang: 'haskell',
    exts: { '.hs': 'haskell' },
    sep: '.',
    resolve: { sep: '.', exts: ['.hs', '.lhs'], index: true, std: ['Prelude', 'Data', 'Control', 'System', 'Text', 'GHC', 'Foreign', 'Numeric', 'Debug', 'Unsafe'] },
  },
  { lang: 'ocaml', exts: { '.ml': 'ocaml', '.mli': 'ocaml_interface' }, resolve: { exts: ['.ml'], fileCase: 'uncap', external: false } },
  {
    lang: 'elixir',
    importCalls: { alias: 'module', import: 'module', require: 'module', use: 'module' },
    exts: { '.ex': 'elixir', '.exs': 'elixir' },
    sep: '.',
    resolve: {
      sep: '.', exts: ['.ex', '.exs'], index: true, fileCase: 'snake',
      std: ['Enum', 'Logger', 'Kernel', 'String', 'Map', 'List', 'Keyword', 'Process', 'GenServer', 'Supervisor', 'Application', 'Agent', 'Task', 'IO', 'File', 'Path', 'System', 'Code', 'Module', 'Macro', 'Regex', 'DateTime', 'Date', 'Time', 'NaiveDateTime', 'Integer', 'Float', 'Tuple', 'Access', 'Stream', 'Range', 'Base', 'URI', 'Registry', 'Exception', 'Protocol', 'Inspect', 'Atom', 'Function', 'Node', 'Port', 'ExUnit', 'Mix', 'EEx', 'Record', 'Bitwise', 'Calendar', 'MapSet', 'Version', 'StringIO', 'OptionParser', 'Config', 'DynamicSupervisor', 'PartitionSupervisor'],
    },
  },
  { lang: 'erlang', exts: { '.erl': 'erlang', '.hrl': 'erlang' }, resolve: { exts: ['.erl'], index: true, external: false } },
  {
    lang: 'elm',
    exts: { '.elm': 'elm' },
    sep: '.',
    resolve: { sep: '.', exts: ['.elm'], index: true, std: ['Basics', 'List', 'Maybe', 'Result', 'String', 'Char', 'Tuple', 'Debug', 'Platform', 'Cmd', 'Sub', 'Array', 'Dict', 'Set', 'Html', 'Json', 'Browser', 'Http', 'Task', 'Process', 'Time', 'Url', 'File', 'Bytes', 'Random', 'Svg', 'Parser', 'Regex'] },
  },
  { lang: 'gleam', exts: { '.gleam': 'gleam' }, sep: '/', resolve: { sep: '/', exts: ['.gleam'], std: ['gleam'] } },
  {
    lang: 'clojure',
    exts: { '.clj': 'clojure', '.cljs': 'clojure', '.cljc': 'clojure' },
    sep: '.',
    resolve: { sep: '.', exts: ['.clj', '.cljs', '.cljc'], index: true, fileCase: 'dash', std: ['clojure', 'cljs'] },
  },
  { lang: 'zig', exts: { '.zig': 'zig' }, resolve: { exts: [], std: ['std', 'builtin', 'root'] } },
  {
    lang: 'nim',
    exts: { '.nim': 'nim' },
    sep: '/',
    resolve: { sep: '/', exts: ['.nim'], std: ['std', 'system', 'strutils', 'sequtils', 'tables', 'os', 'strformat', 'times', 'json', 'math', 'options', 'sets', 'hashes', 'algorithm', 'unittest', 'asyncdispatch', 'streams', 're', 'parseutils', 'macros', 'typetraits'] },
  },
  { lang: 'd', exts: { '.d': 'd', '.di': 'd' }, sep: '.', resolve: { sep: '.', exts: ['.d', '.di', '/package.d'], index: true, std: ['std', 'core', 'etc'] } },
  { lang: 'bash', importCalls: { source: 'path', '.': 'path' }, exts: { '.sh': 'bash', '.bash': 'bash' }, resolve: { exts: ['.sh', '.bash'], external: false } },
  {
    lang: 'powershell',
    importCalls: { '.': 'path' },
    exts: { '.ps1': 'powershell', '.psm1': 'powershell' },
    resolve: { exts: ['.ps1', '.psm1'], std: ['Microsoft'], rewrite: [['^path:\\$PSScriptRoot', 'path:.'], ['\\\\', '/']] },
  },
  { lang: 'css', exts: { '.css': 'css' }, resolve: { exts: [], external: false } },
  // Angular's template grammar is a superset of HTML, so every page is read the same way
  { lang: 'html', exts: { '.html': 'angular', '.htm': 'angular' } },
  { lang: 'solidity', exts: { '.sol': 'solidity' }, resolve: { exts: [] } },
  { lang: 'proto', exts: { '.proto': 'proto' }, resolve: { exts: [], std: ['google'] } },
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
 * Whether a file's imports are narrowed to the types it names, when a grammar reads it: `types` by
 * the C# lookup, `package` by the Java one; null for every other file.
 * @param {string} file
 * @returns {'types'|'package'|null}
 */
export function narrowOf(file) {
  const pack = entryOf(file)?.pack;
  if (pack?.resolve?.narrow === 'types') return 'types';
  return pack?.packages?.includes(path.extname(file).toLowerCase()) ? 'package' : null;
}

/** As narrowOf, for a fact: refs exist only where a grammar read the file, and without them a namespace keeps all its files. */
export const narrowed = ({ path: file, extractor }) => (extractor === 'tree-sitter' ? narrowOf(file) : null);

/**
 * Whether the graph reads a fact's `refs`: only to narrow a namespace import to the types the
 * file names, and to join the parts of a partial type. Elsewhere they can be left out of a fact.
 * @param {{path: string, extractor: string, defs?: Array<{partial?: true}>}} fact
 */
export function readsRefs({ path: file, extractor, defs = [] }) {
  return narrowed({ path: file, extractor }) !== null || defs.some((d) => d.partial);
}

// a file of one of these is one component, and templates name it by the file's base name
const COMPONENT_FILE_EXTS = new Set(['.vue', '.svelte', '.astro', '.razor']);

/**
 * The component tag a file defines by its name alone, or null.
 * @param {string} file
 * @returns {string|null}
 */
export function fileTagOf(file) {
  const ext = path.extname(file);
  return COMPONENT_FILE_EXTS.has(ext.toLowerCase()) ? path.basename(file, ext) : null;
}

/**
 * The pack a language id names.
 * @param {string} lang
 * @returns {LangPack|undefined}
 */
export function packOf(lang) {
  return PACKS.find((p) => p.lang === lang);
}
