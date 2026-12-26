/**
 * Ground truth: the module specifiers TypeScript's parser finds and the files its resolver names.
 *
 * The corpus is never installed or built. Workspace packages are offered to the resolver as if
 * linked into the root node_modules; one whose entry points at a missing build output cannot be
 * judged and is marked unscored.
 *
 * Where TypeScript answers with a type declaration, it is asked again for the file that runs: a
 * package may name both, `types` and `main`.
 *
 * TypeScript knows no component files, so two things are supplied to it: the script blocks of a .vue
 * or .svelte file as its text, and `X.vue` under the name `X.vue.ts`, which is what the resolver looks
 * for behind './X.vue'. The aliases SvelteKit writes into .svelte-kit/tsconfig.json at build time are
 * supplied as that file, from the kit's documented default and the literal entries of `alias`.
 */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const CONFIG = /^tsconfig(\..+)?\.json$/;
const DECLARATION = /\.d\.[cm]?ts$/;
const COMPONENT = /\.(vue|svelte)$/;
const AS_MODULE = /\.(vue|svelte)\.ts$/;
const KIT_CONFIG = /^svelte\.config\.[cm]?[jt]s$/;
const EXTENSIONS = ['.vue', '.svelte'].map((extension) => ({ extension, isMixedContent: true, scriptKind: ts.ScriptKind.Deferred }));

/** The script blocks of a component, as one module: each block holds whole statements. */
const scriptsOf = (text) => [...text.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<script\b(?:"[^"]*"|'[^']*'|[^>"'])*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n;\n');

/** The tsconfig SvelteKit generates, as far as it names files: `$lib` and the literal entries of `kit.alias`. */
function kitConfig(file) {
  const paths = { $lib: ['../src/lib'], '$lib/*': ['../src/lib/*'] };
  const visit = (n) => {
    if (ts.isPropertyAssignment(n) && n.name.getText() === 'alias' && ts.isObjectLiteralExpression(n.initializer)) {
      for (const p of n.initializer.properties) {
        if (!ts.isPropertyAssignment(p) || !ts.isStringLiteralLike(p.initializer)) continue;
        const name = ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name) ? p.name.text : null;
        if (!name) continue;
        const to = path.posix.join('..', p.initializer.text);
        paths[name] = [to];
        if (!name.endsWith('/*')) paths[`${name}/*`] = [`${to}/*`];
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true));
  const include = ['src', 'test', 'tests'].flatMap((d) => ['js', 'ts', 'svelte'].map((e) => `../${d}/**/*.${e}`));
  return JSON.stringify({ compilerOptions: { paths, moduleResolution: 'bundler', module: 'esnext', allowJs: true }, include });
}

/** Value-level module specifiers of one file: `import type` and `export type` name none. */
function specifiers(file, text) {
  const out = new Map();
  const component = COMPONENT.test(file);
  const kind = component && /<script\b[^>]*\blang=["']?[jt]sx/.test(text) ? ts.ScriptKind.TSX : component ? ts.ScriptKind.TS : undefined;
  const sf = ts.createSourceFile(file, component ? scriptsOf(text) : text, ts.ScriptTarget.Latest, true, kind);
  const add = (node) => { if (node && ts.isStringLiteralLike(node) && !out.has(node.text)) out.set(node.text, node); };
  const visit = (n) => {
    if (ts.isImportDeclaration(n)) { if (!n.importClause?.isTypeOnly) add(n.moduleSpecifier); }
    else if (ts.isExportDeclaration(n)) { if (!n.isTypeOnly) add(n.moduleSpecifier); }
    else if (ts.isImportEqualsDeclaration(n)) { if (!n.isTypeOnly && ts.isExternalModuleReference(n.moduleReference)) add(n.moduleReference.expression); }
    else if (ts.isCallExpression(n) && (n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === 'require'))) add(n.arguments[0]);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return [...out.keys()];
}

/**
 * @param {string} root absolute repo root
 * @param {string[]} files repo-relative tracked files
 * @param {string[]} sources the JS/TS and component files to answer for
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
  const unlinked = (p) => {
    if (!p.startsWith(linked)) return p;
    const parts = p.slice(linked.length).split('/');
    const n = parts[0].startsWith('@') ? 2 : 1;
    const dir = packages.get(parts.slice(0, n).join('/'));
    return dir === undefined ? p : path.posix.join(root, dir, ...parts.slice(n));
  };
  // a real X.svelte.ts beside X.svelte is a module of its own; which one is meant is settled by the specifier
  const real = (p) => {
    const at = unlinked(p);
    return AS_MODULE.test(at) && !ts.sys.fileExists(at) ? at.slice(0, -3) : at;
  };
  const targetOf = (spec, resolved) => {
    const at = real(resolved);
    return COMPONENT.test(spec) && AS_MODULE.test(at) && ts.sys.fileExists(at.slice(0, -3)) ? at.slice(0, -3) : at;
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

  const generated = new Map(files.filter((f) => KIT_CONFIG.test(path.posix.basename(f)))
    .map((f) => [path.join(root, path.dirname(f), '.svelte-kit/tsconfig.json'), path.join(root, f)])
    .filter(([to]) => !ts.sys.fileExists(to)));
  const configHost = {
    ...ts.sys,
    fileExists: (p) => generated.has(path.normalize(p)) || ts.sys.fileExists(p),
    readFile: (p) => (generated.has(path.normalize(p)) ? kitConfig(generated.get(path.normalize(p))) : ts.sys.readFile(p)),
  };
  const configsIn = new Map();
  for (const f of files) {
    if (!CONFIG.test(path.posix.basename(f))) continue;
    const abs = path.join(root, f);
    const { config } = ts.readConfigFile(abs, ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(config ?? {}, configHost, path.dirname(abs), undefined, abs, undefined, EXTENSIONS);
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
      optionsMemo.set(key, [options, { ...options, ...loose }].map((o) => {
        const asked = (opts) => ({ o: opts, cache: ts.createModuleResolutionCache(root, (x) => x, opts) });
        return { typed: asked(o), running: asked({ ...o, noDtsResolution: true }) };
      }));
    }
    return optionsMemo.get(key);
  };

  const truth = {};
  for (const f of sources) {
    const abs = path.join(root, f);
    const specs = specifiers(abs, fs.readFileSync(abs, 'utf8'));
    const answers = {};
    for (const spec of specs) {
      const resolve = ({ o, cache }) => {
        const mode = o.moduleResolution === ts.ModuleResolutionKind.Bundler ? ts.ModuleKind.ESNext : ts.getImpliedNodeFormatForFile(COMPONENT.test(abs) ? `${abs}.ts` : abs, cache.getPackageJsonInfoCache(), host, o);
        const hit = ts.resolveModuleName(spec, abs, o, host, cache, undefined, mode).resolvedModule;
        return hit ? path.relative(root, targetOf(spec, hit.resolvedFileName)).replaceAll('\\', '/') : null;
      };
      let [to, runs] = [null, null];
      // what only a bundler resolves — an extensionless path in an ESM package — is still an edge
      for (const { typed, running } of optionsOf(abs)) {
        to ??= resolve(typed);
        if (to && DECLARATION.test(to)) runs ??= resolve(running);
      }
      const pkg = spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/');
      answers[spec] = to && !to.startsWith('..') && !to.includes('node_modules/') ? { target: to, ...(runs ? { runs } : {}) }
        : to ? { external: true }
          : /^\.{0,2}\//.test(spec) || /^\.{1,2}$/.test(spec) ? { none: true }
            : packages.has(pkg) || spec.startsWith('#') ? { unscored: 'unbuilt-package' } : { external: true };
    }
    truth[f] = { specs: answers };
  }
  return truth;
}
