/**
 * Results kept between runs under a hash of everything they were worked out from. What a compiler says
 * of a pinned repository never changes, and a measurement of unchanged code gives the same numbers.
 * They are in ~/.cache/code-map-accuracy-kept (KEPT_RESULTS overrides; `off` works everything out).
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import v8 from 'node:v8';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CODE_MAP = path.join(HERE, '../../plugins/code-map');
const KEEP_DAYS = 14;
/** @returns {string} a hash telling the texts apart, and where one ends */
export const hashOf = (...texts) => texts.reduce((h, t) => h.update(t).update('\0'), createHash('sha256')).digest('hex');
/** The folder kept results are in. */
export const folderOf = (env) => env.KEPT_RESULTS ?? path.join(os.homedir(), '.cache', 'code-map-accuracy-kept');

/**
 * @template T
 * @param {string} name what is kept, the start of the file's name
 * @param {object} inputs all the result depends on, besides the version of node
 * @param {() => T|Promise<T>} work gives what v8 can write: data, maps and sets
 * @returns {Promise<T>}
 */
export async function keep(name, inputs, work, { env = process.env, dir = folderOf(env) } = {}) {
  if (env.KEPT_RESULTS === 'off') return work();
  const file = path.join(dir, `${name}-${hashOf(process.version, JSON.stringify(inputs)).slice(0, 32)}`);
  const kept = readKept(file);
  if (kept !== undefined) return kept;
  const value = await work();
  writeKept(file, value);
  return value;
}

/** A kept value, now used; undefined when it was never worked out, or cut short while it was written. */
export function readKept(file) {
  try {
    const value = v8.deserialize(fs.readFileSync(file));
    fs.utimesSync(file, new Date(), new Date());
    return value;
  } catch { return undefined; }
}

/** Keep a value, and drop those no run asked for in a while. */
export function writeKept(file, value) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  // written aside first: another process may be reading, or writing the same
  const aside = `${file}.${process.pid}`;
  fs.writeFileSync(aside, v8.serialize(value));
  // Windows does not replace a file another process holds open; that one is the same
  try { fs.renameSync(aside, file); } catch { fs.rmSync(aside, { force: true }); }
  dropOld(dir);
}

/** Results no run asked for in a while belong to code that has changed since. */
function dropOld(dir) {
  const before = Date.now() - KEEP_DAYS * 86_400_000;
  for (const f of fs.readdirSync(dir)) {
    const at = path.join(dir, f);
    if (fs.statSync(at, { throwIfNoEntry: false })?.mtimeMs < before) fs.rmSync(at, { force: true });
  }
}

/**
 * A hash of a module's text and of every file it imports by a relative path, however far.
 * @param {URL} module
 */
export function codeOf(module) {
  const texts = new Map();
  const left = [module.href];
  while (left.length) {
    const at = left.pop();
    if (texts.has(at)) continue;
    const text = fs.readFileSync(new URL(at), 'utf8');
    texts.set(at, text);
    for (const [, spec] of text.matchAll(/(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)) left.push(new URL(spec, at).href);
  }
  return hashOf(...[...texts].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, t]) => t));
}

const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');

/** What an oracle module's answers depend on besides the repository: its code and the compilers under it. */
export const oracleCode = (name) => [codeOf(new URL(name, import.meta.url)), hashOf(read(path.join(HERE, 'package-lock.json')), read(path.join(CODE_MAP, 'package-lock.json')))];

/** What code-map's answers depend on besides the repository: all its scripts but the tests, and its packages. */
export function codeMapCode() {
  const scripts = fs.readdirSync(path.join(CODE_MAP, 'scripts'), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name)).filter((f) => !/[\\/]test[\\/]/.test(f)).sort();
  return hashOf(...scripts.flatMap((f) => [path.relative(CODE_MAP, f), fs.readFileSync(f, 'utf8')]),
    read(path.join(CODE_MAP, 'package-lock.json')), read(path.join(CODE_MAP, '.claude-plugin/plugin.json')), String(fs.existsSync(path.join(CODE_MAP, 'node_modules/web-tree-sitter'))));
}
