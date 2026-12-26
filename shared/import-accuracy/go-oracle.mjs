/**
 * Ground truth for Go: the imports `go list` reads in each file and the package folder each one names.
 *
 * Nothing is installed, built or fetched: the network, cgo and toolchain downloads are off and the
 * module cache is an empty folder. `go list` reports imports per package, so an overlay shows it every
 * file alone in a folder of a scratch module; the repo itself is only read. The platform is fixed, so
 * the answers do not depend on the machine.
 *
 * As on the TypeScript side, a module of the repo is taken as the one its siblings import, whether or
 * not a `replace` or go.work says so. Two modules may carry one name, a test stub beside the real one:
 * a file means its own, and a file of a third module means the one nearest the repo root.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const AT_ONCE = 8;

/** The objects `go list -json` prints one after another. */
const objects = (out) => (out.trim() ? JSON.parse(`[${out.trim().replaceAll('\n}\n{', '\n},\n{')}]`) : []);
const isUnder = (dir, top) => top === '.' || dir === top || dir.startsWith(`${top}/`);

/** Run `work` on every item, a few at a time. */
async function each(items, work) {
  const left = [...items];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (left.length) await work(left.pop()); }));
}

/**
 * @param {string} root absolute repo root, symlinks resolved
 * @param {string[]} files repo-relative tracked files
 * @param {string[]} sources the .go files to answer for
 * @returns {Promise<{truth: Record<string, import('./score.mjs').Truth>, packages: Map<string, import('./score.mjs').Package>, unread: string[]}>}
 *   `unread` names the files whose imports go list did not give
 */
export async function goTruthOf(root, files, sources) {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'go-oracle-')));
  try {
    const env = {
      ...process.env, GOENV: 'off', GOFLAGS: '', GOPROXY: 'off', GOTOOLCHAIN: 'local', GOWORK: 'off', GO111MODULE: 'on',
      CGO_ENABLED: '0', GOOS: 'linux', GOARCH: 'amd64', GOMODCACHE: path.join(tmp, 'mod'),
    };
    const list = async (cwd, args) => objects((await run('go', ['list', '-e', ...args], { cwd, env, maxBuffer: 1 << 28 })).stdout);

    const alone = path.join(tmp, 'alone');
    const overlay = path.join(tmp, 'overlay.json');
    fs.mkdirSync(alone);
    fs.writeFileSync(path.join(alone, 'go.mod'), 'module alone\n');
    fs.writeFileSync(overlay, JSON.stringify({ Replace: Object.fromEntries(sources.map((f, i) => [path.join(alone, `f${i}`, 'x.go'), path.join(root, f)])) }));
    const read = ['-overlay', overlay, '-json=Dir,GoFiles,Imports'];
    const imports = new Map();
    const note = (p) => { if (p.GoFiles) imports.set(sources[Number(path.basename(p.Dir).slice(1))], p.Imports ?? []); };
    (await list(alone, [...read, './...'])).forEach(note);
    // a build constraint hides the rest from a folder listing; a file named on the command line is read regardless
    await each(sources.map((f, i) => [f, i]).filter(([f]) => !imports.has(f)), async ([, i]) => {
      try { (await list(alone, [...read, `f${i}/x.go`])).forEach(note); } catch { /* cgo is off: reported as unread */ }
    });

    const modules = files.filter((f) => path.posix.basename(f) === 'go.mod').map((f) => path.posix.dirname(f)).sort((a, b) => b.length - a.length);
    const moduleOf = (dir) => modules.find((m) => isUnder(dir, m));
    const dirsOf = new Map(modules.map((m) => [m, []]));
    for (const d of new Set(sources.map((f) => path.posix.dirname(f)))) dirsOf.get(moduleOf(d))?.push(d);
    const packages = new Map();
    const vendored = new Map(modules.map((m) => [m, new Map()]));
    // import path → folder, as the files of one module see it
    const named = new Map(modules.map((m) => [m, new Map()]));
    await each([...dirsOf].filter(([, dirs]) => dirs.length), async ([m, dirs]) => {
      const vendor = path.posix.join(m, 'vendor');
      const args = dirs.filter((d) => !isUnder(d, vendor)).map((d) => `./${path.posix.relative(m, d)}`);
      for (const p of await list(path.join(root, m), ['-find', '-json=ImportPath,Dir,GoFiles,IgnoredGoFiles', ...args])) {
        const dir = path.relative(root, p.Dir).replaceAll('\\', '/') || '.';
        const at = (names) => (names ?? []).map((n) => path.posix.join(dir, n));
        packages.set(dir, { files: at(p.GoFiles), maybe: at(p.IgnoredGoFiles) });
        named.get(m).set(p.ImportPath, dir);
      }
      for (const d of dirs.filter((x) => isUnder(x, vendor))) {
        packages.set(d, { files: sources.filter((f) => path.posix.dirname(f) === d && !f.endsWith('_test.go')), maybe: [] });
        vendored.get(m).set(path.posix.relative(vendor, d), d);
      }
    });

    const byDepth = [...modules].sort((a, b) => (a === '.' ? 0 : a.split('/').length) - (b === '.' ? 0 : b.split('/').length));
    const anywhere = (s) => byDepth.map((m) => named.get(m).get(s)).find(Boolean);
    const truth = {};
    for (const [f, specs] of imports) {
      const own = moduleOf(path.posix.dirname(f));
      truth[f] = { specs: Object.fromEntries(specs.map((s) => {
        const target = vendored.get(own)?.get(s) ?? named.get(own)?.get(s) ?? anywhere(s);
        return [s, target ? { target } : { external: true }];
      })) };
    }
    return { truth, packages, unread: sources.filter((f) => !imports.has(f)) };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
