import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isTerminalGone, keepPlanOf, outcomeOf } from '../lib/carry-output.mjs';
import { buildPrompt } from '../lib/handoff-prompt.mjs';

const WAIT = fileURLToPath(new URL('../wait-output.mjs', import.meta.url));
const HANDOFF = fileURLToPath(new URL('../handoff.mjs', import.meta.url));

// --- 끝났는가 ---

test('출력 파일의 마지막 줄이 끝난 까닭을 말한다', () => {
  assert.deepEqual(outcomeOf('ok 1\n\n[exited with code 0]\n'), { ended: 'exit', code: 0 });
  assert.deepEqual(outcomeOf('x\r\n[exited with code 1]\r\n'), { ended: 'exit', code: 1 });
  assert.deepEqual(outcomeOf('x\n[killed]'), { ended: 'killed' });
});

test('🚨 표시가 중간에 있거나 없으면 아직 도는 것이다 — 로그가 그 글자를 찍을 수 있다', () => {
  assert.equal(outcomeOf('[exited with code 0]\n다음 줄'), null);
  assert.equal(outcomeOf('돌고 있다'), null);
  assert.equal(outcomeOf(''), null);
});

test('🚨 탭이 사라졌다는 답만 «사라졌다» 로 읽는다 — orca 가 잠깐 죽은 것을 작업이 죽은 것으로 읽지 않는다', () => {
  assert.equal(isTerminalGone('{"ok":false,"error":{"code":"terminal_handle_stale"}}'), true);
  assert.equal(isTerminalGone('connect ECONNREFUSED'), false);
  assert.equal(isTerminalGone(''), false);
});

test('🚨 막 닫힌 탭은 조회가 성공하고 끊긴 까닭이 실려 온다', () => {
  const show = (terminal) => JSON.stringify({ ok: true, result: { terminal } });
  assert.equal(isTerminalGone(show({ connected: false, orphaned: true, exitCause: { kind: 'operator_close' } })), true);
  assert.equal(isTerminalGone(show({ connected: true, preview: 'terminal_handle_stale' })), false);
  assert.equal(isTerminalGone(show({ connected: false })), false);
});

// --- 넘기기 ---

test('살려 둘 작업의 탭은 기본이 이 세션이고, 이어받아 온 작업이면 원래 탭이다', () => {
  assert.equal(keepPlanOf({}), null);
  assert.deepEqual(keepPlanOf({ outputs: 'C:/t/a.output, C:/t/b.output', own: 'term_me' }), { files: ['C:/t/a.output', 'C:/t/b.output'], terminal: 'term_me' });
  assert.deepEqual(keepPlanOf({ outputs: 'a', terminal: 'term_first', own: 'term_me', closeSelf: true }), { files: ['a'], terminal: 'term_first' });
});

test('🚨 자기 탭에서 도는 작업을 살리면서 자기 탭을 닫을 수는 없다', () => {
  assert.match(keepPlanOf({ outputs: 'a', own: 'term_me', closeSelf: true }).error, /--close-self/);
  assert.match(keepPlanOf({ outputs: true, own: 'term_me' }).error, /--keep-output/);
});

test('send 는 없는 출력 파일을 탭을 띄우기 전에 거른다', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-carry-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const doc = join(dir, 'handoff-01.md');
  writeFileSync(doc, '# 인계\n\n- **worktree**: x\n');
  const res = spawnSync(process.execPath, [HANDOFF, 'send', '--doc', doc, '--keep-output', join(dir, 'none.output')], { encoding: 'utf8' });
  assert.equal(res.status, 2);
  assert.match(res.stderr, /출력 파일이 없다/);
});

test('새 세션의 프롬프트가 감시를 띄우고 다시 돌리지 말라고 한다', () => {
  const base = { doc: 'C:/h/handoff-01.md', mapEpic: 'map-x', guard: 'C:/p/scripts/frontier-guard.mjs' };
  const prompt = buildPrompt({ ...base, keep: 'node "C:/p/scripts/wait-output.mjs" --terminal term_me "C:/t/a.output"' });
  assert.match(prompt, /run_in_background[\s\S]*wait-output\.mjs" --terminal term_me "C:\/t\/a\.output"/);
  assert.match(prompt, /다시 돌리지 않는다/);
  assert.doesNotMatch(prompt, /\n/);
  assert.ok(prompt.indexOf('claim map-x') < prompt.indexOf('wait-output'));
  assert.doesNotMatch(buildPrompt(base), /wait-output/);
  assert.match(buildPrompt({ ...base, keep: 'node w', hold: true }), /지시가 오면[\s\S]*node w/);
});

// --- 감시 ---

test('🚨 모든 작업이 끝날 때까지 기다렸다가 결과를 한 번에 낸다', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-carry-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const [a, b] = ['a.output', 'b.output'].map((name) => join(dir, name));
  writeFileSync(a, 'A 끝\n[exited with code 0]\n');
  writeFileSync(b, 'B 도는 중\n');
  const child = spawn(process.execPath, [WAIT, a, b], { env: { ...process.env, LONG_RUN_POLL_MS: '50' } });
  let out = '';
  child.stdout.on('data', (chunk) => (out += chunk));
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.equal(child.exitCode, null);
  appendFileSync(b, '실패 3건\n[exited with code 1]\n');
  const code = await new Promise((resolve) => child.on('close', resolve));
  assert.equal(code, 0);
  assert.match(out, /a\.output[^\n]*코드 0/);
  assert.match(out, /b\.output[^\n]*코드 1[\s\S]*실패 3건/);
});

test('출력 파일이 사라졌으면 기다리지 않고 끊겼다고 한다', () => {
  const res = spawnSync(process.execPath, [WAIT, join(tmpdir(), 'lr-none.output')], { encoding: 'utf8', timeout: 10_000, env: { ...process.env, LONG_RUN_POLL_MS: '50' } });
  assert.equal(res.status, 3);
  assert.match(res.stdout, /다시 돌린다/);
});
