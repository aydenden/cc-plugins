/**
 * Specifier resolution by rule — one routine for every language whose pack carries a `resolve`
 * rule instead of a hand-written resolver in graph.mjs. Pure.
 *
 * Order: a `path:` specifier is a file path and resolves only to a file. A module name tries the
 * modules files declare (`@module`), then a file whose path ends in the module path, then drops
 * the language's own library, and otherwise names an outside package by its first segment.
 */

import path from 'node:path';

/**
 * @typedef {object} ResolveRule
 * @property {string[]} exts appended to a module path or a path: specifier to find the file
 * @property {string} [sep] separator in module names, read as '/'
 * @property {boolean} [index] consult declared modules first
 * @property {string[]} [std] first segments that are the language's own library
 * @property {boolean} [external] report unresolved names as outside packages (default true)
 * @property {'uncap'|'snake'|'dash'} [fileCase] how a module segment becomes a file name
 * @property {Array<[string, string]>} [rewrite] regex source → replacement, applied in order before resolving
 * @property {'types'} [narrow] a whole-namespace import reaches only files declaring a type the importer
 *   mentions, and a file's own and enclosing namespaces count as imported (C#); applied in graph.mjs
 */

const norm = (p) => path.posix.normalize(p).replace(/^\.\//, '');

// keyed by the file list, not the context: callers pass a fresh context per language over the same list
const byBase = new WeakMap();
function basenameIndex(ctx) {
  if (!byBase.has(ctx.files)) {
    const m = new Map();
    for (const f of ctx.files) {
      const b = path.posix.basename(f);
      if (!m.has(b)) m.set(b, []);
      m.get(b).push(f);
    }
    byBase.set(ctx.files, m);
  }
  return byBase.get(ctx.files);
}

const CASES = {
  uncap: (s) => s.charAt(0).toLowerCase() + s.slice(1),
  snake: (s) => s.replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2').replace(/([a-z\d])([A-Z])/g, '$1_$2').toLowerCase(),
  dash: (s) => s.replace(/-/g, '_'),
};

function byPath(from, p, ctx, exts) {
  const dirs = p.startsWith('/') ? [''] : p.startsWith('.') ? [path.posix.dirname(from)] : [path.posix.dirname(from), ''];
  for (const d of dirs) {
    const base = norm(path.posix.join(d, p.replace(/^\//, '')));
    const hit = [base, ...exts.map((e) => base + e)].find((c) => ctx.set.has(c));
    if (hit) return { files: [hit] };
  }
  return null;
}

function bySuffix(modPath, ctx, exts) {
  const index = basenameIndex(ctx);
  for (const e of exts) {
    const target = modPath + e;
    const hits = (index.get(path.posix.basename(target)) ?? []).filter((f) => f === target || f.endsWith(`/${target}`));
    if (hits.length) return { files: [hits.sort((a, b) => a.length - b.length)[0]] };
  }
  return null;
}

function byIndex(spec, sep, modules) {
  if (!modules) return null;
  if (modules.has(spec)) return { files: modules.get(spec) };
  const cut = spec.lastIndexOf(sep);
  if (cut < 0) return null;
  const parent = spec.slice(0, cut);
  const last = spec.slice(cut + sep.length);
  const files = modules.get(parent);
  if (!files) return null;
  if (last === '*' || last === '_') return { files };
  const named = files.filter((f) => path.posix.basename(f).replace(/\.[^.]+$/, '') === last);
  return { files: named.length ? named : files };
}

/**
 * Resolve one specifier by a pack's rule.
 * @param {ResolveRule} rule
 * @param {string} from importing file
 * @param {string} spec
 * @param {{set: Set<string>, files: string[], modules?: Map<string, string[]>}} ctx
 * @returns {{files: string[]}|{external: string}|null}
 */
export function resolveByRule(rule, from, written, ctx) {
  const spec = (rule.rewrite ?? []).reduce((s, [re, to]) => s.replace(new RegExp(re, 'g'), to), written);
  if (spec.startsWith('path:')) return byPath(from, spec.slice('path:'.length), ctx, rule.exts);
  const sep = rule.sep ?? '/';
  const hit = (rule.index && byIndex(spec, sep, ctx.modules))
    || bySuffix(spec.split(sep).map(CASES[rule.fileCase] ?? ((s) => s)).join('/'), ctx, rule.exts);
  if (hit) return { files: hit.files.filter((f) => f !== from) };
  const first = spec.split(sep)[0];
  if (rule.std?.includes(first) || rule.external === false || !first) return null;
  return { external: first };
}
