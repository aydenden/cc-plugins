/**
 * Import graph: specifier resolution, and the graph built from facts.
 * Pure: callers pass file paths and texts; this module never reads disk.
 *
 * Module-level edges are right for the common cases, and what an extractor did not see is missed
 * rather than guessed. Callers report that limit to the reader.
 */

import path from 'node:path';

import { diPackOf } from './di-packs.mjs';
import { pairInjections } from './di.mjs';
import { BUILT_IN_PACKS } from './library-packs.mjs';
import { DI_KIND, link } from './link.mjs';
import { rulesFor } from './pack-rows.mjs';
import { grammarOf, narrowed, narrowOf, packOf } from './packs.mjs';
import { declarationFinder } from './names.mjs';
import { withConstants } from './constants-csharp.mjs';
import { keyReader } from './values.mjs';
import { originFinder, OWN_MODULE, usesLibrary, verdictOf } from './origins.mjs';
import { CLIENT_CALL, HTTP_CLIENTS, INNER, ON_BUILDER } from './point-packs.mjs';
import { pointKinds, RECEIVER_ROUTES, sends } from './points.mjs';
import { controllerRoutes, endpointRoutes, extensionFinder } from './routes.mjs';
import { withSchemas } from './schemas.mjs';
import { resolveByRule } from './resolve.mjs';

export { langOf } from './packs.mjs';

/** @typedef {string} Lang a language id from packs.mjs */

const JS_EXTS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.vue', '.svelte', '.astro'];
const C_ROOTS = ['', 'include', 'src'];
const RUST_ROOTS = new Set(['crate', 'self', 'super', 'std', 'core', 'alloc']);

/**
 * Parse JSON as tsconfig writes it: comments and trailing commas allowed.
 * @returns {any} null when the text is not JSON even so
 */
function parseJsonc(text) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      const end = /"(?:[^"\\]|\\.)*"/y;
      end.lastIndex = i;
      const m = end.exec(text);
      if (!m) return null;
      out += m[0];
      i += m[0].length - 1;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2);
      if (close < 0) return null;
      i = close + 1;
    } else out += c;
  }
  try {
    return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
  } catch {
    return null;
  }
}

const dirOf = (p) => (path.posix.dirname(p) === '.' ? '' : path.posix.dirname(p));

/** The files a package.json names as its entry, source first. */
const entriesOf = (json) => [json?.source, json?.module, json?.main].filter((m) => typeof m === 'string');

/** Workspace package name → its folder and the manifest fields that point at its entry. */
function workspacePackages(manifests) {
  const out = new Map();
  for (const [p, text] of Object.entries(manifests)) {
    if (path.posix.basename(p) !== 'package.json') continue;
    const json = parseJsonc(text);
    if (typeof json?.name !== 'string' || !json.name) continue;
    out.set(json.name, { dir: dirOf(p), exports: json.exports, main: entriesOf(json) });
  }
  return out;
}

/**
 * Folder of each package.json, named or not → its entries and its `imports` map, null when it has
 * none: it still ends the search upwards.
 */
function packageFolders(manifests) {
  return new Map(Object.entries(manifests)
    .filter(([p]) => path.posix.basename(p) === 'package.json')
    .map(([p, text]) => [dirOf(p), parseJsonc(text)])
    .map(([dir, json]) => [dir, { imports: json?.imports ?? null, main: entriesOf(json) }]));
}

/** Folders of the applications of an Nx or Angular workspace, whose projects may have no package.json of their own. */
function applicationFolders(manifests) {
  const isApp = (project) => project?.projectType === 'application';
  return new Set(Object.entries(manifests).flatMap(([p, text]) => {
    const name = path.posix.basename(p);
    if (name === 'project.json') return isApp(parseJsonc(text)) ? [dirOf(p)] : [];
    if (name !== 'angular.json') return [];
    return Object.values(parseJsonc(text)?.projects ?? {}).filter((x) => isApp(x) && typeof x.root === 'string').map((x) => dirOf(path.posix.join(dirOf(p), x.root, 'x')));
  }));
}

const TS_CONFIG = /^(ts|js)config(\..+)?\.json$/;
const KIT_CONFIG = /^svelte\.config\.[cm]?[jt]s$/;
const NUXT_CONFIG = /^nuxt\.config\.[cm]?[jt]s$/;

// comments, strings and names are whole tokens. A quoted string ends with its line, so a quote inside
// a regex literal misreads that line at most
const JS_TOKEN = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\[\s\S])*`|[\w$]+|\S/g;

const tokensOf = (text) => (text.match(JS_TOKEN) ?? []).filter((t) => !/^\/[/*]/.test(t));
const literalOf = (t) => (/^(["'`]).*\1$/s.test(t ?? '') && t.length > 1 && !(t[0] === '`' && t.includes('${')) ? t.slice(1, -1) : null);
const keyOf = (t) => literalOf(t) ?? (/^[\w$]+$/.test(t) ? t : null);

/**
 * The `key: value` entries of the object literal that opens at one token. A config file is code and is
 * not run, so `text` is set only where the value is a plain string: not a computed value or a variable.
 * @returns {Array<{key: string, at: number, text: string | null}>} `at` is the value's first token
 */
function entriesAt(tokens, open) {
  const out = [];
  for (let j = open + 1, depth = 1; j < tokens.length && depth > 0; j++) {
    const t = tokens[j];
    const starts = depth === 1 && (j === open + 1 || tokens[j - 1] === ',');
    if (starts && tokens[j + 1] === ':' && keyOf(t)) {
      out.push({ key: keyOf(t), at: j + 2, text: /^[,}]$/.test(tokens[j + 3] ?? '') ? literalOf(tokens[j + 2]) : null });
    }
    if (/^[{[(]$/.test(t)) depth++;
    else if (/^[}\])]$/.test(t)) depth--;
  }
  return out;
}

const literalEntries = (tokens, open) => Object.fromEntries(entriesAt(tokens, open).filter((e) => e.text !== null).map((e) => [e.key, e.text]));

/** The `alias` entries of a svelte.config whose value is a plain string. */
function kitAliases(text) {
  const tokens = tokensOf(text);
  const out = {};
  for (let i = 0; i < tokens.length; i++) {
    if (keyOf(tokens[i]) === 'alias' && tokens[i + 1] === ':' && tokens[i + 2] === '{') Object.assign(out, literalEntries(tokens, i + 2));
  }
  return out;
}

/**
 * Aliases as the `paths` of a tsconfig in a folder one below the app, where the frameworks generate it.
 * A name without `/*` also covers what is under it, unless the config says where that is.
 * @param {Record<string, string>} aliases name → path relative to the app folder
 */
function generatedPaths(aliases) {
  const out = {};
  for (const [key, value] of Object.entries(aliases)) {
    const to = path.posix.join('..', value.replace(/\/\*$/, ''));
    if (key.endsWith('/*')) out[key] = [`${to}/*`];
    else {
      out[key] = [to];
      if (!Object.hasOwn(aliases, `${key}/*`)) out[`${key}/*`] = [`${to}/*`];
    }
  }
  return out;
}

/**
 * The aliases of a Nuxt 4 app: its defaults and the literal entries of the config's own `alias`. The
 * source folder is `srcDir`, else `app` when that folder holds an app, else the app root.
 * @param {string} text the nuxt.config
 * @param {string[]} files the app's files, relative to its folder
 */
function nuxtAliases(text, files) {
  const tokens = tokensOf(text);
  const exported = tokens.findIndex((t, i) => t === 'export' && tokens[i + 1] === 'default');
  const open = exported < 0 ? -1 : [exported + 2, exported + 4].find((i) => tokens[i] === '{') ?? -1;
  const own = open < 0 ? [] : entriesAt(tokens, open);
  const holdsApp = files.some((f) => f.startsWith('app/') && !/^app\/(spa-loading-template\.html$|router\.options)/.test(f));
  const src = own.find((e) => e.key === 'srcDir')?.text ?? (holdsApp ? 'app' : '.');
  const roots = { '~': src, '@': src, '~~': '.', '@@': '.' };
  const out = { ...roots, '#shared': 'shared', '#server': 'server' };
  const given = own.find((e) => e.key === 'alias');
  for (const [name, value] of Object.entries(given && tokens[given.at] === '{' ? literalEntries(tokens, given.at) : {})) {
    const [first, ...rest] = value.split('/');
    out[name] = Object.hasOwn(roots, first) ? path.posix.join(roots[first], ...rest) : value;
  }
  return out;
}

const NUXT_GENERATED = ['tsconfig.json', 'tsconfig.app.json', 'tsconfig.server.json', 'tsconfig.shared.json', 'tsconfig.node.json'];

/**
 * The app folders whose framework writes its aliases into a tsconfig at build time, with those files
 * (the one that holds for the whole app first) and the `paths` they would carry.
 * @returns {Array<{dir: string, generated: string[], paths: Record<string, string[]>}>}
 */
function generatedConfigs(manifests, files) {
  const out = [];
  for (const [p, text] of Object.entries(manifests)) {
    const dir = dirOf(p);
    if (KIT_CONFIG.test(path.posix.basename(p))) {
      out.push({ dir, generated: [path.posix.join(dir, '.svelte-kit/tsconfig.json')], paths: generatedPaths({ $lib: 'src/lib', ...kitAliases(text) }) });
    } else if (NUXT_CONFIG.test(path.posix.basename(p))) {
      const under = dir ? files.filter((f) => f.startsWith(`${dir}/`)).map((f) => f.slice(dir.length + 1)) : files;
      out.push({ dir, generated: NUXT_GENERATED.map((name) => path.posix.join(dir, '.nuxt', name)), paths: generatedPaths(nuxtAliases(text, under)) });
    }
  }
  return out;
}

/**
 * Path-alias scopes from tsconfig/jsconfig files, deepest folder first. A config without its own
 * `paths` or `baseUrl` takes it from a repo config it `extends`; the targets are relative to baseUrl,
 * or without one to the folder of the config that wrote them. baseUrl is itself a last rule: any
 * bare name may be a path under it. The config SvelteKit or Nuxt generates is rarely committed,
 * so a missing one is stood in for; its aliases hold in the app folder even when no tsconfig extends
 * it, since the bundler applies them too.
 * @returns {Array<{dir: string, rules: Array<{pre: string, post: string, star: boolean, targets: string[]}>}>}
 */
function aliasScopes(manifests, files) {
  const configs = new Map(Object.entries(manifests)
    .filter(([p]) => TS_CONFIG.test(path.posix.basename(p)))
    .map(([p, text]) => [p, parseJsonc(text)]));
  const apps = generatedConfigs(manifests, files);
  for (const { generated, paths } of apps) {
    for (const p of generated) if (!configs.has(p)) configs.set(p, { compilerOptions: { paths } });
  }
  const effective = (p, seen) => {
    const cfg = configs.get(p);
    if (!cfg || seen.has(p)) return null;
    seen.add(p);
    const { paths, baseUrl } = cfg.compilerOptions ?? {};
    let found = {
      ...(paths && typeof paths === 'object' ? { paths, pathsDir: dirOf(p) } : {}),
      ...(typeof baseUrl === 'string' ? { baseUrl: path.posix.join(dirOf(p), baseUrl) } : {}),
    };
    for (const ext of [cfg.extends].flat().filter((e) => typeof e === 'string' && e.startsWith('.'))) {
      const target = norm(path.posix.join(dirOf(p), ext));
      found = { ...effective(target.endsWith('.json') ? target : `${target}.json`, seen), ...found };
    }
    return found;
  };
  const byDir = new Map();
  // the app folder's own configs come first, so their rules win over the generated ones
  for (const [p, dir] of [...[...configs.keys()].map((p) => [p, dirOf(p)]), ...apps.map((a) => [a.generated[0], a.dir])]) {
    const found = effective(p, new Set());
    if (!found?.paths && found?.baseUrl === undefined) continue;
    const base = found.baseUrl ?? found.pathsDir;
    const rules = Object.entries(found.paths ?? {}).map(([key, targets]) => {
      const star = key.indexOf('*');
      return {
        pre: star < 0 ? key : key.slice(0, star),
        post: star < 0 ? '' : key.slice(star + 1),
        star: star >= 0,
        targets: [targets].flat().filter((t) => typeof t === 'string').map((t) => path.posix.join(base, t)),
      };
    });
    if (found.baseUrl !== undefined) rules.push({ pre: '', post: '', star: true, targets: [path.posix.join(found.baseUrl, '*')] });
    byDir.set(dir, [...(byDir.get(dir) ?? []), ...rules]);
  }
  return [...byDir].map(([dir, rules]) => ({ dir, rules: rules.sort((a, b) => b.pre.length - a.pre.length) }))
    .sort((a, b) => b.dir.length - a.dir.length);
}

/**
 * Whether resolution needs a file's text: go.mod, package.json, tsconfig/jsconfig, svelte.config, nuxt.config, a C# project.
 * @param {string} file repo-relative
 */
export function isManifest(file) {
  const base = path.posix.basename(file);
  return base === 'go.mod' || base === 'package.json' || base === 'project.json' || base === 'angular.json' || TS_CONFIG.test(base) || KIT_CONFIG.test(base) || NUXT_CONFIG.test(base) || base.endsWith('.csproj');
}

/**
 * C# projects and the projects each references. An SDK-style project compiles every .cs file
 * under its folder, so a file belongs to the nearest project above it, and it sees the types of
 * its own project and of the projects that one references, transitively.
 * A `<Using>` of the project holds for all its files, as a `global using` of one of them does.
 * @returns {{refs: Record<string, string[]>, usings: Record<string, Array<{spec: string, as?: string}>>, projectOf: (file: string) => string|null, sees: (project: string) => Set<string>}}
 */
function dotnetProjects(manifests) {
  const refs = {};
  const usings = {};
  for (const [p, text] of Object.entries(manifests)) {
    if (!p.endsWith('.csproj')) continue;
    // a path built from MSBuild properties, `$(Root)\X.csproj`, cannot be read without evaluating them
    refs[p] = [...text.matchAll(/<ProjectReference\s[^>]*?Include\s*=\s*["']([^"'$]+)["']/g)]
      .map((m) => norm(path.posix.join(dirOf(p), m[1].replaceAll('\\', '/'))));
    usings[p] = [...text.matchAll(/<Using\s[^>]*?Include\s*=\s*["']([^"'$]+)["'][^>]*>/g)].filter(([tag]) => !/\sStatic\s*=\s*["']true/i.test(tag))
      .flatMap(([tag, names]) => names.split(';').map((s) => ({ spec: s.trim(), as: /\sAlias\s*=\s*["']([^"']+)/.exec(tag)?.[1] })));
  }
  const dirs = Object.keys(refs).map((p) => ({ p, dir: dirOf(p) })).sort((a, b) => b.dir.length - a.dir.length);
  const owner = new Map();
  const projectOf = (file) => {
    const d = dirOf(file);
    if (!owner.has(d)) owner.set(d, dirs.find((x) => x.dir === '' || d === x.dir || d.startsWith(`${x.dir}/`))?.p ?? null);
    return owner.get(d);
  };
  const seen = new Map();
  const sees = (project) => {
    if (!seen.has(project)) {
      const out = new Set([project]);
      const stack = [project];
      while (stack.length) for (const r of refs[stack.pop()] ?? []) if (!out.has(r)) { out.add(r); stack.push(r); }
      seen.set(project, out);
    }
    return seen.get(project);
  };
  return { refs, usings, projectOf, sees };
}

/**
 * Per-repo lookup tables that resolution needs. Built once from the file list.
 * @param {string[]} files repo-relative, '/'-separated
 * @param {Record<string, string>} [manifests] repo-relative path → text, for the files isManifest names
 */
export function makeContext(files, manifests = {}) {
  const goModules = Object.entries(manifests)
    .filter(([p]) => path.posix.basename(p) === 'go.mod')
    .map(([p, text]) => ({ dir: path.posix.dirname(p) === '.' ? '' : path.posix.dirname(p), module: /^module\s+(\S+)/m.exec(text)?.[1] }))
    .filter((m) => m.module)
    .sort((a, b) => depthOf(a.dir) - depthOf(b.dir));
  const byDir = new Map();
  for (const f of files) {
    const d = path.posix.dirname(f);
    if (!byDir.has(d)) byDir.set(d, []);
    byDir.get(d).push(f);
  }
  const cargoDirs = files.filter((f) => path.posix.basename(f) === 'Cargo.toml').map((f) => path.posix.dirname(f));
  // resolvers look files up by a name inside their path; each table is built once, on first use,
  // and keeps the file-list order so "the first listed file" stays the answer
  const once = (build) => { let v; return () => (v ??= build()); };
  const group = (pairs) => {
    const m = new Map();
    for (const [k, f] of pairs) {
      if (!m.has(k)) m.set(k, []);
      const list = m.get(k);
      if (list[list.length - 1] !== f) list.push(f);
    }
    return m;
  };
  const jvm = once(() => files.filter((f) => /\.(java|kt)$/.test(f)));
  const index = {
    jsFiles: new Map(),
    // resolver answers that depend only on the key, not on which file asks
    answers: new Map(),
    // a bare JS specifier's answer per alias scope, the scope object being the key
    bareByScope: new Map(),
    jvmByStem: once(() => group(jvm().map((f) => [path.posix.basename(f).replace(/\.(java|kt)$/, ''), f]))),
    jvmByDir: once(() => group(jvm().map((f) => [path.posix.basename(path.posix.dirname(f)), f]))),
    swiftByModule: once(() => group(files.filter((f) => f.endsWith('.swift'))
      .flatMap((f) => [...`/${f}`.matchAll(/\/Sources\/([^/]+)\/(?=.)/g)].map((m) => [m[1], f])))),
    dartByLibPath: once(() => {
      const m = new Map();
      for (const f of files) {
        for (const at of [...`/${f}`.matchAll(/\/lib\//g)].map((x) => x.index)) {
          const rest = f.slice(at + 4);
          if (rest && !m.has(rest)) m.set(rest, f);
        }
      }
      return m;
    }),
  };
  return {
    set: new Set(files), files, byDir, goModules, cargoDirs, index,
    packages: workspacePackages(manifests), packageFolders: packageFolders(manifests), applicationFolders: applicationFolders(manifests), aliases: aliasScopes(manifests, files), projects: dotnetProjects(manifests),
  };
}

const depthOf = (dir) => (dir ? dir.split('/').length : 0);
const norm = (p) => path.posix.normalize(p).replace(/^\.\//, '');

const declarationExt = (file) => `.d.${/\.([mc])js$/.exec(file)?.[1] ?? ''}ts`;

function firstExisting(ctx, candidates) {
  return candidates.map(norm).find((c) => ctx.set.has(c)) ?? null;
}

/**
 * The repo file a JS path names: as written, with each extension, .js→.ts and .jsx→.tsx, as a folder
 * with a package.json entry or an index, and last a type declaration, which only stands for a file
 * that is not there.
 */
function jsFile(ctx, written) {
  // normalized once, so every candidate below is already normal; many files import the same path
  const base = norm(written);
  const memo = ctx.index.jsFiles;
  if (memo.has(base)) return memo.get(base);
  const stem = base.replace(/\.([mc]?js|jsx)$/, '');
  const folder = base === '.' ? '' : base.replace(/\/$/, '');
  const dir = folder && `${folder}/`;
  let hit = ctx.set.has(base) ? base : null;
  for (const e of JS_EXTS) if (!hit && ctx.set.has(base + e)) hit = base + e;
  for (const e of JS_EXTS) if (!hit && ctx.set.has(stem + e)) hit = stem + e;
  // set before the entries are followed, so a `main` that names its own folder ends there
  memo.set(base, hit);
  for (const m of ctx.packageFolders.get(folder)?.main ?? []) hit ??= jsFile(ctx, `${dir}${m}`);
  for (const e of JS_EXTS) if (!hit && ctx.set.has(`${dir}index${e}`)) hit = `${dir}index${e}`;
  for (const f of [`${base}.d.ts`, `${stem}${declarationExt(base)}`, `${dir}index.d.ts`]) if (!hit && ctx.set.has(f)) hit = f;
  memo.set(base, hit);
  return hit;
}

/** Every path an `exports` entry offers for one subpath, in written order, across all conditions. */
function exportTargets(exports, sub) {
  const map = typeof exports === 'object' && exports && !Array.isArray(exports) && Object.keys(exports).some((k) => k.startsWith('.'))
    ? exports
    : { '.': exports };
  return mappedTargets(map, sub ? `./${sub}` : '.');
}

/** Every path a package.json `exports` or `imports` map offers for one key, `*` patterns included. */
function mappedTargets(map, key) {
  const strings = (v, star) => {
    if (typeof v === 'string') return [star === undefined ? v : v.replaceAll('*', star)];
    if (Array.isArray(v)) return v.flatMap((x) => strings(x, star));
    if (v && typeof v === 'object') return Object.values(v).flatMap((x) => strings(x, star));
    return [];
  };
  if (Object.hasOwn(map, key)) return strings(map[key]);
  for (const [k, v] of Object.entries(map)) {
    const star = k.indexOf('*');
    if (star < 0) continue;
    const [pre, post] = [k.slice(0, star), k.slice(star + 1)];
    if (key.startsWith(pre) && key.endsWith(post) && key.length >= pre.length + post.length) {
      return strings(v, key.slice(pre.length, key.length - post.length));
    }
  }
  return [];
}

/**
 * A workspace package's source file for a subpath. Published entries usually point at a build
 * folder the repo does not hold, so each written target is kept only if it exists, then the
 * src/ convention is tried.
 */
function workspaceFile(ctx, pkg, sub) {
  const written = [...exportTargets(pkg.exports, sub), ...(sub ? [] : pkg.main)];
  for (const t of written) {
    const hit = jsFile(ctx, path.posix.join(pkg.dir, t));
    if (hit) return hit;
  }
  const conventional = sub ? [sub, `src/${sub}`] : ['src/index', 'index'];
  for (const t of conventional) {
    const hit = jsFile(ctx, path.posix.join(pkg.dir, t));
    if (hit) return hit;
  }
  return null;
}

// the scope of every folder asked about, per scope list: a monorepo has many, and every bare
// specifier of every file asks
const scopesByDir = new WeakMap();

/** The nearest config scope above a file, worked out once per folder. */
function aliasScopeOf(ctx, from) {
  const scopes = ctx.aliases ?? [];
  if (!scopesByDir.has(scopes)) scopesByDir.set(scopes, new Map());
  const memo = scopesByDir.get(scopes);
  const dir = `${path.posix.dirname(from)}/`;
  if (!memo.has(dir)) memo.set(dir, scopes.find((s) => s.dir === '' || dir.startsWith(`${s.dir}/`)));
  return memo.get(dir);
}

/**
 * The repo file a path alias names under one config scope (the nearest above the asking file). An
 * alias that finds no file falls through, as TypeScript falls back to node_modules.
 */
function aliasFile(ctx, scope, spec) {
  for (const r of scope?.rules ?? []) {
    const fits = r.star
      ? spec.startsWith(r.pre) && spec.endsWith(r.post) && spec.length >= r.pre.length + r.post.length
      : spec === r.pre;
    if (!fits) continue;
    const star = r.star ? spec.slice(r.pre.length, spec.length - r.post.length) : '';
    for (const t of r.targets) {
      const hit = jsFile(ctx, r.star ? t.replace('*', star) : t);
      if (hit) return hit;
    }
  }
  return null;
}

// most files of a monorepo import the same packages and siblings, so an answer is worked out once
// per question: a bare specifier depends on the asking file only through its alias scope, a
// relative one through its folder
function jsTargets(from, spec, ctx) {
  // '/vite.svg' is a URL the dev server serves from its public folder, not a module or a package
  if (!spec || spec.startsWith('/')) return null;
  if (!spec.startsWith('.')) {
    if (spec.startsWith('node:')) return { external: 'node' };
    if (spec.startsWith('#')) {
      const dir = path.posix.dirname(from);
      return remembered(ctx, `js#\0${dir}\0${spec}`, () => hashTargets(ctx, from, spec));
    }
    const scope = aliasScopeOf(ctx, from);
    const byScope = ctx.index.bareByScope;
    if (!byScope.has(scope)) byScope.set(scope, new Map());
    const memo = byScope.get(scope);
    if (!memo.has(spec)) memo.set(spec, bareTargets(ctx, scope, spec));
    return memo.get(spec);
  }
  const dir = path.posix.dirname(from);
  return remembered(ctx, `js\0${dir}\0${spec}`, () => {
    const hit = jsFile(ctx, path.posix.join(dir, spec));
    return hit ? { files: [hit] } : null;
  });
}

/** A `#name` a file's own package maps in package.json `imports`; it never names an outside package. */
function hashTargets(ctx, from, spec) {
  const aliased = aliasFile(ctx, aliasScopeOf(ctx, from), spec);
  if (aliased) return { files: [aliased] };
  let dir = dirOf(from);
  while (dir && !ctx.packageFolders.has(dir)) dir = dirOf(dir);
  const targets = mappedTargets(ctx.packageFolders.get(dir)?.imports ?? {}, spec);
  for (const t of targets.filter((x) => x.startsWith('./'))) {
    const hit = jsFile(ctx, path.posix.join(dir, t));
    if (hit) return { files: [hit] };
  }
  return null;
}

/** A bare specifier under one alias scope: an alias target, a workspace package's source, or an outside package. */
function bareTargets(ctx, scope, spec) {
  const aliased = aliasFile(ctx, scope, spec);
  if (aliased) return { files: [aliased] };
  const parts = spec.split('/');
  const name = spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
  const pkg = ctx.packages?.get(name);
  if (!pkg) return { external: name };
  const hit = workspaceFile(ctx, pkg, spec.slice(name.length + 1));
  return hit ? { files: [hit] } : null;
}

/** An answer worked out once per key: the resolvers below depend on the asking file only through it. */
function remembered(ctx, key, work) {
  const memo = ctx.index.answers;
  if (!memo.has(key)) memo.set(key, work());
  return memo.get(key);
}

function pyTargets(from, spec, ctx) {
  const dir = path.posix.dirname(from);
  return remembered(ctx, `py\0${dir}\0${spec}`, () => pyAnswer(dir, spec, ctx));
}

function pyAnswer(dir, spec, ctx) {
  const dots = /^\.*/.exec(spec)[0].length;
  const mod = spec.slice(dots).split('.').filter(Boolean);
  const bases = dots
    ? [path.posix.join(dir, ...Array(dots - 1).fill('..'))]
    : ['', 'src', dir];
  for (const b of bases) {
    // join normalizes already; only a bare '.' needs dropping before a file name
    const p = path.posix.join(b, ...mod);
    const init = p === '.' ? '__init__.py' : `${p}/__init__.py`;
    const hit = [...(mod.length ? [`${p}.py`] : []), init].find((c) => ctx.set.has(c));
    if (hit) return { files: [hit] };
  }
  if (dots || !mod.length) return null;
  // "from pkg import Name" also yields the candidate "pkg.Name"; a local pkg must not turn into an outside package
  const local = bases.some((b) => {
    const top = path.posix.join(b, mod[0]);
    return ctx.set.has(`${top}.py`) || ctx.byDir.has(top);
  });
  return local ? null : { external: mod[0] };
}

function goTargets(from, spec, ctx) {
  const dir = path.posix.dirname(from);
  const own = remembered(ctx, `gomod\0${dir}`, () => ctx.goModules.findLast((g) => !g.dir || dir === g.dir || dir.startsWith(`${g.dir}/`)));
  return remembered(ctx, `go\0${own?.dir}\0${spec}`, () => goAnswer(own, spec, ctx));
}

/**
 * The package a file of module `own` names: in its vendor folder, else in itself, else in the module
 * nearest the repo root that has it. A test stub may carry the name of the real module.
 */
function goAnswer(own, spec, ctx) {
  const inFolder = (...parts) => (ctx.byDir.get(path.posix.join(...parts)) ?? []).filter((f) => f.endsWith('.go') && !f.endsWith('_test.go'));
  const named = ctx.goModules.filter((g) => spec === g.module || spec.startsWith(`${g.module}/`));
  const inModule = (g) => inFolder(g.dir, spec.slice(g.module.length + 1));
  const candidates = [
    ...(own ? [() => inFolder(own.dir, 'vendor', spec)] : []),
    ...[...named.filter((g) => g === own), ...named].map((g) => () => inModule(g)),
  ];
  for (const look of candidates) {
    const files = look();
    if (files.length) return { files };
  }
  if (named.length) return null;
  const first = spec.split('/')[0];
  if (!first.includes('.')) return null; // standard library
  return { external: spec.split('/').slice(0, 3).join('/') };
}

function javaTargets(from, spec, ctx) {
  const classFile = (name) => nearest(from, (ctx.index.jvmByStem().get(name[name.length - 1]) ?? [])
    .filter((f) => `/${f.replace(/\.(java|kt)$/, '')}`.endsWith(`/${name.join('/')}`)));
  const wildcard = spec.endsWith('.*');
  const parts = spec.replace(/\.\*$/, '').split('.');
  if (wildcard) {
    const suffix = `/${parts.join('/')}`;
    const files = (ctx.index.jvmByDir().get(parts[parts.length - 1]) ?? []).filter((f) => `/${path.posix.dirname(f)}`.endsWith(suffix));
    if (files.length) return { files };
    // `import static a.B.*`: the members of a class, not a package
    const own = classFile(parts);
    if (own.length) return { files: own };
  } else {
    // a static import names a member: try the class, then its parent
    for (const n of [parts.length, parts.length - 1]) {
      if (n < 1) continue;
      const own = classFile(parts.slice(0, n));
      if (own.length) return { files: own };
    }
  }
  return parts[0] === 'java' || parts[0] === 'javax' || parts[0] === 'kotlin' ? null : { external: parts.slice(0, 2).join('.') };
}

function cTargets(from, spec, ctx) {
  const quoted = spec[0] === '"';
  const inc = spec.slice(1, -1);
  const roots = (quoted ? [path.posix.dirname(from)] : []).concat(C_ROOTS);
  const hit = firstExisting(ctx, roots.map((r) => path.posix.join(r, inc)));
  return hit ? { files: [hit] } : null; // unresolved includes are system or generated headers
}

function rustModuleDir(from) {
  const base = path.posix.basename(from);
  const dir = path.posix.dirname(from);
  return base === 'mod.rs' || base === 'lib.rs' || base === 'main.rs' ? dir : path.posix.join(dir, base.replace(/\.rs$/, ''));
}

function rustTargets(from, spec, ctx) {
  // `crate::` paths depend on the enclosing crate, every other path on the module folder
  const crate = spec.startsWith('crate::')
    ? remembered(ctx, `crate\0${path.posix.dirname(from)}`, () => ctx.cargoDirs.filter((d) => d === '.' || from.startsWith(`${d}/`)).sort((a, b) => b.length - a.length)[0])
    : null;
  const moduleDir = remembered(ctx, `rustdir\0${from}`, () => rustModuleDir(from));
  return remembered(ctx, `rust\0${moduleDir}\0${crate}\0${spec}`, () => rustAnswer(moduleDir, crate, spec, ctx));
}

function rustAnswer(moduleDir, crate, spec, ctx) {
  if (spec.startsWith('mod:')) {
    const name = spec.slice(4);
    const hit = firstExisting(ctx, [path.posix.join(moduleDir, `${name}.rs`), path.posix.join(moduleDir, name, 'mod.rs')]);
    return hit ? { files: [hit] } : null;
  }
  const segs = spec.split('::').filter(Boolean);
  if (!RUST_ROOTS.has(segs[0])) return { external: segs[0] };
  if (segs[0] === 'std' || segs[0] === 'core' || segs[0] === 'alloc') return null;
  let dir;
  if (segs[0] === 'crate') dir = path.posix.join(crate ?? '.', 'src');
  else dir = moduleDir;
  let i = 1;
  if (segs[0] === 'super') {
    dir = path.posix.dirname(dir);
    while (segs[i] === 'super') { dir = path.posix.dirname(dir); i++; }
  }
  let best = null;
  for (; i < segs.length; i++) {
    const hit = firstExisting(ctx, [path.posix.join(dir, `${segs[i]}.rs`), path.posix.join(dir, segs[i], 'mod.rs')]);
    if (!hit) break;
    best = hit;
    dir = path.posix.join(dir, segs[i]);
  }
  return best ? { files: [best] } : null;
}

function dartTargets(from, spec, ctx) {
  if (spec.startsWith('dart:')) return null;
  if (spec.startsWith('path:')) {
    const hit = firstExisting(ctx, [path.posix.join(path.posix.dirname(from), spec.slice('path:'.length))]);
    return hit ? { files: [hit] } : null;
  }
  const m = /^package:([^/]+)\/(.+)$/.exec(spec);
  if (!m) return null;
  // package:<this package>/x is lib/x of some pubspec root; any other package name is outside
  const hit = ctx.index.dartByLibPath().get(m[2]);
  return hit ? { files: [hit] } : { external: m[1] };
}

const SWIFT_SDK = new Set(['Foundation', 'UIKit', 'SwiftUI', 'AppKit', 'Combine', 'XCTest', 'Testing', 'Dispatch', 'Darwin', 'Glibc', 'os', 'CoreData', 'CoreGraphics', 'CoreFoundation', 'Observation', 'Swift']);

function swiftTargets(_from, spec, ctx) {
  // a SwiftPM target is the folder Sources/<Module>; its files make up the module
  const files = ctx.index.swiftByModule().get(spec) ?? [];
  if (files.length) return { files };
  return SWIFT_SDK.has(spec) ? null : { external: spec };
}

const RESOLVERS = { js: jsTargets, py: pyTargets, go: goTargets, java: javaTargets, c: cTargets, rust: rustTargets, dart: dartTargets, swift: swiftTargets };

/**
 * Resolve one specifier to repo files or an outside package: by the hand-written resolver when the
 * language has one, otherwise by its pack's rule.
 * @returns {{files: string[]}|{external: string}|null} null when it is the standard library or unresolvable
 */
export function resolve(lang, from, spec, ctx) {
  if (RESOLVERS[lang]) return RESOLVERS[lang](from, spec, ctx) ?? null;
  const rule = packOf(lang)?.resolve;
  return rule ? resolveByRule(rule, from, spec, ctx) : null;
}

/** Declared module name → files, per language, from the facts' `modules`. */
function moduleIndex(facts) {
  const byLang = new Map();
  for (const { path: file, lang, modules = [] } of facts) {
    if (!byLang.has(lang)) byLang.set(lang, new Map());
    const m = byLang.get(lang);
    for (const name of modules) {
      if (!m.has(name)) m.set(name, []);
      m.get(name).push(file);
    }
  }
  return byLang;
}

const stemOf = (file) => path.posix.basename(file).replace(/\.[^.]+$/, '');

/**
 * The global usings of each C# project, from its sources and its project file. Files outside every
 * project are taken as one.
 * @returns {(file: string) => Array<{spec: string, as?: string}>}
 */
function globalUsings(facts, projects) {
  const projectOf = (file) => projects?.projectOf(file) ?? null;
  const byProject = new Map(Object.entries(projects?.usings ?? {}).map(([p, us]) => [p, [...us]]));
  for (const { path: file, globals } of facts) {
    if (!globals) continue;
    const p = projectOf(file);
    byProject.set(p, [...(byProject.get(p) ?? []), ...globals]);
  }
  return (file) => byProject.get(projectOf(file)) ?? [];
}

/** File → the type names it declares. */
function typeIndex(facts) {
  return new Map(facts.map((f) => [f.path, (f.defs ?? []).filter((d) => d.kind === 'type').map((d) => d.name)]));
}

/** A file's namespaces and every namespace enclosing them: A.B.C → A.B.C, A.B, A. */
function enclosing(modules = [], sep = '.') {
  const out = new Set();
  for (const m of modules) {
    const parts = m.split(sep);
    for (let n = parts.length; n > 0; n--) out.add(parts.slice(0, n).join(sep));
  }
  return [...out];
}

/**
 * The files a file's type names resolve to, looked up as the C# compiler does: in the innermost
 * enclosing namespace that declares the name, else in every using that brings it in. Usings that
 * bring in one name from different namespaces would not compile, or an alias settles it; each file
 * is kept and marked ambiguous.
 * @param {Array<{spec: string, files: string[]}>} reached what each using and enclosing namespace resolved to
 * @param {string[]} around the enclosing namespaces, innermost first
 * @param {Set<string>} names the names the file writes where a type stands
 * @param {string[]} attributes names written as attributes, whose class may carry the suffix they lack
 * @param {string[]} own the types the file declares, which win over any using
 * @param {{types: Map<string, string[]>, spaces: Map<string, string>, modules?: Map<string, string[]>, sep: string}} index
 * @returns {{targets: Set<string>, ambiguous: Set<string>, named: Map<string, string[]>}} named: type
 *   name → the files declaring it
 */
function typeTargets(reached, around, names, attributes, own, { types, spaces, modules, sep }) {
  const suffixed = new Map(attributes.map((a) => [`${a}Attribute`, a]));
  const targets = new Set();
  const clear = new Set();
  const byName = new Map();
  const named = new Map();
  for (const { spec, files } of reached) {
    const depth = around.indexOf(spec);
    const level = depth < 0 ? Infinity : depth;
    // a name no file declares as a namespace may still name a type, `using static A.Type`, whose
    // file stands alone; otherwise it fell back to a parent namespace and reaches only what it mentions
    const typeNamed = modules?.has(spec) ? null : spec.slice(spec.lastIndexOf(sep) + 1);
    for (const to of files) {
      if (stemOf(to) === typeNamed) {
        targets.add(to);
        clear.add(to);
        named.set(typeNamed, [to]);
        continue;
      }
      for (const t of types.get(to) ?? []) {
        if (!names.has(t) && !suffixed.has(t)) continue;
        if (!byName.has(t)) byName.set(t, []);
        byName.get(t).push({ to, level });
      }
    }
  }
  // `[Foo]` is Foo where there is one, else FooAttribute
  for (const [long, short] of suffixed) if (!names.has(long) && (byName.has(short) || own.includes(short))) byName.delete(long);
  const ambiguous = new Set();
  for (const [name, found] of byName) {
    const best = Math.min(...found.map((f) => f.level));
    if (best === Infinity && own.includes(name)) continue;
    const chosen = found.filter((f) => f.level === best);
    named.set(name, chosen.map((f) => f.to));
    // parts of one partial type, or one file reached twice, share a namespace
    const torn = best === Infinity && new Set(chosen.map((f) => spaces.get(f.to))).size > 1;
    for (const { to } of chosen) {
      targets.add(to);
      (torn ? ambiguous : clear).add(to);
    }
  }
  for (const to of clear) ambiguous.delete(to);
  return { targets, ambiguous, named };
}

/** Of files declaring one full name in different modules of a build, the nearest by folder. */
const nearest = (from, files) => {
  const depths = files.map((f) => sharedDepth(from, f));
  return files.filter((_, i) => depths[i] === Math.max(...depths)).slice(0, 1);
};

/**
 * What a Java file's names mean where no import says so, in the order the language looks them up: a
 * type of the file or of a single import is settled, then the package, then the wildcard imports.
 * @param {import('./facts.mjs').Fact} fact
 * @param {{modules?: Map<string, string[]>}} ctx modules: package → its files
 * @param {Map<string, string[]>} types file → the types it declares
 * @returns {{names: Map<string, string[]>, specs: Map<string, {files: string[]}>}} names: type name →
 *   file; specs: the wildcard imports that name a package of the repo, with the files they bring in
 */
function packageTargets({ path: from, imports, modules = [], defs, refs = [], typeRefs }, { modules: packages }, types) {
  const lastOf = (spec) => spec.slice(spec.lastIndexOf('.') + 1);
  const settled = new Set([...defs.filter((d) => d.kind === 'type').map((d) => d.name), ...imports.map(lastOf)]);
  // a public type has the file's name; another type of the file is nested in it, and says so where it is used
  const declaring = (pkg, name) => (packages?.get(pkg) ?? []).filter((f) => f !== from && (stemOf(f) === name || !f.endsWith('.java')) && types.get(f)?.includes(name));
  const wild = imports.filter((s) => s.endsWith('.*')).map((s) => s.slice(0, -2)).filter((p) => packages?.has(p));
  const names = new Map();
  const specs = new Map(wild.map((p) => [`${p}.*`, { files: [] }]));
  for (const name of new Set(typeRefs ?? refs)) {
    if (settled.has(name)) continue;
    for (const pkg of [...modules, ...wild]) {
      const found = declaring(pkg, name);
      if (!found.length) continue;
      names.set(name, nearest(from, found));
      specs.get(`${pkg}.*`)?.files.push(...names.get(name));
      break;
    }
  }
  return { names, specs };
}

/**
 * Links between the parts of one partial type: the compiler merges declarations of one name and
 * type parameter count in one namespace, so a member one part declares is used from another. A
 * part links to another when it mentions a member only that one declares; the match is by name.
 * @param {import('./facts.mjs').Fact[]} facts
 * @param {Map<string, string>} spaces file → its namespaces, joined
 * @returns {Array<[string, string]>} from, to
 */
function partialLinks(facts, spaces) {
  const groups = new Map();
  for (const f of facts) {
    for (const d of f.defs ?? []) {
      if (!d.partial) continue;
      const key = `${spaces.get(f.path)}\0${d.name}\0${d.arity}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ file: f.path, members: new Set(d.members), refs: new Set(f.refs) });
    }
  }
  const out = [];
  for (const parts of groups.values()) {
    for (const a of parts) {
      for (const b of parts) {
        if (a.file !== b.file && [...b.members].some((m) => a.refs.has(m) && !a.members.has(m))) out.push([a.file, b.file]);
      }
    }
  }
  return out;
}

// <user-list> renders UserList, so case and dashes do not tell tags apart
const tagKey = (tag) => tag.toLowerCase().replace(/[-_]/g, '');

/** Component tag key → defining files, from the facts' `tags`. */
function tagIndex(facts) {
  const index = new Map();
  for (const { path: file, tags = [] } of facts) {
    for (const t of tags) {
      const k = tagKey(t);
      if (!index.has(k)) index.set(k, []);
      index.get(k).includes(file) || index.get(k).push(file);
    }
  }
  return index;
}

const sharedDepth = (a, b) => {
  const x = path.posix.dirname(a).split('/');
  const y = path.posix.dirname(b).split('/');
  let n = 0;
  while (n < x.length && x[n] === y[n]) n++;
  return n;
};

/**
 * Whether a file lies under the subpath an unresolved package specifier names: an alias such as
 * `@org/ui/app/actions` still says where in the repo it points, while a bare `bits-ui` says nothing.
 */
function underSubpath(file, spec) {
  const parts = spec.split('/');
  const sub = parts.slice(spec.startsWith('@') ? 2 : 1).join('/').replace(/\.[^./]+$/, '');
  if (!sub) return false;
  const stem = file.replace(/\.[^./]+$/, '');
  const tail = (p) => p === sub || p.endsWith(`/${sub}`);
  return tail(stem) || tail(path.posix.dirname(file));
}

/**
 * Files a used tag renders: of same-named components, the one the file imports, else the nearest by folder.
 * @returns {string[]} empty when no component has the name, or the one the file imports already has an edge
 */
function templateTargets(from, tag, index, imported) {
  const candidates = (index.get(tagKey(tag)) ?? []).filter((f) => f !== from);
  if (!candidates.length || candidates.some((f) => imported.has(f))) return [];
  const depths = candidates.map((f) => sharedDepth(from, f));
  const best = Math.max(...depths);
  return candidates.filter((_, i) => depths[i] === best);
}

/**
 * Build the file-level graph from extracted facts: import edges, and template edges from a used
 * component tag to the file that defines it where no import already joins the two.
 * @param {{facts: import('./facts.mjs').Fact[], extractors: Record<string, string>}} extraction from extractFacts()
 * @param {ReturnType<typeof makeContext>} ctx
 * @param {{env?: Record<string, string>, packs?: import('./pack-scope.mjs').Pack[], detail?: boolean}} [opts] env: values for the environment variables
 *   integration keys name; packs: those the facts were read by; detail: with `taken`, the calls taken for a state's, by which rows of
 *   which pack, and `calls`, what the calls the facts list are of
 * @returns {{files: string[], edges: Array<{from: string, to: string, kind: 'import'|'template'|'partial', ambiguous?: true, via?: string[]}>, externals: Record<string, string[]>, langs: Record<string, number>, extractors: Record<string, string>}}
 *   `partial` joins parts of one C# partial type; `ambiguous` marks a C# type name two usings both bring in
 */
export function buildGraph({ facts, extractors }, ctx, { env = {}, packs = BUILT_IN_PACKS, detail = false } = {}) {
  const rules = rulesFor(packs);
  const edges = new Map();
  const externals = {};
  const langs = {};
  const modules = moduleIndex(facts);
  const tags = tagIndex(facts);
  const targetsOf = new Map();
  const add = (from, to, kind) => {
    const key = `${from}\0${to}`;
    if (to === from || edges.has(key)) return;
    edges.set(key, { from, to, kind });
    if (!targetsOf.has(from)) targetsOf.set(from, new Set());
    targetsOf.get(from).add(to);
  };
  const users = new Map();
  const ctxByLang = new Map();
  const langCtxOf = (lang) => {
    if (!ctxByLang.has(lang)) ctxByLang.set(lang, { ...ctx, modules: modules.get(lang) });
    return ctxByLang.get(lang);
  };
  const types = typeIndex(facts);
  const spaces = new Map(facts.map((f) => [f.path, (f.modules ?? []).join(',')]));
  // a file outside every project, or a target outside every project, is not limited
  const sees = (from, to) => {
    const own = ctx.projects?.projectOf(from);
    const theirs = own && ctx.projects.projectOf(to);
    return !theirs || ctx.projects.sees(own).has(theirs);
  };
  /** Whether some project holds both files, as the program one is registered in for the other. */
  const together = (a, b) => {
    const [one, other] = [a, b].map((f) => ctx.projects?.projectOf(f));
    if (!one || !other) return true;
    return Object.keys(ctx.projects.refs).some((p) => ctx.projects.sees(p).has(one) && ctx.projects.sees(p).has(other));
  };
  // the barrel pass asks again about specifiers this loop resolves; resolving costs most of the build.
  // Keyed file → spec → files: a joined string key would be built and hashed anew on every ask
  const resolvedSpecs = new Map();
  // file → type name → its file, where the language finds types without an import
  const unimported = new Map();
  const globalsOf = globalUsings(facts, ctx.projects);
  for (const fact of facts) {
    const { path: from, lang, imports } = fact;
    langs[lang] = (langs[lang] ?? 0) + 1;
    const langCtx = langCtxOf(lang);
    const how = narrowed(fact);
    const narrow = how === 'types';
    const sep = narrow ? packOf(lang).resolve.sep : null;
    const around = narrow ? enclosing(fact.modules, sep) : [];
    const specs = narrow ? [...imports, ...around] : imports;
    const reached = [];
    const answers = new Map();
    resolvedSpecs.set(from, answers);
    const declared = how === 'package' ? packageTargets(fact, langCtx, types) : null;
    if (declared) unimported.set(from, declared.names);
    for (const spec of specs) {
      const r = declared?.specs.get(spec) ?? resolve(lang, from, spec, langCtx);
      answers.set(spec, r?.files ?? []);
      if (!r) continue;
      if (r.external) {
        // an enclosing namespace was not written by the file, so it names no package the file uses
        if (!narrow || imports.includes(spec)) {
          if (!users.has(r.external)) users.set(r.external, new Set());
          users.get(r.external).add(from);
        }
        continue;
      }
      if (narrow) reached.push({ spec, files: r.files.filter((to) => sees(from, to)) });
      else for (const to of r.files) add(from, to, 'import');
    }
    if (declared) for (const to of new Set([...declared.names.values()].flat())) add(from, to, 'import');
    if (narrow) {
      const names = new Set(fact.typeRefs ?? fact.refs);
      for (const { spec, as } of globalsOf(from)) {
        // an alias names a type, whose file it reaches where it is used; any other names a namespace
        if (as ? !names.has(as) : !langCtx.modules?.has(spec) || specs.includes(spec)) continue;
        reached.push({ spec, files: (resolve(lang, from, spec, langCtx)?.files ?? []).filter((to) => sees(from, to)) });
      }
      const { targets, ambiguous, named } = typeTargets(reached, around, names, fact.attributes ?? [], types.get(from) ?? [], { types, spaces, modules: langCtx.modules, sep });
      unimported.set(from, named);
      for (const to of targets) {
        add(from, to, 'import');
        const edge = edges.get(`${from}\0${to}`);
        if (edge && ambiguous.has(to)) edge.ambiguous = true;
      }
    }
  }
  for (const [from, to] of partialLinks(facts, spaces)) add(from, to, 'partial');
  for (const { path: from, lang, uses = [], binds = {} } of facts) {
    if (!uses.length) continue;
    const imported = new Set(targetsOf.get(from));
    const bound = new Map(Object.entries(binds).map(([name, spec]) => [tagKey(name), spec]));
    const langCtx = langCtxOf(lang);
    for (const tag of uses) {
      const spec = bound.get(tagKey(tag));
      let targets;
      if (spec === undefined) targets = templateTargets(from, tag, tags, imported);
      else if (resolve(lang, from, spec, langCtx)?.files?.length) targets = []; // its import edge already joins them
      else targets = (tags.get(tagKey(tag)) ?? []).filter((f) => f !== from && underSubpath(f, spec));
      for (const to of targets) add(from, to, 'template');
    }
  }
  for (const [name, set] of users) externals[name] = [...set];
  const filesOf = (fact, spec) => resolvedSpecs.get(fact.path)?.get(spec)
    ?? resolve(fact.lang, fact.path, spec, langCtxOf(fact.lang))?.files ?? [];
  const barrels = barrelsOf(facts, filesOf);
  for (const e of edges.values()) {
    const via = barrels.via(e.from, e.to);
    if (via) e.via = via;
  }
  const barrelTargets = Object.fromEntries([...barrels.files].map((b) => [b, barrels.everything(b)]));
  return {
    files: facts.map((f) => f.path), edges: [...edges.values()], externals, langs, extractors, barrels: barrelTargets,
    projects: ctx.projects?.refs ?? {}, ...integrationOf(facts, filesOf, env, typeFinder(facts, types, filesOf, unimported, { modules, sees }), declarationFinder(facts, filesOf), { packaged: packagedNames(facts, filesOf), together, projectOf: (file) => ctx.projects?.projectOf(file) ?? null, rules, detail, origins: originsOf(facts, filesOf, ctx.packages, rules), sameApp: appFinder(new Set([...ctx.packageFolders.keys(), ...ctx.applicationFolders]), targetsOf),
      sees, extensions: extensionFinder(facts, { sees, usedBy: (f) => [...f.imports, ...enclosing(f.modules), ...globalsOf(f.path).filter((g) => !g.as).map((g) => g.spec)] }) }),
  };
}

// --- Integration links ---

/** Where what is called comes from, across the files; a library's own source in the repository counts as the library. */
function originsOf(facts, filesOf, packages, rules) {
  const { isLibrary } = rules;
  const own = [...packages ?? []].filter(([name]) => isLibrary(name)).map(([name, { dir }]) => ({ name, dir: `${dir}/` }));
  return originFinder(facts, declarationFinder(facts, (fact, spec) => (isLibrary(spec) ? [] : filesOf(fact, spec))), (file) => own.find((p) => file.startsWith(p.dir))?.name ?? null, rules);
}

/**
 * Whether two files may run in one app: their nearest package.json, or application of a workspace, is one, or some
 * package reaches both by imports. A package.json alone is no border — an app may hold several and import across them.
 * @param {Set<string>} folders folder of each package.json and of each application
 * @param {Map<string, Set<string>>} targetsOf file → the files it imports
 * @returns {(a: string, b: string) => boolean}
 */
function appFinder(folders, targetsOf) {
  const homes = new Map();
  const homeOf = (dir) => {
    if (!homes.has(dir)) homes.set(dir, dir === '' || folders.has(dir) ? dir : homeOf(dirOf(dir)));
    return homes.get(dir);
  };
  let users; // package → the packages that import it, built when two packages are first compared
  const usersOf = () => {
    users = new Map();
    for (const [from, targets] of targetsOf) for (const to of targets) {
      const [user, used] = [homeOf(dirOf(from)), homeOf(dirOf(to))];
      if (user === used) continue;
      if (!users.has(used)) users.set(used, new Set());
      users.get(used).add(user);
    }
    return users;
  };
  const above = new Map();
  /** A package and every package that reaches it. */
  const reaching = (home) => {
    if (!above.has(home)) {
      const all = new Set([home]);
      for (const h of all) for (const user of (users ?? usersOf()).get(h) ?? []) all.add(user);
      above.set(home, all);
    }
    return above.get(home);
  };
  return (a, b) => {
    const [one, other] = [a, b].map((f) => homeOf(dirOf(f)));
    return one === other || [...reaching(one)].some((h) => reaching(other).has(h));
  };
}

/**
 * What a type name written in a file means, by the lookup its import edges are drawn by: a type of
 * the file, an import, then what the package and the wildcard imports bring in.
 * @param {Map<string, string[]>} types file → the types it declares
 * @param {Map<string, Map<string, string[]>>} unimported file → type name → its file (packageTargets,
 *   typeTargets)
 * @param {{modules: Map<string, Map<string, string[]>>, sees: (from: string, to: string) => boolean}} spaces
 *   language → declared namespace → its files; and whether the project of one file reaches another's
 * @returns {(file: string, ref: string) => {file: string, name: string, files?: string[]}|null} null outside
 *   the repo; files: all that declare the name, for C#, where types of one name differ by type parameters
 */
function typeFinder(facts, types, filesOf, unimported, { modules, sees }) {
  const byPath = new Map(facts.map((f) => [f.path, f]));
  /** The files a name written with its namespace means: whole, or from a namespace around the file on. */
  const qualified = (file, ref) => {
    const at = ref.lastIndexOf('.');
    if (at < 0) return [];
    const fact = byPath.get(file);
    for (const around of [...enclosing(fact.modules), null]) {
      const space = around === null ? ref.slice(0, at) : `${around}.${ref.slice(0, at)}`;
      const files = (modules.get(fact.lang)?.get(space) ?? []).filter((f) => types.get(f).includes(ref.slice(at + 1)) && sees(file, f));
      if (files.length) return files;
    }
    return [];
  };
  const importsOf = new Map();
  const importFor = (file, name) => {
    if (!importsOf.has(file)) importsOf.set(file, new Map(byPath.get(file).imports.map((s) => [s.slice(s.lastIndexOf('.') + 1), s])));
    return importsOf.get(file).get(name);
  };
  return (file, ref) => {
    // `Outer.Inner`: the outer type is what the file names, and the inner one lives in its file
    const [head] = ref.split('.');
    const name = ref.slice(ref.lastIndexOf('.') + 1);
    const spelled = narrowOf(file) === 'types' ? qualified(file, ref) : [];
    if (spelled.length) return { file: spelled[0], name, files: spelled };
    const own = types.get(file).includes(head) ? [file] : [];
    // an import of a namespace names no type, and what is written before a name may be a namespace
    if (narrowOf(file) === 'types') {
      const reached = unimported.get(file);
      const files = [...own, ...(reached?.get(head) ?? (own.length ? [] : reached?.get(name)) ?? [])];
      return files.length ? { file: files[0], name, files } : null;
    }
    if (own.length) return { file, name };
    const spec = importFor(file, head);
    const to = (spec === undefined ? unimported.get(file)?.get(head) : filesOf(byPath.get(file), spec))?.[0];
    return to ? { file: to, name } : null;
  };
}

/**
 * What tells a type of a package from every other. Java writes its whole name in the import; one that
 * comes by a wildcard may be of any package. C# names no package, so the type's own name stands, with
 * the count of its type parameters.
 * @returns {(file: string, ref: string) => string|null} for a name typeFinder finds no file for
 */
function packagedNames(facts, filesOf) {
  const byPath = new Map(facts.map((f) => [f.path, f]));
  return (file, ref) => {
    const fact = byPath.get(file);
    if (fact.lang === 'js') return null;
    if (narrowOf(file) === 'types') return ref.slice(ref.lastIndexOf('.') + 1);
    const [head, ...rest] = ref.split('.');
    const spec = fact.imports.find((s) => s.endsWith(`.${head}`));
    return spec && !filesOf(fact, spec).length ? [spec, ...rest].join('.') : null;
  };
}

/**
 * The joins between files that no import makes — a call and the route serving it, a file and the
 * class it is handed, and so on — kept apart from `edges`, which every view reads as dependencies.
 * @returns {{links: Array<{from: string, to: string, kind: string, key: string, conf: string, lines: [number, number], ambiguous?: true, by?: string}>,
 *   coverage: Record<string, {complete: boolean, gaps: object[]}>, unresolved: Array<{file: string, line: number, kind: string, why: string, key?: string, of?: string}>,
 *   unheard: Array<{file: string, line: number, key: string}>, written: number, unasked: Array<{file: string, line: number, name: string}>}} an injected type not found has its name in
 *   `key` and its file in `of`; by: the pack of this machine that found a link; unsure counts the calls that may be of a library; unheard lists the state writes no read was found for, of `written` keys asked about; unasked lists the registered classes no file was found to ask for
 */
function integrationOf(facts, filesOf, env, typeOf, declared, { rules, detail, packaged, together, projectOf, origins, sameApp, sees, extensions }) {
  const read = withConstants(facts, typeOf);
  const { points: named, unsure } = globalNames(read, filesOf, [controllerRoutes(read, typeOf), endpointRoutes(read, typeOf, sees)], declared, extensions, origins, rules);
  const points = withSchemas(named, projectOf);
  const unread = facts.filter((f) => f.extractor === 'regex')
    .map((f) => ({ file: f.path, kinds: pointKinds(grammarOf(f.path)) }))
    .filter((u) => u.kinds.length);
  const r = link(points, { env, unread, unsure, sameApp });
  const diUnread = facts.filter((f) => f.extractor === 'regex' && diPackOf(grammarOf(f.path))).map((f) => f.path);
  /** The pack of this machine a link was found by. */
  const byLocal = (l) => {
    const by = l.kind === 'state' && [l.from, l.to].map((p) => rules.rowOf.get(p.rule).library).find((library) => library.local)?.name;
    return by ? { by } : {};
  };
  const inTests = (file) => Boolean(diPackOf(grammarOf(file))?.tests?.test(file));
  const isJs = new Map(facts.map((f) => [f.path, f.lang === 'js']));
  const declaredType = (file, ref) => { const at = declared(file, ref); return at && !('outside' in at) ? at : null; };
  const di = pairInjections(facts.filter((f) => f.di || f.values).map((f) => ({ file: f.path, space: (f.modules ?? []).join(','), types: [], wants: [], gives: [], ...f.di, values: f.values })), (file, ref) => (isJs.get(file) ? declaredType : typeOf)(file, ref), {
    declared, packaged, together, unread: diUnread, reaches: (from, to) => inTests(from) || !inTests(to),
  });
  return {
    links: [...r.links, ...di.links].map((l) => ({
      from: l.from.file, to: l.to.file, kind: l.kind, key: l.key, conf: l.conf, lines: [l.from.line, l.to.line], ...(l.ambiguous && { ambiguous: true }), ...byLocal(l),
    })),
    coverage: { ...r.coverage, [DI_KIND]: di.coverage },
    unresolved: [
      ...r.unresolved.map((u) => ({ file: u.point.file, line: u.point.line, kind: u.point.kind, why: u.why, ...(u.point.kind === 'state' && { role: u.point.role }) })),
      ...di.unresolved.map(({ point, why }) => ({ ...point, why })),
    ],
    unheard: r.unheard.map(({ point: { file, line }, key }) => ({ file, line, key })),
    written: r.written,
    unsure,
    unasked: di.unasked,
    ...(detail && {
      taken: points.filter((p) => p.kind === 'state').map(({ file, line, role, rule }) => { const { at, library } = rules.rowOf.get(rule); return { file, line, role, pack: library.name, at }; }),
      calls: facts.flatMap((f) => (f.calls ?? []).flatMap(({ of, as, line }) => { const got = origins.of(f.path, of); return got?.spec ? [{ file: f.path, line, ...(as && { as }), ...got }] : []; })),
    }),
  };
}

/**
 * Whether the text of a key may be a URL: it has a slash, and nothing a selector or, before the slash, a
 * sentence is written with. One followed in vain has no text left; it was held against this when it was read.
 */
const urlLike = (parts) => {
  if (!parts.some((p) => 'lit' in p)) return true;
  const text = parts.map((p) => p.lit ?? '').join('').replace(/[?#][^]*$/, '');
  return /^[^\s/]*\//.test(text) && !/["'[\]<>]/.test(text);
};

/** Whether an expression not followed says some text and no slash in it: nothing of it looks like a path. */
const noPath = (e) => { const text = (e?.tmpl ?? []).filter((x) => typeof x === 'string'); return text.length > 0 && !text.some((x) => x.includes('/')); };

/** Kinds whose key is a name, no path. */
const NAMED_ONLY = new Set(['event', 'rpc']);

/** A point for every key its expression may be, after what its parts already say. */
function spelled({ key, maybe, ...p }, { keys, several, wrapped, none }) {
  if (none || (maybe && !keys)) return [];
  // `x.get(KEY)` may be any map, and one prefix cannot be two
  if (maybe && p.kind === 'http' && !keys.some(([url]) => [url].flat().some((c) => typeof c === 'string' && c.includes('/')))) return [];
  if (keys?.length > 1 && p.id) return spelled({ ...p, key }, {});
  if (!keys) return [{ ...p, ...(noPath(key) && { noPath: true }), parts: [...p.parts, { ref: 'expr', name: '?' }] }];
  const inCell = p.compare === 'cells';
  const partOf = (c) => (typeof c === 'string' ? { lit: inCell ? c.replaceAll('/', INNER) : c } : c?.object ? { param: '{}' } : c?.id ? { param: 'id' } : c ?? { param: '?' });
  return keys.map((cells) => ({
    ...p, ...((several || wrapped) && { conf: 'inferred' }),
    parts: [...p.parts, ...cells.flatMap((c, i) => [...(i || p.parts.length ? [{ lit: '/' }] : []), ...(Array.isArray(c) ? c : [c]).map(partOf)])],
  }));
}

/**
 * Every point with its file, its names made repository-wide: a prefix a file defines is
 * `file#name`; a name it uses is its own file's prefix, else the one its declaration is, else — where
 * nothing says what declares it — the one its import reaches, or the only prefix of that name anywhere.
 * @param {Array<ReturnType<typeof controllerRoutes>>} byClass routes whose prefix goes by classes: the actions of
 *   a controller, and endpoints
 * @param {ReturnType<typeof declarationFinder>} declared
 * @param {ReturnType<typeof extensionFinder>} extensions
 * @param {ReturnType<typeof originFinder>} origins
 * @param {import('./pack-rows.mjs').Rules} rules
 * @returns {{points: import('./link.mjs').Point[], unsure: import('./link.mjs').Unsure[]}}
 */
function globalNames(facts, filesOf, byClass, declared, extensions, origins, rules) {
  const { rowOf } = rules;
  const routed = (file, p) => { for (const of of byClass) { const whole = of(file, p); if (whole) return whole; } return null; };
  const owners = new Map();
  for (const f of facts) {
    for (const p of f.points ?? []) {
      if (!p.id) continue;
      if (!owners.has(p.id)) owners.set(p.id, new Set());
      owners.get(p.id).add(f.path);
    }
  }
  const at = (file, name) => `${file}#${name}`;
  const values = new Map(facts.filter((f) => f.values).map((f) => [f.path, f.values]));
  const { wordOf, keyOf, actionOf, urlOf, methodOf, methodsOf } = keyReader(values, declared, rules);
  const readerOf = (p) => (NAMED_ONLY.has(p.kind) ? wordOf : p.kind !== 'state' ? urlOf : p.compare === 'action' ? actionOf : (file, e) => keyOf(file, e, rowOf.get(p.rule)?.optionsKey));
  /** A point for every method its options may name. */
  const verbed = (file, { methodKey, ...p }) => {
    const methods = methodsOf(file, methodKey);
    return methods.map((method) => ({ ...p, method, ...((methods.length > 1 || method === '*') && { conf: 'inferred' }) }));
  };
  const wrappers = Map.groupBy(facts.flatMap((f) => (f.points ?? []).filter((p) => p.wraps).map((p) => ({ p, id: at(f.path, p.wraps.fn) }))), (w) => w.id);
  const passers = Map.groupBy(facts.flatMap((f) => (f.handed ?? []).filter((h) => h.wraps).map((h) => ({ h, file: f.path, id: at(f.path, h.wraps.fn) }))), (w) => w.id);
  /** The requests a call of a function makes, through the functions it hands its arguments on to; `met` those on the way. */
  const requestsOf = (to, call, met = []) => {
    const def = declared(call.file, to);
    const id = def && !('outside' in def) ? at(def.file, def.name) : null;
    if (!id || met.includes(id)) return [];
    const own = (wrappers.get(id) ?? []).flatMap(({ p: { wraps, key: _, maybe: __, methodKey: ___, ...p } }) => {
      const method = (wraps.method && methodOf(def.file, wraps.method, call)) || (typeof wraps.method === 'object' ? 'GET' : p.method);
      return spelled({ ...p, method, parts: [], conf: 'inferred' }, urlOf(def.file, wraps.url, call));
    });
    return [...own, ...(passers.get(id) ?? []).flatMap(({ h, file }) => requestsOf(h.to, { file, args: h.wraps.args, within: call }, [...met, id]))];
  };
  /** The requests a file makes through functions of the repository, each once though such a function may repeat it. */
  const sentThrough = (f) => (f.handed ?? []).map(({ to, args, line }) => {
    const sent = requestsOf(to, { file: f.path, args }).map((p) => ({ ...p, line }));
    return { to, line, points: [...new Map(sent.map((p) => [JSON.stringify(p), { ...p, file: f.path }])).values()] };
  }).filter((h) => h.points.length);
  const mountedAt = new Map(facts.flatMap((f) => (f.points ?? []).map((p) => [p, extensions(f, p)]).filter(([, routers]) => routers)));
  const routers = new Set([...mountedAt.values()].flat().map(({ file, id }) => at(file, id)));
  // an extension method nothing calls is no router: what it is called on is as unknown as any other name
  const inFile = (file, name) => (owners.get(name)?.has(file) && (!name.endsWith('()') || routers.has(at(file, name))) ? at(file, name) : null);
  const usedBy = (f) => (name) => {
    const own = inFile(f.path, name);
    if (own) return own;
    const js = f.lang === 'js';
    const decl = js ? declared(f.path, name) : null;
    if (decl && !('outside' in decl)) return inFile(decl.file, decl.name);
    const [head, ...rest] = js ? name.split('.') : [name];
    const spec = f.binds?.[head];
    if (spec === undefined) return null;
    const orig = js ? f.renames?.[head] ?? head : head;
    const meant = [...(orig === '*' ? [] : [orig === 'default' ? head : orig]), ...rest].join('.');
    for (const to of filesOf(f, spec)) { const found = inFile(to, meant); if (found) return found; }
    const all = owners.get(meant);
    return all?.size === 1 ? at([...all][0], meant) : null;
  };
  const unsure = unsureCounter();
  /** Calls whose origin nothing says, each with the points it makes if its key is one of the library's; `quiet` a function of the repository that may send it on. */
  const doubtful = [];
  /** The points of a key, as far as what is called is of the library of its rule. */
  const ofLibrary = (file, { origin, ...p }) => {
    const row = rowOf.get(p.rule);
    const from = origins.of(file, origin.of);
    const isOf = (q) => verdictOf(rowOf.get(q.rule).library, from, origin.call, rules);
    const says = isOf(p);
    const instead = says === 'yes' ? undefined : origin.or?.find((q) => isOf(q) === 'yes');
    if (instead) return origin.or.filter((q) => q.rule === instead.rule).map(compared).flatMap((q) => (q.key ? spelled(q, readerOf(q)(file, q.key)) : [q]));
    const read = p.key ? readerOf(p)(file, p.key) : null;
    const made = () => (read ? spelled(p, read) : [p]);
    const quiet = says === 'no' && Boolean(from.here);
    if (says === 'yes' || (says === 'unknown' && row.library.distinct) || (sends(row) && read?.made)) return made();
    if ((says === 'unknown' || (quiet && sends(row))) && !read?.none) doubtful.push({ quiet, call: origin.call, library: row.library, points: (read && !read.keys ? [] : made()).map((q) => ({ ...q, file })), file, line: p.line });
    return [];
  };
  /** A point with how its key is compared, which its rule says: the cached facts hold the rule alone. */
  const compared = (p) => { const compare = rowOf.get(p.rule)?.compare; return compare ? { ...p, compare } : p; };
  const points = facts.flatMap((f) => {
    const use = usedBy(f);
    const nameOf = (name) => use(name) ?? name;
    const sent = sentThrough(f);
    // `api.get('/x')` of a whole module is its function `get`, no verb of a client
    const followed = (p) => p.rule === CLIENT_CALL && sent.some((h) => h.line === p.line && h.to.startsWith(`${p.base}.`));
    return [...sent.flatMap((h) => h.points), ...(f.points ?? []).filter((p) => !followed(p)).map(compared).flatMap((p) => (p.methodKey ? verbed(f.path, p) : [p])).flatMap((p) => (p.origin ? ofLibrary(f.path, p) : p.key ? spelled(p, readerOf(p)(f.path, p.key)) : [p])).flatMap((p) => {
      const whole = routed(f.path, p);
      if (whole) return whole;
      if (ON_BUILDER.has(p.rule)) {
        const base = p.base && inFile(f.path, p.base);
        const { base: _, onto: __, handed, ...own } = p;
        const q = { ...own, file: f.path, ...(p.id && { id: at(f.path, p.id) }), ...((base || handed) && { base: base ?? p.base }) };
        const onto = mountedAt.get(p);
        return onto ? onto.map(({ file, id }) => ({ ...q, onto: at(file, id), ...(onto.length > 1 && { ambiguous: true }) })) : [q];
      }
      const q = { ...p, file: f.path, ...(p.id && { id: at(f.path, p.id) }), ...(p.onto && { onto: nameOf(p.onto) }) };
      if (!p.base) return [q];
      const base = nameOf(p.base);
      if (base === p.base && p.rule === CLIENT_CALL) {
        if (!urlLike(p.parts) || p.noPath) return [];
        const from = f.lang === 'js' ? origins.named(f.path, p.base) : null;
        if (from?.builtin) return [];
        if (from?.spec && !HTTP_CLIENTS.test(from.spec)) {
          unsure.add({ kind: 'http', library: 'http', call: `${p.base}.${p.method.toLowerCase()}`, file: f.path, line: p.line });
          return [];
        }
      }
      // a URL is whole without a client handed in from outside; any other key needs its base
      if (base === p.base && p.kind === 'http' && f.binds?.[p.base] === undefined) {
        // with no client in sight, `x.get('key')` may be any map: only a URL-shaped string counts
        if (p.parts.every((x) => 'lit' in x) && !p.parts.some((x) => x.lit.includes('/'))) {
          // a route is no map lookup: a group handed in gives it a prefix this file does not say
          return RECEIVER_ROUTES.has(p.rule) ? [{ ...q, base }] : [];
        }
        delete q.base;
        return [{ ...q, conf: 'inferred' }];
      }
      return [{ ...q, base }];
    })];
  });
  const isKnown = knownKeys(points);
  // where nothing is of a library, a name it has as well says nothing
  const known = new Set(points.map((p) => rowOf.get(p.rule)?.library.name));
  const isUsed = new Map();
  const used = (library) => { const { name } = library; if (!isUsed.has(name)) isUsed.set(name, known.has(name) || facts.some((f) => f.lang === 'js' && usesLibrary(library, f.imports))); return isUsed.get(name); };
  for (const { points: own, quiet, library, ...at } of doubtful) {
    const meant = own.filter(isKnown);
    points.push(...meant);
    if (!meant.length && !quiet && used(library)) unsure.add({ kind: 'state', library: library.name, ...at });
  }
  return { points, unsure: unsure.list() };
}

/** Counts calls by what they may be of, each place once, with the first for an example. */
function unsureCounter() {
  const groups = new Map();
  return {
    add({ kind, library, call, file, line }) {
      const id = [kind, library, call].join('\0');
      if (!groups.has(id)) groups.set(id, { kind, library, call, file, line, places: new Set() });
      groups.get(id).places.add(`${file}:${line}`);
    },
    list: () => [...groups.values()].map(({ places, file, line, ...g }) => ({ ...g, count: places.size, file, line })),
  };
}

/**
 * Whether a state key is one that calls known to be of the library have as well: the same, or above or under it
 * where one of the two reaches all that is under its own.
 * @param {import('./link.mjs').Point[]} points
 * @returns {(p: import('./link.mjs').Point) => boolean}
 */
function knownKeys(points) {
  const textOf = (p) => (p.parts.every((x) => 'lit' in x || 'param' in x) ? p.parts.map((x) => x.lit ?? ':param').join('') : null);
  const above = (text) => [...text.matchAll(/\//g)].slice(1).map((m) => text.slice(0, m.index));
  const known = new Set();
  const under = new Set();
  const reaching = new Set();
  for (const p of points) {
    const text = p.kind === 'state' && !p.base && p.conf === 'fact' ? textOf(p) : null;
    if (!text?.includes('/')) continue;
    known.add(text);
    if (p.match === 'prefix') reaching.add(text);
    for (const t of above(text)) under.add(t);
  }
  return (p) => {
    const text = textOf(p);
    return Boolean(text?.includes('/')) && (known.has(text) || (p.match === 'prefix' && under.has(text)) || above(text).some((t) => reaching.has(t)));
  };
}

// eslint-plugin-barrel-files' rule: more exports than declarations, and more than this many exports
const BARREL_MIN_EXPORTS = 3;
/** Where a name of a package comes from: no file. */
const OUTSIDE = null;

/**
 * Barrel files — re-export hubs — and, for an import of one, the files the imported names come
 * from, followed through further barrels as knip walks a re-export chain to its definition.
 * @param {import('./facts.mjs').Fact[]} facts
 * @param {(fact: import('./facts.mjs').Fact, spec: string) => string[]} filesOf resolves a specifier written in a file
 * @returns {{files: Set<string>, everything: (barrel: string) => string[], via: (from: string, barrel: string) => string[]|null}}
 */
function barrelsOf(facts, filesOf) {
  const byPath = new Map(facts.map((f) => [f.path, f]));
  const files = new Set(facts
    .filter((f) => f.exports?.length > BARREL_MIN_EXPORTS && f.exports.length > f.defs.length)
    .map((f) => f.path));
  // a large monorepo imports the same barrels from thousands of files, through `export *` chains
  // many levels deep: every answer below is asked again and again, so each is kept
  // keyed a → b → answer, so no joined key is built and hashed on every ask
  const memo = (fn) => {
    const seen = new Map();
    return (a, b = '') => {
      let byB = seen.get(a);
      if (!byB) seen.set(a, (byB = new Map()));
      if (!byB.has(b)) byB.set(b, fn(a, b));
      return byB.get(b);
    };
  };
  const resolved = (path, spec) => filesOf(byPath.get(path), spec);
  const namesOf = memo((path) => {
    const f = byPath.get(path);
    // a JS module gives what it exports and keeps the rest to itself; one that exports nothing so may do it another way
    const own = f.lang === 'js' && f.exports.length ? [] : f.defs;
    return new Set([...own, ...f.exports].map((d) => d.name));
  });

  // everything a barrel passes on, through nested barrels; a cycle contributes nothing more
  const everything = memo((file) => {
    if (!files.has(file)) return [file];
    const out = new Set();
    const stack = [file];
    const seen = new Set(stack);
    while (stack.length) {
      const f = byPath.get(stack.pop());
      for (const e of f.exports) {
        if (!e.from) continue;
        for (const t of resolved(f.path, e.from)) {
          if (seen.has(t)) continue;
          seen.add(t);
          if (files.has(t)) stack.push(t);
          else out.add(t);
        }
      }
    }
    return [...out];
  });
  // a barrel's exports by name and the files its `export *` lines reach, read once per barrel:
  // every name asked of it would otherwise scan all its exports again
  const shapeOf = memo((file) => {
    const f = byPath.get(file);
    const byName = Map.groupBy(f.exports, (e) => e.name);
    const stars = (byName.get('*') ?? []).filter((e) => e.from).flatMap((e) => resolved(file, e.from));
    return { byName, stars };
  });
  /** Whether a file has a name to give: its own, or one of a file it passes everything of on, however small it is. */
  const gives = memo((file, name) => givesFrom(file, name, new Set()));
  const givesFrom = (file, name, seen) => {
    if (seen.has(file) || !byPath.has(file)) return false;
    seen.add(file);
    return namesOf(file).has(name) || shapeOf(file).stars.some((t) => givesFrom(t, name, seen));
  };
  // the files defining `name` as `file` exports it, OUTSIDE for a package; [] when the facts cannot tell
  const origin = memo((file, name) => originFrom(file, name, new Set()));
  const originFrom = (file, name, seen) => {
    const key = `${file}\0${name}`;
    if (seen.has(key)) return [];
    seen.add(key);
    if (!files.has(file)) return [file];
    const { byName, stars } = shapeOf(file);
    const named = byName.get(name) ?? [];
    if (named.some((e) => !e.from)) return [file];
    if (named.length) {
      return named.flatMap((e) => {
        const files = resolved(file, e.from);
        if (!files.length) return OWN_MODULE.test(e.from) ? [] : [OUTSIDE];
        return files.flatMap((t) => (e.orig === '*' ? [t] : originFrom(t, e.orig ?? name, seen)));
      });
    }
    return stars.filter((t) => byPath.has(t) && (files.has(t) || gives(t, name))).flatMap((t) => originFrom(t, name, seen));
  };

  // per importing file, the names it binds by each file their specifier reaches: asked once per edge
  const boundTo = memo((from) => {
    const out = new Map();
    for (const [name, spec] of Object.entries(byPath.get(from)?.binds ?? {})) {
      for (const t of new Set(resolved(from, spec))) (out.get(t) ?? out.set(t, []).get(t)).push(name);
    }
    return out;
  });

  /** Whether every import of a barrel a file has names types alone, which are gone when the program runs. */
  const onlyTypes = (from, barrel) => {
    const { imports, typeImports } = byPath.get(from);
    return Boolean(typeImports) && imports.every((s) => typeImports.includes(s) || !resolved(from, s).includes(barrel));
  };

  return {
    files,
    everything,
    /** The files the names `from` imports through `barrel` come from; null when that is all of them. */
    via(from, barrel) {
      if (!files.has(barrel)) return null;
      const names = boundTo(from).get(barrel) ?? [];
      if (!names.length && onlyTypes(from, barrel)) return [];
      // an import that binds no name — a side effect, or a name the facts cannot follow — may use anything
      const found = names.map((n) => origin(barrel, n));
      if (!names.length || found.some((r) => !r.length)) return null;
      return [...new Set(found.flat())].filter((t) => t !== OUTSIDE && t !== from);
    },
  };
}
