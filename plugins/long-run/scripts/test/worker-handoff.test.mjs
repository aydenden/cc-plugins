import test from 'node:test';
import assert from 'node:assert/strict';

import { assigneeHandleOf } from '../lib/orca-adapter.mjs';
import { workerEntryOf, workerHandoffNotice } from '../lib/worker-handoff.mjs';

const notice = (extra = {}) => workerHandoffNotice({ ticket: 'map-x.1', dispatchId: 'ctx_1', ratio: 0.52, terminal: 'term_first', ...extra });

test('🚨 보고·질문·인계 알림이 모두 원래 터미널 이름으로 나간다 — 두 번 넘긴 세션의 이름은 orca 가 거부한다', () => {
  const commands = notice().match(/orca orchestration (?:send|ask) [^`]+/g);
  assert.equal(commands.length, 3);
  for (const command of commands) assert.match(command, /--from term_first /);
});

test('🚨 인계 알림은 escalation 으로 보낸다 — 도는 워커의 status 는 작업 메모로만 남고 코디네이터에게 가지 않는다', () => {
  assert.match(notice(), /--type escalation --subject "\[인계\] map-x\.1"/);
});

test('dispatch id 를 알면 명령에 채운다', () => {
  assert.match(notice(), /--dispatch-id ctx_1 /);
  assert.match(notice(), /brief --dispatch ctx_1/);
  assert.match(notice({ dispatchId: undefined }), /--dispatch-id <dispatch> /);
});

test('워커의 위치에서 티켓과 dispatch 를 찾는다', () => {
  const markers = [null, { wave: { runId: 'run_1', tickets: [{ id: 'map-x.1', dispatchId: 'ctx_1', worktreeId: 'repo::C:/w/wave-map-x-1' }] } }];
  assert.equal(workerEntryOf(markers, 'C:\\w\\wave-map-x-1\\src').dispatchId, 'ctx_1');
  assert.equal(workerEntryOf(markers, 'C:/w/wave-map-x-10'), null);
});

test('원래 터미널은 dispatch 영수증의 담당 칸에서 읽는다', () => {
  assert.equal(assigneeHandleOf({ dispatch: { assigneeHandle: 'term_first' } }), 'term_first');
  assert.equal(assigneeHandleOf({}), null);
});
