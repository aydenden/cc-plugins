#!/usr/bin/env node
/**
 * Runs the tests a change needs: those of the plugins it touches, not of the whole repository.
 *
 *   node shared/run-tests.mjs                 # areas changed since main, the working tree included
 *   node shared/run-tests.mjs --since HEAD    # areas changed since another commit
 *   node shared/run-tests.mjs code-map wf     # these areas
 *   node shared/run-tests.mjs --all           # every test: before a push
 *   --no-corpora   leave out the tests over the public repositories
 *   --list         name the test files and run none
 *   -- …           handed to `node --test`
 *
 * An area is a plugin by its folder's name, or `repo` for the tools of the repository itself.
 * Exit code: 0 all passed / 1 a test failed / 2 the arguments make no sense
 */

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MANIFEST } from './sync.mjs';

const REPO = 'repo';
const CORPUS = /-corpus\.test\.mjs$/;
/** A copy may differ whichever side changed, and telling is quick. */
const ALWAYS = 'shared/test/sync.test.mjs';
/** The tests under shared/test of the tools of the repository; the others measure code-map. */
const REPO_TESTS = /^shared\/test\/(git-command|leak-guard|leak-rules|run-tests|skill-locate|sync)\.test\.mjs$/;
/** What no test reads. */
const UNTESTED = /^(docs\/|\.claude-plugin\/|\.beads|[^/]+\.md$|\.git(ignore|attributes)$)/;

/** The area of a file; null when no area owns it. */
function areaOf(file) {
  const plugin = /^plugins\/([^/]+)\//.exec(file)?.[1];
  if (plugin) return plugin;
  if (file.startsWith('shared/import-accuracy/')) return 'code-map';
  if (file.startsWith('shared/test/')) return REPO_TESTS.test(file) ? REPO : 'code-map';
  return /^(shared|\.githooks|\.claude)\//.test(file) ? REPO : null;
}

/**
 * @param {string[]} tests every test file of the repository, relative to its root
 * @returns {string[]} the areas that have tests
 */
export const areaNames = (tests) => [...new Set(tests.map(areaOf))].sort();

/**
 * The areas a change is in: a file two plugins hold a copy of is in theirs as well, and one no area owns in all.
 * @param {string[]} files changed files, relative to the root
 * @param {string[]} tests
 * @returns {string[]}
 */
export function areasOf(files, tests) {
  const areas = new Set();
  for (const file of files) {
    if (UNTESTED.test(file)) continue;
    const area = areaOf(file);
    if (!area) return areaNames(tests);
    areas.add(area);
    for (const p of MANIFEST.find((m) => `shared/${m.file}` === file)?.plugins ?? []) areas.add(p);
  }
  return [...areas].sort();
}

/**
 * @param {string[]} areas
 * @param {string[]} tests
 * @param {{corpora?: boolean}} [opts] corpora: the tests over the public repositories too
 * @returns {string[]} the test files of these areas, in the order given
 */
export function testsOf(areas, tests, { corpora = true } = {}) {
  if (!areas.length) return [];
  return tests.filter((t) => (areas.includes(areaOf(t)) || t === ALWAYS) && (corpora || !CORPUS.test(t)));
}

// --- I/O ---

/** Git's own bash on Windows: the `bash` found first there may be the one of WSL. */
function bash(git) {
  if (process.platform !== 'win32') return 'bash';
  const own = path.resolve(git('--exec-path')[0], '../../../bin/bash.exe');
  return fs.existsSync(own) ? own : 'bash';
}

function main(argv) {
  const cut = argv.indexOf('--');
  const [args, extra] = cut < 0 ? [argv, []] : [argv.slice(0, cut), argv.slice(cut + 1)];
  const fail = (text) => { process.stderr.write(`${text}\n`); return 2; };
  const at = args.indexOf('--since');
  const since = at < 0 ? 'main' : args[at + 1];
  if (!since) return fail('--since needs a commit');
  if (at >= 0) args.splice(at, 2);
  const flags = new Set(args.filter((a) => a.startsWith('--')));
  const names = args.filter((a) => !a.startsWith('--'));
  const odd = [...flags].filter((f) => !['--all', '--no-corpora', '--list'].includes(f));
  if (odd.length) return fail(`unknown option: ${odd.join(', ')}`);

  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
  const tests = git('ls-files', '-co', '--exclude-standard', '*.test.mjs', '*.test.sh').filter((f) => fs.existsSync(path.join(root, f))).sort();
  const known = areaNames(tests);
  const wrong = names.filter((n) => !known.includes(n));
  if (wrong.length) return fail(`no tests of ${wrong.join(', ')}; there are ${known.join(', ')}`);
  const changed = () => [...git('-c', 'core.quotePath=false', 'diff', '--name-only', '--no-renames', git('merge-base', since, 'HEAD')[0]), ...git('ls-files', '-o', '--exclude-standard')];
  const areas = flags.has('--all') ? known : names.length ? names : areasOf(changed(), tests);
  const mine = testsOf(areas, tests, { corpora: !flags.has('--no-corpora') });

  const rest = known.filter((k) => !areas.includes(k));
  process.stdout.write(`areas: ${areas.join(', ') || 'none changed'}${rest.length ? ` (not run: ${rest.join(', ')})` : ''}; ${mine.length} of ${tests.length} test files\n`);
  if (flags.has('--list')) { mine.forEach((t) => process.stdout.write(`${t}\n`)); return 0; }
  const [shell, node] = [mine.filter((t) => t.endsWith('.sh')), mine.filter((t) => t.endsWith('.mjs'))];
  // no test reads the packs someone keeps on this machine for code-map
  const env = { ...process.env, CODE_MAP_PACKS_DIR: path.join(root, '.no-packs') };
  const run = (exe, a) => spawnSync(exe, a, { cwd: root, stdio: 'inherit', env }).status === 0;
  // every part runs whatever another came to
  const passed = [...(node.length ? [run(process.execPath, ['--test', ...extra, ...node])] : []), ...shell.map((f) => run(bash(git), [f]))];
  return passed.every(Boolean) ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
