/**
 * tree-sitter grammars — the adapter between code-map and its two parser packages.
 *
 * The packages arrive through Claude Code's automatic install and may be absent, so nothing here
 * is imported statically: openGrammars() returns null and callers fall back to regex extraction.
 * From tree-sitter-wasm only the .wasm and .scm files are read by path; its index.js is never run,
 * so the only code that package contributes executes inside the web-tree-sitter wasm sandbox.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PLUGIN_NODE_MODULES = fileURLToPath(new URL('../../node_modules', import.meta.url));

/**
 * @typedef {object} Grammars
 * @property {(name: string) => boolean} has whether the package ships this grammar
 * @property {(name: string, text: string) => Promise<import('web-tree-sitter').Tree>} parse
 * @property {(name: string, source: string) => Promise<import('web-tree-sitter').Query>} query compile a query for the grammar
 * @property {(name: string) => Promise<import('web-tree-sitter').Query|null>} injections the grammar's
 *   own injections.scm, shipped beside it, compiled; null when it has none or it does not compile
 * @property {() => string[]} loaded grammar names loaded so far, in load order
 */

/**
 * Open the grammars of an install, loading each one on first use.
 * @param {string} [nodeModules] defaults to the plugin's own node_modules
 * @returns {Promise<Grammars|null>} null when either package is missing
 */
export async function openGrammars(nodeModules = PLUGIN_NODE_MODULES) {
  const entry = path.join(nodeModules, 'web-tree-sitter', 'web-tree-sitter.js');
  const out = path.join(nodeModules, 'tree-sitter-wasm', 'out');
  if (!fs.existsSync(entry) || !fs.existsSync(out)) return null;

  const { Parser, Language, Query } = await import(pathToFileURL(entry).href);
  await Parser.init();

  const wasmOf = (name) => path.join(out, name, `tree-sitter-${name}.wasm`);
  const languages = new Map();
  const language = (name) => {
    if (!languages.has(name)) {
      if (!/^[\w-]+$/.test(name) || !fs.existsSync(wasmOf(name))) {
        return Promise.reject(new Error(`tree-sitter-wasm has no grammar "${name}"`));
      }
      languages.set(name, Language.load(fs.readFileSync(wasmOf(name))));
    }
    return languages.get(name);
  };
  const parsers = new Map();
  const injections = new Map();
  const shipped = new Map();

  return {
    has(name) {
      if (!shipped.has(name)) shipped.set(name, /^[\w-]+$/.test(name) && fs.existsSync(wasmOf(name)));
      return shipped.get(name);
    },
    async parse(name, text) {
      const lang = await language(name);
      if (!parsers.has(name)) parsers.set(name, new Parser().setLanguage(lang));
      return parsers.get(name).parse(text);
    },
    async query(name, source) {
      return new Query(await language(name), source);
    },
    async injections(name) {
      if (!injections.has(name)) {
        const file = path.join(out, name, 'injections.scm');
        injections.set(name, fs.existsSync(file)
          ? language(name).then((lang) => new Query(lang, fs.readFileSync(file, 'utf8'))).catch(() => null)
          : Promise.resolve(null));
      }
      return injections.get(name);
    },
    loaded: () => [...languages.keys()],
  };
}
