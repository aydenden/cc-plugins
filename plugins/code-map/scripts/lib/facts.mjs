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
 * @returns {{imports: string[], modules: string[]}}
 */
export function readMatches(matches, sep = '.') {
  const modules = matches.flatMap((m) => m.captures.filter((c) => c.name === 'module').map((c) => c.node.text));
  return { imports: specsOf(matches, sep), modules: [...new Set(modules)] };
}

function specsOf(matches, sep) {
  const excluded = new Set(matches.flatMap((m) => m.captures.filter((c) => c.name === 'exclude').map((c) => c.node.id)));
  const found = [];
  const add = (spec, node) => found.push({ spec, at: node.startIndex });
  for (const { captures } of matches) {
    const base = captures.find((c) => c.name === 'import');
    if (base && excluded.has(base.node.id)) continue;
    const members = captures.filter((c) => c.name === 'import.member');
    if (base && members.length) {
      const b = base.node.text;
      for (const m of members) add(`${b}${b.endsWith(sep) || b.endsWith('.') ? '' : sep}${m.node.text}`, m.node);
    } else if (base) {
      add(base.node.text, base.node);
    }
    for (const c of captures) {
      if (c.name.startsWith('import.') && c.name !== 'import.member') add(`${c.name.slice('import.'.length)}:${c.node.text}`, c.node);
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
      read = readMatches(compiled.get(grammar).matches(tree.rootNode), packOf(lang)?.sep);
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
