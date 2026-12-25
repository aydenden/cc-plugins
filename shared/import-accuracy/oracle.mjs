/**
 * Ground truth: the module specifiers TypeScript's parser finds and the files its resolver names.
 *
 * The corpus is never installed or built. Workspace packages are offered to the resolver as if
 * linked into the root node_modules; one whose entry points at a missing build output cannot be
 * judged and is marked unscored.
 */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const CONFIG = /^tsconfig(\..+)?\.json$/;

/** Value-level module specifiers of one file: `import type` and `export type` name none. */
function specifiers(file, text) {
  const out = new Map();
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const add = (node) => { if (node && ts.isStringLiteralLike(node) && !out.has(node.text)) out.set(node.text, node); };
  const visit = (n) => {
    if (ts.isImportDeclaration(n)) { if (!n.importClause?.isTypeOnly) add(n.moduleSpecifier); }
    else if (ts.isExportDeclaration(n)) { if (!n.isTypeOnly) add(n.moduleSpecifier); }
    else if (ts.isImportEqualsDeclaration(n)) { if (!n.isTypeOnly && ts.isExternalModuleReference(n.moduleReference)) add(n.moduleReference.expression); }
    else if (ts.isCallExpression(n) && (n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === 'require'))) add(n.arguments[0]);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { sf, specs: [...out.keys()] };
}

/**
 * @param {string} root absolute repo root
 * @param {string[]} files repo-relative tracked files
 * @param {string[]} sources the JS/TS files to answer for
 * @returns {Record<string, import('./score.mjs').Truth>}
 */
export function truthOf(root, files, sources) {
  const packages = new Map();
  for (const f of files) {
    if (path.posix.basename(f) !== 'package.json') continue;
    try {
      const { name } = JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
      if (name) packages.set(name, path.posix.dirname(f));
    } catch { /* a fixture's broken manifest names no package */ }
  }
  const linked = `${root}/node_modules/`;
  const real = (p) => {
    if (!p.startsWith(linked)) return p;
    const parts = p.slice(linked.length).split('/');
    const n = parts[0].startsWith('@') ? 2 : 1;
    const dir = packages.get(parts.slice(0, n).join('/'));
    return dir === undefined ? p : path.posix.join(root, dir, ...parts.slice(n));
  };
  const scopes = new Set([...packages.keys()].map((n) => `${linked}${n.split('/')[0]}`));
  const host = {
    ...ts.sys,
    fileExists: (p) => ts.sys.fileExists(real(p)),
    readFile: (p) => ts.sys.readFile(real(p)),
    directoryExists: (p) => p === linked.slice(0, -1) || scopes.has(p) || ts.sys.directoryExists(real(p)),
    realpath: (p) => real(p),
    getCurrentDirectory: () => root,
  };

  const configsIn = new Map();
  for (const f of files) {
    if (!CONFIG.test(path.posix.basename(f))) continue;
    const abs = path.join(root, f);
    const { config } = ts.readConfigFile(abs, ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(config ?? {}, ts.sys, path.dirname(abs), undefined, abs);
    const dir = path.dirname(abs);
    if (!configsIn.has(dir)) configsIn.set(dir, []);
    configsIn.get(dir).push({ main: path.basename(f) === 'tsconfig.json', options: parsed.options, files: new Set(parsed.fileNames) });
  }
  const loose = { module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler };
  const force = (options) => ({ ...options, allowJs: true, resolveJsonModule: true,
    // Node10 and Classic ignore package `exports`; a repo that sets neither gets the bundler rules
    ...(options.moduleResolution === undefined && options.module === undefined ? loose : {}) });
  const optionsMemo = new Map();
  /** The config that includes the file, else the nearest tsconfig.json above it, else bundler rules. */
  const optionsOf = (abs) => {
    let nearest = null;
    for (let d = path.dirname(abs); d.length >= root.length; d = path.dirname(d)) {
      const here = configsIn.get(d) ?? [];
      const owner = here.find((c) => c.files.has(abs));
      if (owner) { nearest = owner; break; }
      nearest ??= here.find((c) => c.main) ?? null;
    }
    const key = nearest ?? 'none';
    if (!optionsMemo.has(key)) {
      const options = force(nearest?.options ?? {});
      optionsMemo.set(key, [options, { ...options, ...loose }].map((o) => ({ o, cache: ts.createModuleResolutionCache(root, (x) => x, o) })));
    }
    return optionsMemo.get(key);
  };

  const truth = {};
  for (const f of sources) {
    const abs = path.join(root, f);
    const { specs } = specifiers(abs, fs.readFileSync(abs, 'utf8'));
    const answers = {};
    for (const spec of specs) {
      let hit = null;
      // what only a bundler resolves — an extensionless path in an ESM package — is still an edge
      for (const { o, cache } of optionsOf(abs)) {
        const mode = o.moduleResolution === ts.ModuleResolutionKind.Bundler ? ts.ModuleKind.ESNext : ts.getImpliedNodeFormatForFile(abs, cache.getPackageJsonInfoCache(), host, o);
        hit ??= ts.resolveModuleName(spec, abs, o, host, cache, undefined, mode).resolvedModule ?? null;
      }
      const to = hit && path.relative(root, real(hit.resolvedFileName)).replaceAll('\\', '/');
      const pkg = spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/');
      answers[spec] = to && !to.startsWith('..') && !to.includes('node_modules/') ? { target: to }
        : to ? { external: true }
          : /^\.{0,2}\//.test(spec) || /^\.{1,2}$/.test(spec) ? { none: true }
            : packages.has(pkg) || spec.startsWith('#') ? { unscored: 'unbuilt-package' } : { external: true };
    }
    truth[f] = { specs: answers };
  }
  return truth;
}
