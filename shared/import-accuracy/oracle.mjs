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
 * supplied as that file, from the kit's documented default and the literal entries of `alias`. So are
 * the ones Nuxt writes into .nuxt, from the defaults of its config schema; Nuxt applies them to every file
 * of the app, whether or not a tsconfig extends the generated one.
 */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const CONFIG = /^tsconfig(\..+)?\.json$/;
const DECLARATION = /\.d\.[cm]?ts$/;
const COMPONENT = /\.(vue|svelte)$/;
const AS_MODULE = /\.(vue|svelte)\.ts$/;
const KIT_CONFIG = /^svelte\.config\.[cm]?[jt]s$/;
const NUXT_CONFIG = /^nuxt\.config\.[cm]?[jt]s$/;
const NUXT_GENERATED = ['tsconfig.json', 'tsconfig.app.json', 'tsconfig.server.json', 'tsconfig.shared.json', 'tsconfig.node.json'];
const EXTENSIONS = ['.vue', '.svelte'].map((extension) => ({ extension, isMixedContent: true, scriptKind: ts.ScriptKind.Deferred }));

/** The script blocks of a component, as one module: each block holds whole statements. */
const scriptsOf = (text) => [...text.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<script\b(?:"[^"]*"|'[^']*'|[^>"'])*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n;\n');

const parse = (file) => ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
const nameOf = (p) => (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name) ? p.name.text : null);

/** The entries of an `alias: { … }` property whose value is a plain string. */
const literalAliases = (n) => n.initializer.properties
  .filter((p) => ts.isPropertyAssignment(p) && ts.isStringLiteralLike(p.initializer) && nameOf(p))
  .map((p) => [nameOf(p), p.initializer.text]);
const isAliases = (n) => ts.isPropertyAssignment(n) && nameOf(n) === 'alias' && ts.isObjectLiteralExpression(n.initializer);

/** The tsconfig SvelteKit generates, as far as it names files: `$lib` and the literal entries of `kit.alias`. */
function kitConfig(file) {
  const paths = { $lib: ['../src/lib'], '$lib/*': ['../src/lib/*'] };
  const visit = (n) => {
    if (isAliases(n)) {
      for (const [name, value] of literalAliases(n)) {
        const to = path.posix.join('..', value);
        paths[name] = [to];
        if (!name.endsWith('/*')) paths[`${name}/*`] = [`${to}/*`];
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(parse(file));
  const include = ['src', 'test', 'tests'].flatMap((d) => ['js', 'ts', 'svelte'].map((e) => `../${d}/**/*.${e}`));
  return JSON.stringify({ compilerOptions: { paths, moduleResolution: 'bundler', module: 'esnext', allowJs: true }, include });
}

/** The object a config file exports, bare or as the argument of a call such as `defineNuxtConfig`. */
function exportedObject(sf) {
  const given = sf.statements.find((s) => ts.isExportAssignment(s))?.expression;
  const value = given && ts.isCallExpression(given) ? given.arguments[0] : given;
  return value && ts.isObjectLiteralExpression(value) ? value : null;
}

/**
 * The tsconfig Nuxt 4 generates, as far as it names files: the default aliases and the literal entries of
 * the top-level `alias`. The source folder is `srcDir`, else `app` when that folder holds an app, else the root.
 */
function nuxtConfig(file) {
  const root = path.dirname(file);
  const own = exportedObject(parse(file))?.properties.filter(ts.isPropertyAssignment) ?? [];
  const srcDir = own.find((p) => nameOf(p) === 'srcDir' && ts.isStringLiteralLike(p.initializer))?.initializer.text;
  const app = path.join(root, 'app');
  const holdsApp = fs.existsSync(app) && fs.readdirSync(app).some((f) => f !== 'spa-loading-template.html' && !f.startsWith('router.options'));
  const src = srcDir ?? (holdsApp ? 'app' : '.');
  const aliases = { '~': src, '@': src, '~~': '.', '@@': '.', '#shared': 'shared', '#server': 'server',
    ...Object.fromEntries(own.filter(isAliases).flatMap(literalAliases)) };
  const paths = {};
  for (const [name, value] of Object.entries(aliases)) {
    const inner = /^(~~|@@|~|@)(?=\/|$)/.exec(value)?.[0];
    const at = inner ? path.posix.join(inner.length === 2 ? '.' : src, value.slice(inner.length)) : value;
    const to = `../${path.posix.normalize(at).replace(/\/$/, '')}`;
    paths[name] = [to];
    paths[`${name}/*`] = [`${to}/*`];
  }
  const include = ['js', 'mjs', 'ts', 'mts', 'jsx', 'tsx', 'vue'].map((e) => `../**/*.${e}`);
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
 * Whether a file or a folder is on disk, each folder listed once: the resolver asks for some ten names that
 * are not there for each one that is. Nothing may be written while it is in use.
 * @returns {{fileExists: (p: string) => boolean, directoryExists: (p: string) => boolean}}
 */
export function listedDisk() {
  const folders = new Map();
  const cased = ts.sys.useCaseSensitiveFileNames ? (name) => name : (name) => name.toLowerCase();
  const list = (dir) => {
    if (!folders.has(dir)) {
      let entries;
      try { entries = new Map(fs.readdirSync(dir, { withFileTypes: true }).map((e) => [cased(e.name), e])); } catch (e) {
        entries = ['ENOENT', 'ENOTDIR'].includes(e.code) ? new Map() : null;
      }
      folders.set(dir, entries);
    }
    return folders.get(dir);
  };
  const ask = (is, disk) => (asked) => {
    const p = path.resolve(asked);
    const entries = list(path.dirname(p));
    const entry = entries?.get(cased(path.basename(p)));
    // a folder that may not be listed, a drive, and what a link leads to are asked for as they are
    return !entries || p === path.dirname(p) || entry?.isSymbolicLink() ? disk(asked) : Boolean(entry && is(entry));
  };
  return { fileExists: ask((e) => e.isFile(), ts.sys.fileExists), directoryExists: ask((e) => e.isDirectory(), ts.sys.directoryExists) };
}

/**
 * What TypeScript's resolver says a specifier written in a file names.
 * @param {string} root absolute repo root
 * @param {string[]} files repo-relative tracked files
 * @returns {(file: string, spec: string) => import('./score.mjs').Answer}
 */
export function resolverOf(root, files) {
  const packages = new Map();
  for (const f of files) {
    if (path.posix.basename(f) !== 'package.json') continue;
    try {
      const { name } = JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
      if (name) packages.set(name, path.posix.dirname(f));
    } catch { /* a fixture's broken manifest names no package */ }
  }
  // TypeScript asks for and compares paths with forward slashes, also on Windows
  const slashed = (p) => p.replaceAll('\\', '/');
  const base = slashed(root);
  const linked = `${base}/node_modules/`;
  const unlinked = (asked) => {
    const p = slashed(asked);
    if (!p.startsWith(linked)) return asked;
    const parts = p.slice(linked.length).split('/');
    const n = parts[0].startsWith('@') ? 2 : 1;
    const dir = packages.get(parts.slice(0, n).join('/'));
    return dir === undefined ? asked : path.posix.join(base, dir, ...parts.slice(n));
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
  const disk = listedDisk();
  const scopes = new Set([...packages.keys()].map((n) => `${linked}${n.split('/')[0]}`));
  const host = {
    ...ts.sys,
    fileExists: (p) => disk.fileExists(real(p)),
    readFile: (p) => ts.sys.readFile(real(p)),
    directoryExists: (p) => slashed(p) === linked.slice(0, -1) || scopes.has(slashed(p)) || disk.directoryExists(real(p)),
    realpath: (p) => real(p),
    getCurrentDirectory: () => root,
  };

  const generated = new Map();
  const offer = (at, make) => { if (!ts.sys.fileExists(at)) generated.set(at, make); };
  const nuxtApps = [];
  for (const f of files) {
    const dir = path.join(root, path.dirname(f));
    if (KIT_CONFIG.test(path.posix.basename(f))) offer(path.join(dir, '.svelte-kit/tsconfig.json'), () => kitConfig(path.join(root, f)));
    if (NUXT_CONFIG.test(path.posix.basename(f))) {
      for (const name of NUXT_GENERATED) offer(path.join(dir, '.nuxt', name), () => nuxtConfig(path.join(root, f)));
      nuxtApps.push(dir);
    }
  }
  const configHost = {
    ...ts.sys,
    fileExists: (p) => generated.has(path.normalize(p)) || ts.sys.fileExists(p),
    readFile: (p) => (generated.has(path.normalize(p)) ? generated.get(path.normalize(p))() : ts.sys.readFile(p)),
  };
  const configsIn = new Map();
  const configs = files.filter((f) => CONFIG.test(path.posix.basename(f))).map((f) => path.join(root, f));
  for (const [abs, dir] of [...configs.map((c) => [c, path.dirname(c)]), ...nuxtApps.map((d) => [path.join(d, '.nuxt/tsconfig.json'), d])]) {
    const { config } = ts.readConfigFile(slashed(abs), configHost.readFile);
    const parsed = ts.parseJsonConfigFileContent(config ?? {}, configHost, slashed(path.dirname(abs)), undefined, slashed(abs), undefined, EXTENSIONS);
    if (!configsIn.has(dir)) configsIn.set(dir, []);
    configsIn.get(dir).push({ main: path.basename(abs) === 'tsconfig.json', options: parsed.options, files: new Set(parsed.fileNames.map(path.normalize)) });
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

  return (f, spec) => {
    const abs = path.join(root, f);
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
    return to && !to.startsWith('..') && !to.includes('node_modules/') ? { target: to, ...(runs ? { runs } : {}) }
      : to ? { external: true }
        : /^\.{0,2}\//.test(spec) || /^\.{1,2}$/.test(spec) ? { none: true }
          : packages.has(pkg) || spec.startsWith('#') ? { unscored: 'unbuilt-package' } : { external: true };
  };
}

/**
 * @param {string} root absolute repo root
 * @param {string[]} files repo-relative tracked files
 * @param {string[]} sources the JS/TS and component files to answer for
 * @param {ReturnType<typeof resolverOf>} [resolve]
 * @returns {Record<string, import('./score.mjs').Truth>}
 */
export function truthOf(root, files, sources, resolve = resolverOf(root, files)) {
  return Object.fromEntries(sources.map((f) => {
    const abs = path.join(root, f);
    return [f, { specs: Object.fromEntries(specifiers(abs, fs.readFileSync(abs, 'utf8')).map((spec) => [spec, resolve(f, spec)])) }];
  }));
}
