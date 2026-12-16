/**
 * Facts per source file — the one shape every extractor produces and the graph consumes.
 *
 * A language is read by tree-sitter when the install has its grammar and a language pack exists;
 * otherwise by the regex extractor in graph.mjs. Which one read each language is returned so the
 * graph can tell the reader how far to trust it. Grammars are injected, so this module touches no
 * disk.
 */

import { langOf, specsOf } from './graph.mjs';

/**
 * @typedef {object} Fact
 * @property {string} path repo-relative
 * @property {string} lang
 * @property {'tree-sitter'|'regex'} extractor
 * @property {string[]} imports specifiers as written, unique, in source order
 */

/**
 * @typedef {object} Pack
 * @property {string} grammar tree-sitter-wasm grammar name
 * @property {string} query captures `@import` on each specifier's text
 */

/**
 * Extract facts from source files.
 * @param {Array<{path: string, text: string}>} sources files code-map does not read are skipped
 * @param {{grammars?: import('./grammars.mjs').Grammars|null, packs?: Record<string, Pack>}} [opts]
 * @returns {Promise<{facts: Fact[], extractors: Record<string, 'tree-sitter'|'regex'>}>}
 */
export async function extractFacts(sources, { grammars = null, packs = {} } = {}) {
  const facts = [];
  const extractors = {};
  const queries = new Map();
  for (const { path, text } of sources) {
    const lang = langOf(path);
    if (!lang) continue;
    const pack = packs[lang];
    extractors[lang] ??= grammars && pack && grammars.has(pack.grammar) ? 'tree-sitter' : 'regex';
    let imports;
    if (extractors[lang] === 'tree-sitter') {
      if (!queries.has(lang)) queries.set(lang, await grammars.query(pack.grammar, pack.query));
      const tree = await grammars.parse(pack.grammar, text);
      imports = queries.get(lang).captures(tree.rootNode).filter((c) => c.name === 'import').map((c) => c.node.text);
      tree.delete();
    } else {
      imports = specsOf(lang, text);
    }
    facts.push({ path, lang, extractor: extractors[lang], imports: [...new Set(imports)] });
  }
  return { facts, extractors };
}
