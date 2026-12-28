/**
 * The public repositories the measurements read, each at its pinned commit. Clones go to
 * ~/.cache/code-map-accuracy (IMPORT_ACCURACY_CACHE overrides) and are only read, never installed or run.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const CLONES = process.env.IMPORT_ACCURACY_CACHE ?? path.join(os.homedir(), '.cache', 'code-map-accuracy');

/** Something the person running a measurement has to install or fetch first. */
export class SetupError extends Error {}

/** Run git in a clone. @returns {string} what it printed */
export const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'inherit'] });

/**
 * The checkout of one repo at its commit, fetched when it is not there.
 * @param {string} name @param {{url: string, commit: string}} repo
 * @param {{fetch: boolean, tool: string}} how `fetch`: whether the network may be used; `tool`: the script that fetches it, named when it may not
 * @returns {string} the folder, with links resolved
 * @throws {SetupError} when the clone is missing and nothing may be fetched
 */
export function checkout(name, { url, commit }, { fetch, tool }) {
  const dir = path.join(CLONES, name);
  const cloned = fs.existsSync(path.join(dir, '.git'));
  let head = null;
  if (cloned) try { head = execFileSync('git', ['-C', dir, 'rev-parse', '--verify', '-q', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { /* nothing fetched yet */ }
  if (head !== commit) {
    if (!fetch) throw new SetupError(`the clone of ${name} at ${commit.slice(0, 12)} is not in ${CLONES}: run node shared/import-accuracy/${tool}`);
    fs.mkdirSync(dir, { recursive: true });
    if (!cloned) git(dir, 'init', '-q');
    git(dir, 'config', 'core.longpaths', 'true'); // some paths pass the 260 characters Windows allows
    git(dir, 'fetch', '-q', '--depth', '1', url, commit);
    git(dir, 'checkout', '-q', '--detach', commit);
  }
  return fs.realpathSync(dir);
}

/**
 * The tracked files of a clone, without links and submodules. Told by the mode git holds: a system that
 * cannot make links checks one out as a text file, and there the disk would call it a source.
 * @param {string} root @returns {string[]} paths from the root
 */
export function filesOf(root) {
  return git(root, 'ls-files', '-s', '-z').split('\0').filter((l) => l.startsWith('100')).map((l) => l.slice(l.indexOf('\t') + 1));
}

/** As checkout, for a script that ends there: a missing clone is printed and exits 2. */
export function checkoutOrExit(...args) {
  try { return checkout(...args); } catch (e) {
    if (!(e instanceof SetupError)) throw e;
    console.error(e.message);
    return process.exit(2);
  }
}
