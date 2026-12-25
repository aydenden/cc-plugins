import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../code-map.mjs', import.meta.url));
const PLUGIN = fileURLToPath(new URL('../../', import.meta.url));
const DOCS = [
  'README.md',
  'skills/code-map/SKILL.md',
  ...fs.readdirSync(path.join(PLUGIN, 'skills/code-map/references')).filter((f) => f.endsWith('.md')).map((f) => `skills/code-map/references/${f}`),
];
// flags of the other tools the docs show (git, gh, npm, node); none of them is a code-map option
const FOREIGN = new Set(['--ignore-scripts', '--json', '--name-status', '--numstat', '--others', '--exclude-standard', '--paginate', '--test', '--unshallow']);

const help = (argv) => spawnSync(process.execPath, [CLI, ...argv], { encoding: 'utf8' }).stdout;
const commands = [...help(['--help']).matchAll(/^ {2}([a-z]+) {2,}/gm)].map((m) => m[1]);
const optionsOf = new Map(commands.map((c) => [c, new Set([...help([c, '--help']).matchAll(/^ {2}(--[a-z-]+)/gm)].map((m) => m[1]))]));
const everyOption = new Set([...optionsOf.values()].flatMap((s) => [...s]));

/** Each code span and each line of a fenced block: where the docs write a command or a flag. */
function snippets(text) {
  const blocks = [...text.matchAll(/^```[^\n]*\n([\s\S]*?)^```/gm)].flatMap((m) => m[1].split('\n'));
  const prose = text.replace(/^```[^\n]*\n[\s\S]*?^```/gm, '');
  return [...blocks, ...[...prose.matchAll(/`([^`\n]+)`/g)].map((m) => m[1])];
}

/** The code-map command a snippet runs: its first word, or the word after the CLI's name. */
function commandOf(words) {
  const at = words.findIndex((w) => /^(CM|"\$CM"|\$CM|code-map|code-map\.mjs|scripts\/code-map\.mjs)$/.test(w));
  const word = at >= 0 ? words[at + 1] : words[0];
  return optionsOf.has(word) ? word : null;
}

test('every code-map flag the docs name is one the CLI lists, under the command the docs run it with', () => {
  assert.ok(commands.length > 5 && everyOption.has('--prefix'), 'the help could not be read');
  const wrong = [];
  for (const doc of DOCS) {
    for (const s of snippets(fs.readFileSync(path.join(PLUGIN, doc), 'utf8'))) {
      const words = s.split(/\s+/).filter(Boolean);
      const flags = words.map((w) => w.match(/^(--[a-z][a-z-]*)/)?.[1]).filter((f) => f && f !== '--help' && !FOREIGN.has(f));
      if (!flags.length) continue;
      const cmd = commandOf(words);
      for (const f of flags) {
        if (cmd ? !optionsOf.get(cmd).has(f) : !everyOption.has(f)) wrong.push(`${doc}: ${f}${cmd ? ` (${cmd})` : ''} in \`${s.trim()}\``);
      }
    }
  }
  assert.deepEqual(wrong, []);
});
