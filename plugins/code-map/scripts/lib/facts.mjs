/**
 * Facts per source file — the one shape every extractor produces and the graph consumes.
 *
 * A file is read by tree-sitter when the install has its grammar, otherwise by the regex extractor
 * in regex-imports.mjs. Which one read each language is returned so the graph can tell the reader how far
 * to trust it. Grammars are injected, so this module touches no disk.
 */

import { constantsOf } from './constants-csharp.mjs';
import { withoutModel } from './ef-generated.mjs';
import { shareWalk, valuesOf } from './exprs.mjs';
import { injectionsOf } from './injections.mjs';
import { injects } from './injections-nest.mjs';
import { BUILT_IN_PACKS } from './library-packs.mjs';
import { exportedOrigins, libraryCalls } from './origins.mjs';
import { isMentioned, rulesFor } from './pack-rows.mjs';
import { fileTagOf, grammarOf, langOf, narrowOf, packOf, readsRefs } from './packs.mjs';
import { FAMILIES, partsAt, pointsOf, pointTypes } from './points.mjs';
import { specsOf as regexSpecs } from './regex-imports.mjs';
import { handedOf } from './urls.mjs';
import { idleInjectionPatterns, injectedCode, patternRoot, readSyntax, walkTree } from './syntax.mjs';

// a template inside a script inside a component is as deep as real files go
const MAX_EMBED_DEPTH = 3;
// embedded code worth a second parse; an injected regex, comment or markdown carries no imports
const EMBEDDED_CODE = new Set(['javascript', 'typescript', 'tsx', 'python', 'c_sharp', 'css', 'php', 'ruby', 'lua', 'bash', 'angular']);

/**
 * Where an injections query is worth running, decided once per query (the grammar's shared one):
 * patterns yielding no embedded code are turned off; when every pattern left is rooted at a named
 * node type, only nodes of those types are searched, otherwise the whole tree.
 * @returns {{roots: string[]|null}|null} null when no pattern is left
 */
const plans = new WeakMap();
function injectionPlan(query) {
  if (!plans.has(query)) {
    const idle = new Set(idleInjectionPatterns(query, (g) => EMBEDDED_CODE.has(g)));
    for (const i of idle) query.disablePattern(i);
    const live = query.captureQuantifiers.map((_, i) => i).filter((i) => !idle.has(i));
    const roots = live.map((i) => (query.isPatternRooted(i)
      ? patternRoot(query.source.slice(query.startIndexForPattern(i), query.endIndexForPattern(i)))
      : null));
    plans.set(query, !live.length ? null : { roots: roots.every(Boolean) ? [...new Set(roots)] : null });
  }
  return plans.get(query);
}

function injectionMatches(query, root) {
  const plan = injectionPlan(query);
  if (!plan) return [];
  if (!plan.roots) return query.matches(root);
  const nodes = plan.roots.includes(root.type) ? [root] : [];
  nodes.push(...root.descendantsOfType(plan.roots).filter((n) => n.id !== root.id));
  // a match starting at the node itself only, so nested nodes of the type are not matched twice
  return nodes.flatMap((n) => query.matches(n, { maxStartDepth: 0 }));
}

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
 * @property {Array<{name: string, kind: string, partial?: true, arity?: number, members?: string[]}>} defs names
 *   the file declares; kind is type, function or var. A C# partial type adds its type parameter
 *   count and the members this part declares
 * @property {string[]} [packs] the packs (pack-schema.mjs) without which it could read otherwise, by name; only of facts read for the graph
 * @property {string[]} [refs] names the file's code mentions outside strings and comments, unique;
 *   absent from facts read for the graph where it does not read them
 * @property {string[]} [typeRefs] of the refs, those where a type can stand, unique; only for a
 *   language whose namespace imports are narrowed to types (syntax.mjs SyntaxFacts)
 * @property {Array<{spec: string, as?: string}>} [globals] imports that hold for the whole project, and
 * @property {string[]} [attributes] attributes written without their suffix (syntax.mjs SyntaxFacts)
 * @property {Record<string, string>} binds local name → the import specifier that brings it in
 * @property {Record<string, string>} [renames] of the names in `binds`, those a JS module calls otherwise:
 *   `default`, or `*` for the whole module
 * @property {string[]} [typeImports] of `imports`, those a JS module names nothing but types from, however often it imports them
 * @property {Array<{name: string, from?: string, orig?: string}>} exports names the file makes public;
 *   a re-export carries the specifier it passes on (syntax.mjs SyntaxFacts). Empty when regex read it
 * @property {Array<Omit<import('./link.mjs').Point, 'file'>>} [points] integration points (points.mjs);
 *   absent when the file has none or regex read it
 * @property {ReturnType<typeof libraryCalls>} [calls] the calls of the libraries of the packs, only where they were asked for
 * @property {import('./urls.mjs').Handed[]} [handed] calls that may hand a URL to a function of the repository (urls.mjs)
 * @property {import('./injections.mjs').Injections} [di] what it asks to be handed and registers; only for
 *   a grammar di-packs.mjs has a row for
 * @property {Record<string, import('./link.mjs').Part[]>} [constants] the C# string constants a route or a table may be
 *   named with, by `Class.NAME` (constants-csharp.mjs)
 * @property {Record<string, import('./origins.mjs').Origin>} [origins] where what a JavaScript or TypeScript file exports comes
 *   from, for the names it says something of
 * @property {Record<string, import('./exprs.mjs').Expr>} [values] what the names a JavaScript or TypeScript
 *   file declares stand for, where a key or a token may come from it (exprs.mjs)
 */

/**
 * Which extractor read each language: one name when every file agreed, 'mixed' otherwise.
 * @param {Fact[]} facts
 * @returns {Record<string, Extractor|'mixed'>} keyed in the order languages first appear
 */
export function extractorsOf(facts) {
  const extractors = {};
  for (const { lang, extractor } of facts) {
    extractors[lang] = extractors[lang] && extractors[lang] !== extractor ? 'mixed' : extractor;
  }
  return extractors;
}

/**
 * Whether a file may hold JavaScript, which is all that packs say something of.
 * @param {string} path
 */
export function readsPacks(path) {
  const family = FAMILIES[grammarOf(path)];
  return family === undefined || family === 'js';
}

/** Count the lines of what was read of embedded code from the top of the file around it. */
function moveDown({ points, handed, calls, di }, lines) {
  for (const at of [points, handed, calls, ...di.flatMap((d) => Object.values(d).filter(Array.isArray))].flat()) {
    if (at?.line) at.line += lines;
    if (at?.ctor) at.ctor += lines;
  }
}

/**
 * Extract facts from source files.
 * @param {Array<{path: string, text: string, packs?: string[]}>} sources files code-map does not read are skipped; packs: the names of
 *   the packs that hold for a file, all when not given
 * @param {{grammars?: import('./grammars.mjs').Grammars|null, forGraph?: boolean, packs?: import('./pack-scope.mjs').Pack[], calls?: boolean}} [opts]
 *   forGraph: leave out `refs` where the graph does not read them (packs.mjs readsRefs) — the
 *   largest field of the cached facts — and the model EF Core repeats in the files it generates
 *   (ef-generated.mjs); calls: list the calls of the libraries of the packs too
 * @returns {Promise<{facts: Fact[], extractors: Record<string, Extractor|'mixed'>}>}
 */
export async function extractFacts(sources, { grammars = null, forGraph = false, packs = BUILT_IN_PACKS, calls = false } = {}) {
  const facts = [];
  const readable = (grammar) => Boolean(grammars && grammar && grammars.has(grammar));

  // embedded code is read with the host file's pack, since the host's resolver follows its imports
  async function readTree(grammar, text, pack, depth, path, rules) {
    const tree = await grammars.parse(grammar, text);
    // both readers from one walk of the tree
    const walk = walkTree(tree.rootNode, pack, pointTypes(grammar, rules), { forGraph, text });
    if (FAMILIES[grammar] === 'js') shareWalk(tree.rootNode, walk);
    const read = readSyntax(tree.rootNode, pack, walk);
    const imports = FAMILIES[grammar] === 'js' ? { binds: new Map(read.binds), renames: new Map(read.renames) } : undefined;
    read.points = pointsOf(tree.rootNode, grammar, path, walk, imports, rules);
    read.handed = imports ? handedOf(text, walk, imports.binds, imports.renames, new Set(read.points.flatMap((p) => p.wraps?.fn ?? []))) : [];
    read.constants = FAMILIES[grammar] === 'cs' ? constantsOf(tree.rootNode, text, (n) => partsAt(n, grammar)) : [];
    const di = injectionsOf(grammar, { ...walk, root: tree.rootNode, text });
    read.di = di ? [di] : [];
    read.values = FAMILIES[grammar] === 'js' ? Object.entries(valuesOf(tree.rootNode, { every: injects(text) })) : [];
    read.origins = FAMILIES[grammar] === 'js' ? Object.entries(exportedOrigins(tree.rootNode, rules)) : [];
    read.calls = calls && FAMILIES[grammar] === 'js' ? libraryCalls(walk, rules) : [];
    let embeds = [];
    if (depth < MAX_EMBED_DEPTH) {
      const injections = await grammars.injections?.(grammar);
      // one block found by several rules is parsed once, in source order, by the rule listed last
      const byText = new Map();
      const injected = injections ? injectedCode(injectionMatches(injections, tree.rootNode)) : [];
      for (const e of [...read.embeds, ...injected]) {
        if (EMBEDDED_CODE.has(e.grammar)) byText.set(e.text, e);
      }
      embeds = [...byText.values()].sort((a, b) => a.at - b.at);
    }
    tree.delete();
    for (const e of embeds) {
      if (e.grammar === grammar || !EMBEDDED_CODE.has(e.grammar) || !readable(e.grammar)) continue;
      const inner = await readTree(e.grammar, e.text, pack, depth + 1, path, rules);
      moveDown(inner, text.slice(0, e.at).split('\n').length - 1);
      for (const key of Object.keys(read)) if (key !== 'embeds') read[key].push(...inner[key]);
    }
    return read;
  }

  for (const { path, text, packs: held } of sources) {
    const lang = langOf(path);
    if (!lang) continue;
    const grammar = grammarOf(path);
    const viaTree = readable(grammar);
    const read = viaTree
      ? await readTree(grammar, forGraph ? withoutModel(path, text) : text, { ...packOf(lang), narrow: narrowOf(path) !== null }, 0, path, rulesFor(packs, held))
      : { imports: regexSpecs(lang, text), modules: [], uses: [], tags: [], defs: [], refs: [], binds: [], exports: [] };
    const mentioned = forGraph && viaTree && readsPacks(path) ? packs.filter((p) => (!held || held.includes(p.name)) && isMentioned(p, text)).map((p) => p.name) : [];
    const extractor = viaTree ? 'tree-sitter' : 'regex';
    const unique = (xs) => [...new Set(xs.filter(Boolean))];
    const times = (xs, x) => xs.filter((y) => y === x).length;
    const typeImports = unique(read.typeImports ?? []).filter((s) => times(read.imports, s) === times(read.typeImports, s));
    const fileTag = fileTagOf(path);
    const defs = [...new Map(read.defs.map((d) => [`${d.kind}:${d.name}`, d])).values()];
    facts.push({
      path, lang, extractor,
      // a URL names no file of the repo: `@import url(https://…)`, `//cdn/…`
      imports: unique(read.imports).filter((s) => !/^(path:)?([a-z][\w+.-]*:)?\/\//i.test(s)), modules: unique(read.modules), uses: unique(read.uses),
      tags: unique(fileTag ? [fileTag, ...read.tags] : read.tags),
      defs,
      ...((!forGraph || readsRefs({ path, extractor, defs })) && { refs: unique(read.refs) }),
      ...(read.typeRefs && { typeRefs: unique(read.typeRefs) }),
      ...(read.globals?.length && { globals: read.globals }),
      ...(read.attributes?.length && { attributes: unique(read.attributes) }),
      binds: Object.fromEntries(read.binds),
      ...(read.renames?.length && { renames: Object.fromEntries(read.renames) }),
      ...(typeImports.length && { typeImports }),
      exports: read.exports,
      ...(mentioned.length && { packs: mentioned }),
      ...(read.points?.length && { points: read.points }),
      ...(read.handed?.length && { handed: read.handed }),
      ...(read.calls?.length && { calls: read.calls }),
      ...(read.di?.length && { di: read.di[0] }),
      ...(read.constants?.length && { constants: Object.fromEntries(read.constants) }),
      ...(read.origins?.length && { origins: Object.fromEntries(read.origins) }),
      ...(read.values?.length && { values: Object.fromEntries(read.values) }),
    });
  }
  return { facts, extractors: extractorsOf(facts) };
}
