#!/usr/bin/env node
/**
 * guard-log-read.mjs — PreToolUse hook: refuse a whole-file Read of the vault log.
 *
 * log.md only grows, so reading it whole costs more every week. Below the Read
 * tool's token ceiling the entire file lands in context; above it the call
 * returns nothing but an error. Neither is what an append or an orientation
 * needs — both want the last few entries. Wiki-schema rule 6 already says so;
 * this hook is what makes the rule hold for sessions that never loaded it.
 *
 * A Read with `offset` or `limit` passes: bounding the read is the whole point.
 * Rotated archives (`log-YYYY.md`, `log-YYYY-N.md`) are held to the same rule —
 * they are searched with Grep, not read.
 *
 * Output: a PreToolUse `deny` whose reason names the cheap alternatives, exit 0.
 * Any failure of its own (bad stdin, no vault) exits 0 silently and the Read
 * proceeds — the guard must never be the thing that breaks a session.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonical, vaultFromEnv, vaultRelative } from './vault-path.mjs';

/** The live log and its rotated archives, at the vault root only. */
const LOG_FILE_RE = /^log(-\d{4}(-\d+)?)?\.md$/;

/** Whether a vault-relative path names the log or one of its archives. */
export function isLogFile(rel) {
  return !rel.includes(path.sep) && !rel.includes('/') && LOG_FILE_RE.test(rel);
}

/**
 * Decide one Read call.
 * @param {{offset?: number, limit?: number}} toolInput the Read tool's input
 * @param {string} rel the target, relative to the vault root
 * @returns {string|null} the deny reason, or null to let the Read through
 */
export function readVerdict(toolInput, rel) {
  if (!isLogFile(rel)) return null;
  if (toolInput.offset != null || toolInput.limit != null) return null;
  return `${rel} 는 통째로 Read 하지 않는다 — append-only 라 계속 커진다. `
    + '최근 엔트리는 Bash `grep "^## \\[" "$WIKI/log.md" | tail -15`, '
    + 'append 앵커는 `wc -l` 로 줄 수를 본 뒤 Read(offset=끝-5, limit=5). '
    + '과거 이력 검색은 Grep 으로 한다.';
}

function main() {
  let payload;
  try {
    payload = JSON.parse(fs.readFileSync(0, 'utf8'));
  } catch {
    return;
  }
  const toolInput = payload?.tool_input;
  const filePath = toolInput?.file_path;
  if (typeof filePath !== 'string' || !filePath) return;

  const vault = vaultFromEnv();
  if (!vault) return;

  const reason = readVerdict(toolInput, vaultRelative(vault, filePath));
  if (!reason) return;
  process.stdout.write(`${JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
  })}\n`);
}

// Run only as the hook process, not when the tests import the decision functions.
if (process.argv[1] && canonical(process.argv[1]) === canonical(fileURLToPath(import.meta.url))) main();
