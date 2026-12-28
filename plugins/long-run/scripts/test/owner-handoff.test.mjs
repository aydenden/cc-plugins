import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ownerHandoffNotice, ownerHandoffRatio } from '../lib/owner-handoff.mjs';
import { repoKeyOf, repoRootOf } from '../lib/state-root.mjs';

const GUARD = fileURLToPath(new URL('../frontier-guard.mjs', import.meta.url));
const at = (ratio, extra = {}) => ({ measured: true, contextTokens: ratio * 1_000_000, contextLimit: 1_000_000, ...extra });

// --- 언제 ---

test('50% 에서 처음 알리고, 10%p 더 찰 때까지는 조용하다', () => {
  assert.equal(ownerHandoffRatio(at(0.49), undefined), null);
  assert.equal(ownerHandoffRatio(at(0.5), undefined), 0.5);
  assert.equal(ownerHandoffRatio(at(0.52), 0.52), null);
  assert.equal(ownerHandoffRatio(at(0.59), 0.52), null);
  assert.equal(ownerHandoffRatio(at(0.63), 0.52), 0.63);
});

test('🚨 75% 를 넘는 순간에는 10%p 가 안 됐어도 알린다 — 지시가 «끝나면» 에서 «지금» 으로 바뀐다', () => {
  assert.equal(ownerHandoffRatio(at(0.76), 0.72), 0.76);
  assert.equal(ownerHandoffRatio(at(0.79), 0.76), null);
});

test('압축으로 줄었다가 다시 차면 처음처럼 알린다', () => {
  assert.equal(ownerHandoffRatio(at(0.51), 0.92), 0.51);
});

test('못 쟀거나 창 크기를 추정했으면 알리지 않는다', () => {
  assert.equal(ownerHandoffRatio(at(0.9, { measured: false }), undefined), null);
  assert.equal(ownerHandoffRatio(at(0.9, { windowGuessed: true }), undefined), null);
});

// --- 무엇을 ---

test('도는 작업이 있으면 75% 전에는 끝나기를 기다리고, 그 뒤에는 적어 두고 넘기라고 한다', () => {
  const notice = (ratio, background = []) => ownerHandoffNotice({ epic: 'map-x', ratio, background, inWave: false });
  assert.match(notice(0.52), /52%[\s\S]*매듭[\s\S]*session-handoff[\s\S]*--bd map-x/);
  assert.match(notice(0.52, ['toolu_a']), /끝나면[\s\S]*서버처럼/);
  assert.doesNotMatch(notice(0.52, ['toolu_a']), /§5/);
  assert.match(notice(0.8, ['toolu_a']), /§5[\s\S]*--close-self/);
});

test('웨이브가 돌면 정산하지 말고 넘기라고 한다', () => {
  assert.match(ownerHandoffNotice({ epic: 'map-x', ratio: 0.6, background: ['toolu_a'], inWave: true }), /정산하지 않[\s\S]*toolu_a[\s\S]*§5/);
});

// --- 훅 ---

/** 맵의 주인 세션 하나. `claim` 은 bd 를 불러 느리므로 마커를 직접 쓴다. */
function owned(t) {
  const [state, cwd] = ['lr-owner-state-', 'lr-owner-cwd-'].map((name) => mkdtempSync(join(tmpdir(), name)));
  t.after(() => [state, cwd].forEach((dir) => rmSync(dir, { recursive: true, force: true })));
  const dir = join(state, 'frontier-guard');
  mkdirSync(join(dir, 'context'), { recursive: true });
  const transcript = join(cwd, 'session.jsonl');
  const setMarker = (extra = {}) =>
    writeFileSync(join(dir, `${repoKeyOf(repoRootOf(cwd))}.json`), JSON.stringify({ epic: 'map-x', worktree: cwd, claimHash: 'h', session: { id: 'owner', since: 'x' }, ...extra }));
  setMarker();
  const hook = (tokens, { model = 'claude-opus-5-6', lines = [], ...input } = {}) => {
    const usage = JSON.stringify({ message: { model, usage: { cache_read_input_tokens: tokens } } });
    writeFileSync(transcript, [usage, ...lines].join('\n'));
    const { stdout } = spawnSync(process.execPath, [GUARD, '--refresh'], {
      cwd,
      encoding: 'utf8',
      input: JSON.stringify({ cwd, session_id: 'owner', transcript_path: transcript, hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: {}, ...input }),
      env: { ...process.env, LONG_RUN_STATE_ROOT: state },
    });
    return stdout ? JSON.parse(stdout).hookSpecificOutput.additionalContext : '';
  };
  const setReading = (body) => writeFileSync(join(dir, 'context', 'owner.json'), JSON.stringify(body));
  return { hook, setMarker, setReading };
}

test('🚨 맵의 주인 세션이 도구를 쓰는 도중 문턱을 넘으면 알린다 — 멈추지 않는 세션은 Stop 판정을 못 듣는다', (t) => {
  const { hook } = owned(t);
  assert.equal(hook(490_000), '');
  assert.match(hook(520_000), /52%[\s\S]*session-handoff/);
  assert.equal(hook(530_000), '');
  assert.match(hook(760_000), /76%/);
});

test('🚨 주인이 아닌 세션과 서브에이전트에는 알리지 않는다', (t) => {
  const { hook } = owned(t);
  assert.equal(hook(800_000, { session_id: 'other' }), '');
  assert.equal(hook(800_000, { agent_id: 'a1' }), '');
});

test('넘겼거나 사람이 끈 세션에는 알리지 않는다', (t) => {
  const { hook, setMarker } = owned(t);
  for (const extra of [{ handedOffAt: 'x' }, { paused: { since: 'x' } }]) {
    setMarker(extra);
    assert.equal(hook(800_000), '');
  }
});

test('🚨 답을 기다린다고 적었어도 일을 이어 가면 알린다 — 웨이브 알림에 깨어난 세션은 표지를 둔 채 일한다', (t) => {
  const { hook, setMarker } = owned(t);
  setMarker({ awaiting: { since: 'x', reason: 'y' } });
  assert.match(hook(520_000), /기다리는 질문[\s\S]*§4/);
});

test('🚨 토큰은 트랜스크립트에서, 창은 남은 측정에서 읽는다 — 남은 토큰은 턴이 끝나야 바뀐다', (t) => {
  const { hook, setReading } = owned(t);
  setReading({ tokens: 10_000, window: 200_000, at: 'x' });
  assert.match(hook(120_000, { model: 'claude-unknown' }), /60%/);
});

test('도구 결과가 커서 끝부분에 usage 가 없어도 잰다', (t) => {
  const { hook } = owned(t);
  assert.match(hook(520_000, { lines: [JSON.stringify({ type: 'user', message: { content: 'x'.repeat(600 * 1024) } })] }), /52%/);
});

test('도는 백그라운드 작업을 트랜스크립트에서 찾아 싣는다', (t) => {
  const { hook } = owned(t);
  const started = { type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'tool_use', id: 'toolu_a', name: 'Bash', input: { run_in_background: true } }] } };
  assert.match(hook(800_000, { lines: [JSON.stringify(started)] }), /toolu_a/);
});

test('훅 배선이 셸이 아닌 도구 뒤에도 돈다', () => {
  const { hooks } = JSON.parse(readFileSync(new URL('../../hooks/hooks.json', import.meta.url), 'utf8'));
  const group = hooks.PostToolUse.find((entry) => entry.hooks[0].command.includes('--refresh'));
  assert.equal(group.matcher, '*');
});
