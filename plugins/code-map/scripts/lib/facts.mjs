/**
 * Facts per source file — the one shape every extractor produces and the graph consumes.
 *
 * A file is read by tree-sitter when the install has its grammar and a query exists for it;
 * otherwise by the regex extractor in graph.mjs. Which one read each language is returned so the
 * graph can tell the reader how far to trust it. Grammars and queries are injected, so this module
 * touches no disk.
 */

import { specsOf as regexSpecs } from './graph.mjs';
import { grammarOf, langOf, packOf } from './packs.mjs';

/**
 * @typedef {'tree-sitter'|'regex'} Extractor
 * @typedef {object} Fact
 * @property {string} path repo-relative
 * @property {string} lang
 * @property {Extractor} extractor
 * @property {string[]} imports specifiers, unique, in source order
 * @property {string[]} modules module, namespace or package names the file declares
 */

/**
 * Turn query matches into specifiers and declared modules by the capture rules in packs.mjs.
 * @param {import('web-tree-sitter').QueryMatch[]} matches
 * @param {string} sep
 * @param {{keepQuotes?: boolean}} [opts] keepQuotes for packs whose resolver reads the delimiters
 * @returns {{imports: string[], modules: string[]}}
 */
export function readMatches(matches, sep = '.', { keepQuotes = false } = {}) {
  // some grammars have no content node inside a string, so the capture carries its quotes
  const text = keepQuotes ? (c) => c.node.text : (c) => c.node.text.replace(/^(["'`])(.*)\1$/s, '$2');
  const modules = matches.flatMap((m) => m.captures.filter((c) => c.name === 'module').map(text));
  return { imports: specsOf(matches, sep, text), modules: [...new Set(modules)] };
}

function specsOf(matches, sep, text) {
  const excluded = new Set(matches.flatMap((m) => m.captures.filter((c) => c.name === 'exclude').map((c) => c.node.id)));
  const found = [];
  const add = (spec, node) => found.push({ spec, at: node.startIndex });
  for (const { captures } of matches) {
    const segments = captures.filter((c) => c.name === 'import');
    const members = captures.filter((c) => c.name === 'import.member');
    if (!members.length && segments.some((c) => excluded.has(c.node.id))) continue;
    if (segments.length) {
      const b = segments.map(text).join(sep);
      if (members.length) {
        for (const m of members) add(`${b}${b.endsWith(sep) || b.endsWith('.') ? '' : sep}${text(m)}`, m.node);
      } else {
        add(b, segments[0].node);
      }
    }
    for (const c of captures) {
      if (c.name.startsWith('import.') && c.name !== 'import.member') add(`${c.name.slice('import.'.length)}:${text(c)}`, c.node);
    }
  }
  return found.sort((a, b) => a.at - b.at).map((f) => f.spec);
}

/**
 * Extract facts from source files.
 * @param {Array<{path: string, text: string}>} sources files code-map does not read are skipped
 * @param {{grammars?: import('./grammars.mjs').Grammars|null, queries?: Record<string, string>}} [opts]
 * @returns {Promise<{facts: Fact[], extractors: Record<string, Extractor|'mixed'>}>}
 */
export async function extractFacts(sources, { grammars = null, queries = {} } = {}) {
  const facts = [];
  const extractors = {};
  const compiled = new Map();
  for (const { path, text } of sources) {
    const lang = langOf(path);
    if (!lang) continue;
    const grammar = grammarOf(path);
    const viaTree = Boolean(grammars && grammar && queries[grammar] && grammars.has(grammar));
    let read;
    if (viaTree) {
      if (!compiled.has(grammar)) compiled.set(grammar, await grammars.query(grammar, queries[grammar]));
      const tree = await grammars.parse(grammar, text);
      const pack = packOf(lang);
      read = readMatches(compiled.get(grammar).matches(tree.rootNode), pack?.sep, { keepQuotes: pack?.keepQuotes });
      tree.delete();
    } else {
      read = { imports: regexSpecs(lang, text), modules: [] };
    }
    const extractor = viaTree ? 'tree-sitter' : 'regex';
    extractors[lang] = extractors[lang] && extractors[lang] !== extractor ? 'mixed' : extractor;
    facts.push({ path, lang, extractor, imports: [...new Set(read.imports)], modules: read.modules });
  }
  return { facts, extractors };
}
