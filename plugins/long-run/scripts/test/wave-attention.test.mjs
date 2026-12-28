import test from 'node:test';
import assert from 'node:assert/strict';

import { attentionOf, HANDED_OFF, withAttention } from '../lib/wave-attention.mjs';

// `orca orchestration inbox --run <run> --json --full` 의 행 꼴(orca 1.4.x 실측). 값은 지어낸 것이다.
let sequence = 0;
const row = (extra) => {
  sequence += 1;
  return { id: `msg_${sequence}`, sequence, thread_id: null, payload: null, subject: '', body: '', created_at: `2026-01-01T00:${String(sequence % 60).padStart(2, '0')}:00Z`, ...extra };
};
const payload = (dispatchId, extra = {}) => JSON.stringify({ taskId: 'task_1', dispatchId, ...extra });
const question = (dispatch, id) => row({ id, thread_id: id, type: 'question', from_handle: `dispatch:${dispatch}`, to_handle: 'run:run_1', body: '둘 중 무엇인가', payload: payload(dispatch) });
const reply = (dispatch, id) => row({ thread_id: id, type: 'status', from_handle: 'run:run_1', to_handle: `dispatch:${dispatch}` });
const done = (dispatch) => row({ type: 'worker_done', from_handle: `term_${dispatch}`, to_handle: 'run:run_1', payload: payload(dispatch, { outcome: 'succeeded' }) });
const stopped = (dispatch, subject = 'Worker stopped without reporting', stopReason = 'finished') =>
  row({ type: 'escalation', from_handle: `term_${dispatch}`, to_handle: 'run:run_1', subject, payload: payload(dispatch, { stopReason }) });

const tickets = [{ id: 'map-x.1', dispatchId: 'ctx_1' }, { id: 'map-x.2', dispatchId: 'ctx_2' }];
const now = '2026-01-01T01:00:00Z';
const read = (messages) => attentionOf(messages, { runId: 'run_1', tickets, now });

test('🚨 답장이 없는 질문만 티켓·기다린 분·답하는 명령과 함께 낸다', () => {
  const messages = [question('ctx_1', 'q_open'), question('ctx_2', 'q_answered'), reply('ctx_2', 'q_answered')];
  const [only, ...rest] = read(messages);
  assert.deepEqual(rest, []);
  assert.equal(only.kind, 'question');
  assert.equal(only.ticket, 'map-x.1');
  assert.equal(only.waitedMinutes, 60 - Number(messages[0].created_at.slice(14, 16)));
  assert.match(only.next, /reply --run run_1 --id q_open/);
});

test('🚨 사용자에게 물어 둔 질문은 사용자의 답이 온 뒤에 답하게 한다 — 답할 때까지 매번 다시 나온다', () => {
  const [only] = read([question('ctx_1', 'q_open')]);
  assert.match(only.next, /사용자에게 물어 둔 질문이면 그 답이 온 뒤에/);
});

test('같은 워커에게 보낸 다른 메시지는 답이 아니고, 끝난 워커의 질문은 내지 않는다', () => {
  const chatter = row({ type: 'status', from_handle: 'run:run_1', to_handle: 'dispatch:ctx_1' });
  assert.equal(read([question('ctx_1', 'q'), chatter]).length, 1);
  assert.deepEqual(read([question('ctx_1', 'q'), done('ctx_1')]), []);
});

test('🚨 보고 없이 멈춘 워커는 재개시키고, 사용 한도로 멈췄으면 재개하지 않고 사용자에게 알리게 한다', () => {
  const [error] = read([stopped('ctx_1', 'Worker stopped on an error without reporting', 'error')]);
  assert.equal(error.kind, 'stopped');
  assert.match(error.next, /send --to dispatch:ctx_1/);

  const [limit] = read([stopped('ctx_1', 'Worker hit its usage limit', 'error')]);
  assert.equal(limit.kind, 'usage-limit');
  assert.match(limit.next, /사용자에게/);
  assert.doesNotMatch(limit.next, /send --to/);
});

test('멈췄다는 알림 뒤에 그 워커와 오간 말이 있으면 이미 처리한 것이다', () => {
  const resume = () => row({ type: 'status', from_handle: 'run:run_1', to_handle: 'dispatch:ctx_1' });
  assert.deepEqual(read([stopped('ctx_1'), resume()]), []);
  assert.equal(read([resume(), stopped('ctx_1')]).length, 1);
  assert.deepEqual(read([stopped('ctx_1'), done('ctx_1')]), []);
});

test('🚨 인계했다고 알리고 멈춘 워커는 재개시키지 않는다 — 같은 일을 두 세션이 한다', () => {
  const handoff = row({ type: 'status', from_handle: 'term_ctx_1', to_handle: 'run:run_1', subject: `${HANDED_OFF} 새 세션이 잇는다` });
  const [only] = read([handoff, stopped('ctx_1')]);
  assert.equal(only.kind, 'handed-off');
  assert.doesNotMatch(only.next, /send --to/);
});

test('🚨 인계 알림은 그 자체가 escalation 이어도, 이름이 달라도 인계로 읽는다', () => {
  const notice = row({ type: 'escalation', from_handle: 'term_ctx_1', to_handle: 'run:run_1', subject: `${HANDED_OFF} map-x.1`, payload: payload('ctx_1') });
  assert.equal(read([notice])[0].kind, 'handed-off');
  const [only, ...rest] = read([notice, { ...stopped('ctx_1'), from_handle: 'dispatch:ctx_1' }]);
  assert.equal(only.kind, 'handed-off');
  assert.deepEqual(rest, []);
});

test('🚨 orca 가 거부한 worker_done 은 끝난 것이 아니다 — 그 워커의 질문이 묻히지 않는다', () => {
  const rejected = row({ type: 'worker_done', from_handle: 'term_other', to_handle: 'run:run_1', payload: payload('ctx_1', { outcome: 'succeeded', _orcaLifecycleRejection: { code: 'worker_identity_changed' } }) });
  assert.equal(read([question('ctx_1', 'q'), rejected]).length, 1);
});

test('터미널이 사라진 워커는 도는 티켓일 때만 정산하라고 한다', () => {
  const [lost] = read([stopped('ctx_1', 'Worker lost without reporting', 'lost')]);
  assert.equal(lost.kind, 'lost');
  assert.match(lost.next, /settle map-x\.1/);
  assert.deepEqual(read([question('ctx_9', 'q'), stopped('ctx_9', 'Worker lost without reporting', 'lost')]), []);
});

test('🚨 결과에 붙일 때 우편함을 소비하지 않고, 읽지 못해도 결과를 잃지 않는다', () => {
  const asked = [];
  const wave = { runId: 'run_1', tickets };
  const out = withAttention({ ok: true }, { wave, now, orca: (args) => (asked.push(args), { messages: [question('ctx_1', 'q')] }) });
  assert.equal(out.attention.length, 1);
  assert.deepEqual(asked.map((a) => a[1]), ['inbox']);

  const broken = withAttention({ ok: true }, { wave, now, orca: () => { throw new Error('Unknown flag --run'); } });
  assert.equal(broken.ok, true);
  assert.match(broken.attentionUnread, /Unknown flag/);
  assert.deepEqual(withAttention({ ok: true }, { wave, now, orca: () => ({ messages: [] }) }), { ok: true });
  assert.deepEqual(withAttention({ ok: true }, { wave: null, now, orca: () => assert.fail('부르지 않는다') }), { ok: true });
});
