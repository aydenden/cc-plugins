/**
 * Regression tests for guard-log-read.mjs — the PreToolUse hook that refuses a
 * whole-file Read of the vault's log.
 *
 * Dependency-free: node:test / node:assert only.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isLogFile, readVerdict } from './guard-log-read.mjs';

const HOOK = fileURLToPath(new URL('./guard-log-read.mjs', import.meta.url));

const vaults = [];
test.after(() => vaults.forEach((v) => fs.rmSync(v, { recursive: true, force: true })));

function makeVault() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'llm-wiki-guard-'));
  vaults.push(root);
  for (const rel of ['log.md', 'log-2026.md', 'log-2026-3.md', 'concepts/log.md', 'index.md']) {
    fs.mkdirSync(path.join(root, path.dirname(rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), '# Log\n', 'utf8');
  }
  return root;
}

/** Invoke the hook exactly as Claude Code does: payload on stdin, vault via env. */
function runHook(vault, toolInput, env = { WIKI_PATH: vault, OBSIDIAN_VAULT_PATH: vault }) {
  const base = { ...process.env };
  delete base.WIKI_PATH;
  delete base.OBSIDIAN_VAULT_PATH;
  return spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: toolInput }),
    encoding: 'utf8',
    env: { ...base, ...env },
  });
}

function decision(res) {
  assert.equal(res.status, 0);
  if (!res.stdout.trim()) return null;
  return JSON.parse(res.stdout).hookSpecificOutput;
}

// --- pure decision ---

test('isLogFile matches the live log and its rotated archives only', () => {
  for (const rel of ['log.md', 'log-2026.md', 'log-2026-5.md']) assert.equal(isLogFile(rel), true, rel);
  for (const rel of ['index.md', 'catalog.md', path.join('concepts', 'log.md'), path.join('..', 'log.md'), 'log-notes.md']) {
    assert.equal(isLogFile(rel), false, rel);
  }
});

test('readVerdict allows a bounded read and refuses an unbounded one', () => {
  assert.equal(readVerdict({ offset: 600, limit: 5 }, 'log.md'), null);
  assert.equal(readVerdict({ offset: 600 }, 'log.md'), null);
  assert.equal(readVerdict({ limit: 10 }, 'log.md'), null);
  assert.equal(readVerdict({}, 'index.md'), null);
  const reason = readVerdict({}, 'log.md');
  assert.match(reason, /grep "\^## \\\[" /);
  assert.match(reason, /wc -l/);
});

// --- hook process ---

test('denies a whole-file Read of log.md written with backslashes or forward slashes', () => {
  const vault = makeVault();
  const native = path.join(vault, 'log.md');
  for (const filePath of [native, native.split(path.sep).join('/')]) {
    const out = decision(runHook(vault, { file_path: filePath }));
    assert.equal(out?.permissionDecision, 'deny', filePath);
    assert.equal(out.hookEventName, 'PreToolUse');
    assert.match(out.permissionDecisionReason, /log\.md/);
  }
});

test('denies a whole-file Read of a rotated archive', () => {
  const vault = makeVault();
  const out = decision(runHook(vault, { file_path: path.join(vault, 'log-2026-3.md') }));
  assert.equal(out?.permissionDecision, 'deny');
});

test('allows a tail Read of log.md', () => {
  const vault = makeVault();
  assert.equal(decision(runHook(vault, { file_path: path.join(vault, 'log.md'), offset: 640, limit: 5 })), null);
});

test('allows other vault files and a log.md outside the vault root', () => {
  const vault = makeVault();
  assert.equal(decision(runHook(vault, { file_path: path.join(vault, 'index.md') })), null);
  assert.equal(decision(runHook(vault, { file_path: path.join(vault, 'concepts', 'log.md') })), null);
});

test('stays silent when no vault is configured or stdin is malformed', () => {
  const vault = makeVault();
  assert.equal(decision(runHook(vault, { file_path: path.join(vault, 'log.md') }, {})), null);
  const res = spawnSync(process.execPath, [HOOK], { input: 'not json', encoding: 'utf8' });
  assert.equal(decision(res), null);
});
