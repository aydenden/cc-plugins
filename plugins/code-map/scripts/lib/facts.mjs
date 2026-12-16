/**
 * Facts per source file — the one shape every extractor produces and the graph consumes.
 *
 * A file is read by tree-sitter when the install has its grammar and a query exists for it;
 * otherwise by the regex extractor in graph.mjs. Which one read each language is returned so the
 * graph can tell the reader how far to trust it. Grammars and queries are injected, so this module
 * touches no disk.
 */

import { specsOf as regexSpecs } from './graph.mjs';
import { fileTagOf, grammarOf, langOf, packOf } from './packs.mjs';

// a template inside a script inside a component is as deep as real files go
const MAX_EMBED_DEPTH = 3;

/**
 * @typedef {'tree-sitter'|'regex'} Extractor
 * @typedef {object} Fact
 * @property {string} path repo-relative
 * @property {string} lang
 * @property {Extractor} extractor
 * @property {string[]} imports specifiers, unique, in source order
 * @property {string[]} modules module, namespace or package names the file declares
 * @property {string[]} uses tag names of the components its templates render, unique, in source order
 * @property {string[]} tags tag names by which templates render the components this file defines
 */

/**
 * Turn query matches into specifiers, declared modules and component tags by the capture rules in packs.mjs.
 * @param {import('web-tree-sitter').QueryMatch[]} matches
 * @param {string} sep
 * @param {{keepQuotes?: boolean}} [opts] keepQuotes for packs whose resolver reads the delimiters
 * @returns {{imports: string[], modules: string[], uses: string[], tags: string[]}}
 */
export function readMatches(matches, sep = '.', { keepQuotes = false } = {}) {
  // some grammars have no content node inside a string, so the capture carries its quotes
  const text = keepQuotes ? (c) => c.node.text : (c) => c.node.text.replace(/^(["'`])(.*)\1$/s, '$2');
  const named = (name) => matches.flatMap((m) => m.captures.filter((c) => c.name === name))
    .sort((a, b) => a.node.startIndex - b.node.startIndex).map(text);
  const tags = named('tag').flatMap((list) => list.split(',').map((s) => s.trim()).filter((s) => /^[a-zA-Z][\w-]*$/.test(s)));
  return {
    imports: specsOf(matches, sep, text),
    modules: [...new Set(named('module'))],
    uses: [...new Set(named('use'))],
    tags: [...new Set(tags)],
  };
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
 * Embedded code to re-parse, by the `@embed.<grammar>` rule in packs.mjs.
 * @param {import('web-tree-sitter').QueryMatch[]} matches
 * @returns {Array<{grammar: string, text: string}>} in source order
 */
export function embedsOf(matches) {
  const byNode = new Map();
  for (const m of matches) {
    for (const c of m.captures) {
      if (!c.name.startsWith('embed.')) continue;
      const prev = byNode.get(c.node.id);
      if (!prev || prev.pattern <= m.patternIndex) byNode.set(c.node.id, { node: c.node, pattern: m.patternIndex, grammar: c.name.slice('embed.'.length) });
    }
  }
  // outermost first at each start, so a node ending before the last kept end lies inside it
  const sorted = [...byNode.values()].sort((a, b) => a.node.startIndex - b.node.startIndex || b.node.endIndex - a.node.endIndex);
  const outer = [];
  let end = -1;
  for (const e of sorted) {
    if (e.node.endIndex <= end) continue;
    outer.push({ grammar: e.grammar, text: e.node.text });
    end = e.node.endIndex;
  }
  return outer;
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
  const readable = (grammar) => Boolean(grammars && grammar && queries[grammar] && grammars.has(grammar));

  // embedded code is read with the host file's pack, since the host's resolver follows its imports
  async function readTree(grammar, text, pack, depth) {
    if (!compiled.has(grammar)) compiled.set(grammar, await grammars.query(grammar, queries[grammar]));
    const tree = await grammars.parse(grammar, text);
    const matches = compiled.get(grammar).matches(tree.rootNode);
    const read = readMatches(matches, pack?.sep, { keepQuotes: pack?.keepQuotes });
    const embeds = depth < MAX_EMBED_DEPTH ? embedsOf(matches) : [];
    tree.delete();
    for (const e of embeds) {
      if (!readable(e.grammar)) continue;
      const inner = await readTree(e.grammar, e.text, pack, depth + 1);
      for (const key of Object.keys(read)) read[key].push(...inner[key]);
    }
    return read;
  }

  for (const { path, text } of sources) {
    const lang = langOf(path);
    if (!lang) continue;
    const grammar = grammarOf(path);
    const viaTree = readable(grammar);
    let read;
    if (viaTree) {
      read = await readTree(grammar, text, packOf(lang), 0);
    } else {
      read = { imports: regexSpecs(lang, text), modules: [], uses: [], tags: [] };
    }
    const extractor = viaTree ? 'tree-sitter' : 'regex';
    extractors[lang] = extractors[lang] && extractors[lang] !== extractor ? 'mixed' : extractor;
    const unique = (xs) => [...new Set(xs)];
    const fileTag = fileTagOf(path);
    facts.push({
      path, lang, extractor,
      imports: unique(read.imports), modules: unique(read.modules), uses: unique(read.uses),
      tags: unique(fileTag ? [fileTag, ...read.tags] : read.tags),
    });
  }
  return { facts, extractors };
}
