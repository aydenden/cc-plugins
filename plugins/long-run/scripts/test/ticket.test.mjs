import test from 'node:test';
import assert from 'node:assert/strict';

import { bdCalls } from '../lib/gate.mjs';
import { assigneeOf, claimCommand, closeCommand, releaseCommand, timingOf, timingReport, waveClaimArgs } from '../lib/ticket.mjs';

const NOW = '2026-12-01T02:00:00Z';

test('담당자는 worktree 폴더 이름이다', () => {
  assert.equal(assigneeOf('C:\\dev\\wt\\glorp\\'), 'glorp');
  assert.equal(assigneeOf('/dev/wt/glorp'), 'glorp');
  assert.equal(assigneeOf(undefined), null);
});

test('🚨 잡기와 닫기는 같은 --actor 를 쓰고, 놓기는 담당자까지 비운다', () => {
  assert.equal(claimCommand('t.1', 'glorp'), 'bd update t.1 --claim --actor glorp');
  assert.match(closeCommand('t.1', 'glorp'), /^bd close t\.1 --actor glorp --reason/);
  assert.match(closeCommand('t.1', null), /^bd close t\.1 --reason/);
  assert.match(releaseCommand('t.1'), /--status open --assignee ""/);
});

test('공백이 든 worktree 이름은 한 단어로 묶인다', () => {
  assert.deepEqual(bdCalls(claimCommand('t.1', 'my glorp')), [['update', 't.1', '--claim', '--actor', 'my glorp']]);
});

test('웨이브 claim: 빈 티켓과 코디네이터가 잡은 티켓은 워커 이름으로 잡는다', () => {
  const args = (assignee) => waveClaimArgs({ ticket: { id: 't.1', assignee }, name: 'wave-t-1', own: 'glorp' });
  assert.deepEqual(args(undefined), ['update', 't.1', '--claim', '--assignee', 'wave-t-1', '--actor', 'wave-t-1']);
  assert.equal(args('glorp').at(-1), 'glorp');
  assert.equal(args('wave-t-1').at(-1), 'wave-t-1');
});

test('🚨 남이 잡은 티켓은 빼앗지 않는다', () => {
  assert.throws(() => waveClaimArgs({ ticket: { id: 't.1', assignee: 'wumpus' }, name: 'wave-t-1', own: 'glorp' }), /wumpus[\s\S]*--assignee ""/);
});

test('걸린 시간은 claim 부터 close 까지고, 안 닫혔으면 지금까지다', () => {
  const started_at = '2026-12-01T01:00:00Z';
  assert.deepEqual(timingOf({ started_at, closed_at: '2026-12-01T01:12:30Z', estimated_minutes: 10 }, NOW), { estimatedMinutes: 10, elapsedMinutes: 12.5 });
  assert.equal(timingOf({ started_at }, NOW).elapsedMinutes, 60);
});

test('🚨 모르는 시간은 0 이 아니라 null 이다', () => {
  assert.deepEqual(timingOf({ closed_at: NOW }, NOW), { estimatedMinutes: null, elapsedMinutes: null });
  assert.deepEqual(timingOf(null, NOW), { estimatedMinutes: null, elapsedMinutes: null });
});

test('시간 기록의 중앙값은 닫힌 티켓으로만 낸다', () => {
  const row = (id, minutes, extra = {}) => ({ id, status: 'closed', started_at: '2026-12-01T00:00:00Z', closed_at: new Date(Date.parse('2026-12-01T00:00:00Z') + minutes * 60000).toISOString(), ...extra });
  const out = timingReport([row('a', 10, { estimated_minutes: 5 }), row('b', 20), row('c', 90), { id: 'd', status: 'in_progress', started_at: '2026-12-01T00:00:00Z' }, { id: 'e', status: 'closed' }], NOW);
  assert.equal(out.medianElapsedMinutes, 20);
  assert.equal(out.measured, 3);
  assert.equal(out.medianActualOverEstimate, 2);
  assert.deepEqual(out.tickets.map((t) => t.id), ['a', 'b', 'c', 'd']);
  assert.equal(timingReport([], NOW).medianElapsedMinutes, null);
});
