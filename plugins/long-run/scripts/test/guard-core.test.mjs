import test from 'node:test';
import assert from 'node:assert/strict';

import {
  HANDOFF_CLOSED_TICKETS,
  HANDOFF_RATIO,
  BACKGROUND_QUIET_TOOLS,
  MOD_FLAG,
  awaitMarker,
  beginWave,
  contextDue,
  classifyFrontier,
  clearAwaiting,
  contextLimitOf,
  contextTokensOf,
  countClosedSince,
  countingSince,
  countToolUses,
  decide,
  delegationCarriedBy,
  endsWithQuestion,
  handoffClosedOf,
  isDelegatedToMod,
  ownership,
  parseWaveArgs,
  pauseMarker,
  pendingBackground,
  pendingWave,
  pickOwned,
  readTranscriptTail,
  resumeMarker,
  settleWave,
  setWaveQueue,
  stalledSincePush,
  STOP_PLACE_LIST,
  ticketLimitOf,
  waveCarriedBy,
  waveStateOf,
  withAskHint,
} from '../lib/guard-core.mjs';

const marker = { epic: 'map-abcd' };
const frontierOf = (pushable = [], questions = [], blocked = [], unscoped = []) => ({ pushable, questions, blocked, deferred: [], unscoped });
const pushing = frontierOf(['map-abcd.9']);
const base = { marker, contextTokens: 100_000, contextLimit: 1_000_000, measured: true, frontier: pushing, epicOpen: true, stalled: false };

test('창 크기는 모델 이름이 말한다 — [1m] 이면 백만', () => {
  assert.equal(contextLimitOf('claude-opus-5[1m]'), 1_000_000);
  assert.equal(contextLimitOf('claude-opus-5'), 200_000);
  assert.equal(contextLimitOf(undefined), 200_000);
});

// 실측: 두 모델의 세션은 기록에 [1m] 표시 없이 남지만 20만을 훌쩍 넘겨 담는다.
test('🚨 [1m] 표시 없이 100만 창으로 도는 모델은 이름으로 안다 — 20만으로 재면 10만에서 이른 인계를 시킨다', () => {
  assert.equal(contextLimitOf('claude-opus-5-5'), 1_000_000);
  assert.equal(contextLimitOf('claude-opus-5-6'), 1_000_000);
});

test('점유는 캐시에서 읽은 토큰까지 센다 — 빼면 긴 세션이 영영 비어 보인다', () => {
  assert.equal(contextTokensOf({ input_tokens: 2, cache_creation_input_tokens: 267, cache_read_input_tokens: 385_437 }), 385_706);
  assert.equal(contextTokensOf(null), 0);
});

test('트랜스크립트는 마지막 usage 와 모델을 준다', () => {
  const text = [
    JSON.stringify({ message: { model: 'claude-opus-5', usage: { input_tokens: 10 } } }),
    '{ 깨진 줄',
    JSON.stringify({ message: { usage: { input_tokens: 20, cache_read_input_tokens: 5 } } }),
    '',
  ].join('\n');
  const { usage, model } = readTranscriptTail(text);
  assert.equal(contextTokensOf(usage), 25);
  assert.equal(model, 'claude-opus-5');
});

test('🚨 창을 말하는 것은 message.model 이 아니라 attachment.identity.modelId 다', () => {
  const text = [
    JSON.stringify({ message: { model: 'claude-opus-5', usage: { input_tokens: 1 } } }),
    JSON.stringify({ attachment: { type: 'model', identity: { modelId: 'claude-opus-5[1m]' } } }),
  ].join('\n');
  assert.equal(contextLimitOf(readTranscriptTail(text).model), 1_000_000);
  // 앞만 봤다면 20만으로 재서 한참 이른 인계를 시킨다.
  assert.equal(contextLimitOf('claude-opus-5'), 200_000);
});

test('깨진 트랜스크립트는 가드를 죽이지 않는다', () => {
  assert.deepEqual(readTranscriptTail('쓰레기'), { usage: null, model: null });
  assert.deepEqual(readTranscriptTail(undefined), { usage: null, model: null });
});

// --- 판정 ---

test('선언하지 않은 세션은 건드리지 않는다', () => {
  assert.equal(decide({ ...base, marker: null }).block, false);
});

test('되민 뒤 진전이 없으면 통과한다 — 도구 없이 또 멈춘 것은 승인 요청이나 보고다', () => {
  assert.equal(decide({ ...base, stalled: true }).block, false);
});

// stop_hook_active 는 되민 뒤 도구를 쓰고 다시 멈출 때도 참이다(실측) — 그 값만 보면 한 턴에 한 번밖에 못 민다.
test('🚨 되민 뒤 도구를 썼으면 다시 민다', () => {
  assert.equal(stalledSincePush(true, 10, 12), false);
  assert.equal(stalledSincePush(true, 10, 10), true);
  assert.equal(stalledSincePush(false, 10, 10), false);
});

test('되민 기록이나 도구 수를 모르면 또 막지 않는다 — 되돌려 보낸 쪽이 다른 플러그인일 수 있다', () => {
  assert.equal(stalledSincePush(true, undefined, 3), true);
  assert.equal(stalledSincePush(true, 3, null), true);
});

test('트랜스크립트의 도구 호출을 센다', () => {
  assert.equal(countToolUses('{"type":"tool_use"}\n{"type":"text"}\n{"type":"tool_use"}'), 2);
  assert.equal(countToolUses(null), null);
});

test('인계를 보낸 세션은 더 밀지 않는다', () => {
  assert.equal(decide({ ...base, marker: { ...marker, handedOffAt: 'x' } }).block, false);
});

test('🚨 일시정지 중이면 밀 것이 남아도, 웨이브가 돌아도, 프론티어를 몰라도 되밀지 않는다', () => {
  const paused = pauseMarker(marker, '2026-01-01T00:00:00Z');
  assert.equal(decide({ ...base, marker: paused }).block, false);
  assert.equal(decide({ ...base, marker: beginWave(paused, { runId: 'r', startedAt: 'x', tickets: [{ id: 't', dispatchId: 'd' }] }) }).block, false);
  assert.equal(decide({ ...base, marker: paused, frontier: null }).block, false);
});

test('일시정지 중에도 맵이 닫혔으면 선언을 지운다 — 재개할 맵이 없다', () => {
  const paused = pauseMarker(marker, 'x');
  assert.equal(decide({ ...base, marker: paused, frontier: frontierOf(), epicOpen: false }).clear, true);
  assert.equal(decide({ ...base, marker: paused, frontier: null, epicOpen: false }).clear, undefined);
});

test('일시정지는 마커의 다른 칸을 건드리지 않고, 재개하면 평소 판정으로 돌아간다', () => {
  const paused = pauseMarker({ ...marker, ticketLimit: false }, '2026-01-01T00:00:00Z');
  assert.deepEqual(paused, { ...marker, ticketLimit: false, paused: { since: '2026-01-01T00:00:00Z' } });
  assert.deepEqual(resumeMarker(paused), { ...marker, ticketLimit: false });
  assert.equal(decide({ ...base, marker: resumeMarker(paused) }).block, true);
});

test('🚨 사람의 답을 기다린다고 적힌 멈춤은 첫 번째부터 되밀지 않는다', () => {
  const asking = awaitMarker(marker, '2026-01-01T00:00:00Z', 'push 승인');
  assert.deepEqual(asking, { ...marker, awaiting: { since: '2026-01-01T00:00:00Z', reason: 'push 승인' } });
  assert.equal(decide({ ...base, marker: asking }).block, false);
});

test('사람이 답하면 표지가 지워지고 평소 판정으로 돌아간다', () => {
  const answered = clearAwaiting(awaitMarker(marker, 'x', 'push 승인'));
  assert.deepEqual(answered, marker);
  assert.equal(decide({ ...base, marker: answered }).block, true);
});

// --- 질문으로 끝난 멈춤 ---

const said = (...content) => JSON.stringify({ type: 'assistant', message: { content } });
const textPart = (text) => ({ type: 'text', text });

test('마지막 응답이 질문으로 끝났는지 읽는다', () => {
  assert.equal(endsWithQuestion(said(textPart('이대로 진행할까요?'))), true);
  assert.equal(endsWithQuestion(said(textPart('**어느 쪽으로 할까요?**'))), true);
  assert.equal(endsWithQuestion(said(textPart('두 건을 닫았습니다.'))), false);
  assert.equal(endsWithQuestion([said(textPart('할까요?')), said(textPart('진행했습니다.'))].join('\n')), false);
});

test('도구를 부르며 끝난 응답은 질문이 아니고, 생각만 있는 줄은 건너뛴다', () => {
  assert.equal(endsWithQuestion(said(textPart('할까요?'), { type: 'tool_use', id: 'a', name: 'Bash', input: {} })), false);
  assert.equal(endsWithQuestion([said(textPart('할까요?')), said({ type: 'thinking', thinking: '음' })].join('\n')), true);
  assert.equal(endsWithQuestion(null), false);
  assert.equal(endsWithQuestion('{ 깨진 줄'), false);
});

test('🚨 질문으로 끝난 멈춤을 되밀 때는 묻지 말라는 말보다 wait 를 먼저 말한다', () => {
  const asked = said(textPart('push 할까요?'));
  const verdict = withAskHint(decide(base), asked);
  assert.match(verdict.reason, /^방금 사람에게 물었으면 `frontier-guard\.mjs wait/);
  assert.match(verdict.reason, /곧장 다음 티켓/);
});

test('되밀지 않는 판정과 질문이 아닌 멈춤은 그대로 둔다', () => {
  const pass = { block: false, ratio: 0 };
  assert.equal(withAskHint(pass, said(textPart('할까요?'))), pass);
  const push = decide(base);
  assert.equal(withAskHint(push, said(textPart('닫았습니다.'))), push);
});

// --- 백그라운드 작업 ---

const NOW_MS = Date.parse('2026-01-01T12:00:00Z');
const started = (id, at = '2026-01-01T11:50:00Z', name = 'Bash') =>
  JSON.stringify({ type: 'assistant', timestamp: at, message: { content: [{ type: 'tool_use', id, name, input: { command: 'x', run_in_background: true } }] } });
const finished = (id, type = 'attachment') => JSON.stringify({ type, content: `<task-notification><tool-use-id>${id}</tool-use-id><status>completed</status></task-notification>` });

test('완료 알림이 없는 백그라운드 호출만 돌고 있는 것이다 — 알림은 레코드 종류를 가리지 않는다', () => {
  const lines = [started('toolu_a'), started('toolu_b', undefined, 'PowerShell'), started('toolu_c'), finished('toolu_b'), finished('toolu_c', 'queue-operation')];
  assert.deepEqual(pendingBackground(lines.join('\n'), NOW_MS), ['toolu_a']);
});

test('포그라운드 호출은 세지 않고, 깨진 줄에 죽지 않는다', () => {
  const foreground = JSON.stringify({ type: 'assistant', timestamp: '2026-01-01T11:50:00Z', message: { content: [{ type: 'tool_use', id: 'toolu_f', name: 'Bash', input: { command: 'x' } }] } });
  assert.deepEqual(pendingBackground([foreground, '{ 깨진 줄 "run_in_background"', started('toolu_a')].join('\n'), NOW_MS), ['toolu_a']);
});

test('🚨 60분이 넘도록 알림이 없으면 돌고 있는 것으로 치지 않는다 — 안 끝나는 작업이 가드를 끄면 안 된다', () => {
  assert.deepEqual(pendingBackground(started('toolu_a', '2026-01-01T10:59:00Z'), NOW_MS), []);
  assert.deepEqual(pendingBackground(started('toolu_a', '2026-01-01T11:01:00Z'), NOW_MS), ['toolu_a']);
});

test('트랜스크립트가 없으면 돌고 있는 것이 없다 — 평소 판정으로 간다', () => {
  assert.deepEqual(pendingBackground(null, NOW_MS), []);
});

const running = { background: ['toolu_a'], toolUses: 20 };

test('🚨 백그라운드 작업이 돌면 그 묶음을 한 번 알리며, 기다릴 작업과 안 끝나는 작업의 길을 함께 말한다', () => {
  const verdict = decide({ ...base, ...running });
  assert.equal(verdict.block, true);
  assert.match(verdict.reason, /완료 알림/);
  assert.match(verdict.reason, /다음 티켓/);
  assert.deepEqual(verdict.backgroundNotice, { digest: 'toolu_a', tools: 20 });
});

test('🚨 알린 뒤 기다리느라 도구를 조금 쓴 멈춤은 다시 되밀지 않는다', () => {
  const told = { ...marker, backgroundNotice: { digest: 'toolu_a', tools: 20 } };
  assert.equal(decide({ ...base, ...running, marker: told, toolUses: 22 }).block, false);
  assert.equal(decide({ ...base, ...running, marker: told, toolUses: 20 + BACKGROUND_QUIET_TOOLS }).block, false);
});

test('🚨 알린 뒤 일을 이어 간 멈춤은 다시 판정한다 — 안 끝나는 작업 하나가 맵을 세우면 안 된다', () => {
  const told = { ...marker, backgroundNotice: { digest: 'toolu_a', tools: 20 } };
  const verdict = decide({ ...base, ...running, marker: told, toolUses: 21 + BACKGROUND_QUIET_TOOLS });
  assert.equal(verdict.block, true);
  assert.deepEqual(verdict.backgroundNotice, { digest: 'toolu_a', tools: 21 + BACKGROUND_QUIET_TOOLS });
});

test('돌고 있는 묶음이 바뀌면 다시 알리고, 다 끝나면 평소 판정이다', () => {
  const told = { ...marker, backgroundNotice: { digest: 'toolu_a', tools: 20 } };
  assert.equal(decide({ ...base, marker: told, background: ['toolu_a', 'toolu_b'], toolUses: 21 }).backgroundNotice.digest, 'toolu_a,toolu_b');
  const after = decide({ ...base, marker: told, background: [], toolUses: 21 });
  assert.equal(after.block, true);
  assert.match(after.reason, /곧장 다음 티켓/);
  assert.equal(after.backgroundNotice, undefined);
});

test('진전 없는 멈춤·일시정지·답 대기는 백그라운드 안내보다 먼저 통과한다', () => {
  assert.equal(decide({ ...base, ...running, stalled: true }).block, false);
  assert.equal(decide({ ...base, ...running, marker: pauseMarker(marker, 'x') }).block, false);
  assert.equal(decide({ ...base, ...running, marker: awaitMarker(marker, 'x', 'y') }).block, false);
});

test('프론티어가 남았으면 막고, 묻지 말고 claim 하라고 돌려준다', () => {
  const verdict = decide(base);
  assert.equal(verdict.block, true);
  assert.match(verdict.reason, /claim/);
  assert.match(verdict.reason, /묻지 않는다/);
  assert.match(verdict.reason, /map-abcd\.9/);
});

// 되밀면서 「묻지 않는다」만 말하면, 되돌리기 비싼 갈림길에서도 혼자 확정하게 된다.
// 되미는 문구가 그 예외를 함께 실어야 하고, 국소 선택은 여전히 묻지 않는다고 말해야 한다.
test('되미는 문구는 갈림길 예외와 국소 선택을 함께 말한다', () => {
  const reason = decide(base).reason;
  assert.match(reason, /갈림길/);
  assert.match(reason, /A\.1\/A\.2/);
  assert.match(reason, /close reason/);
  assert.match(reason, /넷뿐이다/);
});

test('프론티어가 비고 맵이 닫혔으면 통과시키고 선언을 지운다', () => {
  const verdict = decide({ ...base, frontier: frontierOf(), epicOpen: false });
  assert.equal(verdict.block, false);
  assert.equal(verdict.clear, true);
});

// bd 가 잠깐 죽은 것을 빈 프론티어로 읽으면 선언이 사라지고, 새 세션이 가드 없이 출발한다.
test('🚨 프론티어를 모르면 세션을 되밀지 않고 «모름» 을 표시한다 — 세션이 할 수 있는 일이 없고, 선언은 지우지 않는다', () => {
  const verdict = decide({ ...base, frontier: null });
  assert.equal(verdict.block, false);
  assert.equal(verdict.unread, true);
  assert.notEqual(verdict.clear, true);
});

test('컨텍스트가 절반을 넘으면 이어가지 말고 넘기라고 한다', () => {
  const verdict = decide({ ...base, contextTokens: 600_000 });
  assert.equal(verdict.block, true);
  assert.match(verdict.reason, /session-handoff 로 넘긴다/);
  assert.match(verdict.reason, /60%/);
  // 이어가라는 말과 섞이면 안 된다 — 두 지시가 한 메시지에 있으면 어느 쪽을 따를지 모른다.
  assert.doesNotMatch(verdict.reason, /claim/);
});

test('인계 지시는 이 플러그인의 스킬 이름을 가리킨다 — 다른 네임스페이스를 부르면 없는 스킬이다', () => {
  assert.match(decide({ ...base, contextTokens: 600_000 }).reason, /\/long-run:session-handoff/);
});

test('경계는 비율이 아니라 창 크기로 정해진다 — 표준 창이면 같은 토큰이 이미 초과다', () => {
  assert.match(decide({ ...base, contextLimit: 200_000 }).reason, /session-handoff 로 넘긴다/);
  assert.equal(decide({ ...base, contextLimit: 200_000, handoffRatio: 0.9 }).reason.includes('claim'), true);
});

test('기본 문턱은 운영 규약의 50% 다', () => {
  assert.equal(HANDOFF_RATIO, 0.5);
});

test('🚨 Stop 이 아닌 이벤트에서는 입을 다문다 — PostToolUse 로 배선되면 파일마다 터진다', () => {
  assert.equal(decide({ ...base, isStopEvent: false }).block, false);
  // 기본값은 Stop 이다 — 훅 입력에 이름이 없어도 판정은 돌아야 한다.
  assert.equal(decide(base).block, true);
});

// --- mod 위임 ---

// mod 가 판정한 Stop 에서 node 훅까지 판정하면 같은 멈춤을 두 번 되민다.
test('mod 가 표지를 붙인 Stop 은 mod 가 판정했다', () => {
  assert.equal(isDelegatedToMod({ hook_event_name: 'Stop', [MOD_FLAG]: true }), true);
});

// 표지가 없으면 mod 가 안 뜬 환경이다 — 그때 node 훅이 판정을 놓으면 가드가 사라진다.
test('표지가 없거나 참이 아니면 node 훅이 판정한다', () => {
  assert.equal(isDelegatedToMod({ hook_event_name: 'Stop' }), false);
  assert.equal(isDelegatedToMod({ [MOD_FLAG]: 'true' }), false);
  assert.equal(isDelegatedToMod(null), false);
});

// --- 프론티어 분류 ---

// `bd list --parent <epic> --json` 의 행 그대로다 — 의존에 막힌 티켓도 status 는 open 으로 온다.
const row = (id, extra = {}) => ({ id, status: 'open', ...extra });

const human = { labels: ['human'] };

test('막힌 데 없는 열린 티켓은 밀 수 있다', () => {
  const frontier = classifyFrontier({ children: [row('map-abcd.1'), row('map-abcd.2')], ready: [row('map-abcd.1'), row('map-abcd.2')] });
  assert.deepEqual(frontier, frontierOf(['map-abcd.1', 'map-abcd.2']));
});

// 사람이 답해야 하는 질문은 bd 의 `human` 라벨로 주차한다. `bd ready` 는 그 티켓도 내놓는다(실측) —
// 여기서 빼지 않으면 가드가 에이전트에게 질문 티켓을 claim 하라고 시킨다.
test('human 라벨 티켓은 질문이다 — ready 에 있어도 밀 수 있는 쪽에 넣지 않는다', () => {
  const frontier = classifyFrontier({
    children: [row('map-abcd.1'), row('map-abcd.3', human)],
    ready: [row('map-abcd.1'), row('map-abcd.3', human)],
  });
  assert.deepEqual(frontier, frontierOf(['map-abcd.1'], ['map-abcd.3']));
});

test('ready 에 없는 열린 티켓은 막힌 것이다', () => {
  const frontier = classifyFrontier({
    children: [row('map-abcd.1'), row('map-abcd.2'), row('map-abcd.3', human)],
    ready: [row('map-abcd.1'), row('map-abcd.3', human)],
  });
  assert.deepEqual(frontier, frontierOf(['map-abcd.1'], ['map-abcd.3'], ['map-abcd.2']));
});

// `bd ready` 는 in_progress 를 뺀다. 그것을 막힌 것으로 세면, 티켓을 claim 한 세션이 자기가 미는
// 티켓 때문에 «밀 수 있는 것이 없다» 는 판정을 받는다.
test('claim 한 티켓은 ready 에 없어도 밀 수 있는 것이다', () => {
  const frontier = classifyFrontier({ children: [row('map-abcd.1', { status: 'in_progress' })], ready: [] });
  assert.deepEqual(frontier, frontierOf(['map-abcd.1']));
});

// 자식이 하위 epic 하나뿐인 맵에서 직계만 보면, 그 epic 이 열려 있는 동안 맵 전체가 «막힘» 으로
// 읽혀 일이 남았는데도 질문 보고로 멈춘다. `bd ready --parent` 가 주는 후손은 그대로 밀 수 있다.
test('ready 로 나온 손자 티켓도 밀 수 있는 것이다 — 하위 epic 에 맵이 막히지 않는다', () => {
  const frontier = classifyFrontier({
    children: [row('map-abcd.1')],
    ready: [row('map-abcd.1.1'), row('map-abcd.1.2', human)],
  });
  assert.deepEqual(frontier, frontierOf(['map-abcd.1.1'], ['map-abcd.1.2'], ['map-abcd.1']));
});

// `bd update --claim` 은 막힌 티켓도 잡아 준다(실측). 그것을 밀 수 있다고 읽으면 가드가 막힌 일을 밀라고 시킨다.
test('🚨 claim 됐어도 열린 질문에 걸린 티켓은 막힌 것이다', () => {
  const dep = { depends_on_id: 'q', type: 'blocks' };
  const frontier = classifyFrontier({ children: [row('t', { status: 'in_progress', dependencies: [dep] }), row('q', { ...human, dependent_count: 1 })], ready: [row('q', human)] });
  assert.deepEqual(frontier.pushable, []);
  assert.deepEqual(frontier.blocked, ['t']);
});

test('discovered-from 의존은 막힌 것이 아니다', () => {
  const frontier = classifyFrontier({ children: [row('p'), row('t', { status: 'in_progress', dependencies: [{ depends_on_id: 'p', type: 'discovered-from' }] })], ready: [row('p')] });
  assert.deepEqual(frontier.pushable, ['p', 't']);
});

// 뒤로 민 것을 «막힘» 으로 말하면 무엇에 막혔는지 찾으러 간다.
test('defer 한 티켓은 막힘이 아니라 자기 칸에 둔다', () => {
  const frontier = classifyFrontier({ children: [row('d', { status: 'deferred' })], ready: [] });
  assert.deepEqual(frontier.deferred, ['d']);
  assert.deepEqual(frontier.blocked, []);
});

// --- 질문의 범위 ---

test('기다리는 티켓이 적힌 질문은 그 티켓만 세우고 나머지는 민다', () => {
  const frontier = classifyFrontier({
    children: [row('q', { ...human, dependent_count: 1 }), row('t'), row('free')],
    ready: [row('q', human), row('free')],
  });
  assert.deepEqual(frontier.pushable, ['free']);
  assert.deepEqual(frontier.blocked, ['t']);
  assert.deepEqual(frontier.unscoped, []);
});

test('🚨 의존이 0 인 질문은 맵 전체를 세운다 — 밀어도 된다는 선언은 bd dep 뿐이다', () => {
  const frontier = classifyFrontier({
    children: [row('q', { ...human, dependent_count: 0 }), row('free'), row('held', { status: 'in_progress' })],
    ready: [row('q', human), row('free')],
  });
  assert.deepEqual(frontier.pushable, []);
  assert.deepEqual(frontier.unscoped, ['q']);
  assert.deepEqual(frontier.blocked.sort(), ['free', 'held']);
  const verdict = decide({ ...base, frontier });
  assert.match(verdict.reason, /맵 전체를 세웠다/);
  assert.match(verdict.reason, /bd dep add/);
});

test('같은 질문 묶음은 한 번만 보고시킨다 — 사람이 답할 때까지 턴마다 되밀지 않는다', () => {
  const frontier = frontierOf([], ['q'], ['t']);
  const first = decide({ ...base, frontier });
  assert.equal(first.block, true);
  assert.equal(first.reported, 'q,t');
  assert.equal(decide({ ...base, marker: { ...marker, reportedWaiting: 'q,t' }, frontier }).block, false);
  assert.equal(decide({ ...base, marker: { ...marker, reportedWaiting: 'q,t' }, frontier: frontierOf([], ['q', 'q2'], ['t']) }).block, true);
});

test('위임 중이면 대기 문구가 헌장 근거로 답하는 길을 말한다', () => {
  const reason = decide({ ...base, marker: { ...marker, delegation: { since: 'x' } }, frontier: frontierOf([], ['q']) }).reason;
  assert.match(reason, /delegate-answer/);
  assert.match(reason, /헌장으로 판정되지 않는/);
  assert.match(decide({ ...base, marker: { ...marker, delegation: { since: 'x' } }, frontier: frontierOf() }).reason, /delegation-report/);
});

test('🚨 같은 맵을 다시 claim 해도 위임을 물려받고, 다른 맵은 아니다', () => {
  const on = { epic: 'map-abcd', delegation: { since: 'x' } };
  assert.deepEqual(delegationCarriedBy(on, 'map-abcd'), { delegation: on.delegation });
  assert.deepEqual(delegationCarriedBy(on, 'map-other'), {});
  assert.deepEqual(delegationCarriedBy(null, 'map-abcd'), {});
});

// --- cwd 가 옮겨 간 세션 ---

test('🚨 cwd 가 웨이브 worktree 로 옮겨도 자기 맵을 찾는다', () => {
  const here = { path: '/wave', marker: null };
  const mine = { path: '/base', marker: { epic: 'map', session: { id: 's1', since: 't' }, claimHash: 'h' } };
  assert.equal(pickOwned([here, mine], 's1', 'now', () => false).path, '/base');
});

test('다른 worktree 의 남의 맵은 고르지 않는다 — 토큰 이전 마커의 «처음 멈춘 세션» 규칙도 쓰지 않는다', () => {
  const here = { path: '/here', marker: null };
  assert.equal(pickOwned([here, { path: '/o', marker: { epic: 'map', session: { id: 's2' }, claimHash: 'h' } }], 's1', 'now', () => true), null);
  assert.equal(pickOwned([here, { path: '/l', marker: { epic: 'map' } }], 's1', 'now', () => true), null);
  assert.equal(pickOwned([{ path: '/l', marker: { epic: 'map' } }], 's1', 'now', () => false).path, '/l');
});

test('다른 worktree 에서 claim 해도 토큰을 증명하면 찾는다', () => {
  const found = pickOwned([{ path: '/here', marker: null }, { path: '/c', marker: { epic: 'map', claimHash: 'h', claimedAt: '2026-10-21T08:30:00.000Z' } }], 's1', 'now', () => true);
  assert.equal(found.changed, true);
  assert.equal(found.path, '/c');
});

test('같은 티켓이 자식과 ready 양쪽에 있어도 한 번만 센다', () => {
  const frontier = classifyFrontier({ children: [row('map-abcd.1')], ready: [row('map-abcd.1')] });
  assert.deepEqual(frontier.pushable, ['map-abcd.1']);
});

// --- 대기뿐인 프론티어 ---

const waiting = frontierOf([], ['map-abcd.3'], ['map-abcd.4']);

// 조용히 통과시키면 주차한 질문이 묻힌다. 되미는 자리가 질문을 사용자에게 올릴 유일한 자리다.
test('밀 수 있는 것이 없고 질문이 남았으면 한 번 되밀어 질문을 모아 보고하게 한다', () => {
  const verdict = decide({ ...base, frontier: waiting });
  assert.equal(verdict.block, true);
  assert.match(verdict.reason, /map-abcd\.3/);
  assert.match(verdict.reason, /모아 보고/);
  assert.match(verdict.reason, /frontier-guard\.mjs answer/);
  assert.match(verdict.reason, /사람의 답 없이 진행하지 않는다/);
  // 밀 것이 없는데 claim 하라고 하면 질문 티켓을 집는다.
  assert.doesNotMatch(verdict.reason, /--claim/);
  // 답이 오면 같은 worktree 에서 이어 밀어야 한다.
  assert.notEqual(verdict.clear, true);
});

// 인계해도 새 세션이 같은 자리에서 곧바로 멈춘다 — 탭만 하나 더 뜬다.
test('대기뿐이면 컨텍스트가 절반을 넘어도 인계가 아니라 질문 보고다', () => {
  const verdict = decide({ ...base, frontier: waiting, contextTokens: 600_000 });
  assert.match(verdict.reason, /모아 보고/);
  assert.doesNotMatch(verdict.reason, /session-handoff/);
});

// --- 밀 수 있는 것과 대기가 섞인 프론티어 ---

test('되밀 때 claim 할 후보로 대기 티켓을 내밀지 않는다', () => {
  const reason = decide({ ...base, frontier: frontierOf(['map-abcd.9'], ['map-abcd.3'], ['map-abcd.4']) }).reason;
  assert.match(reason, /1건 남았다\(map-abcd\.9\)/);
  assert.match(reason, /질문 1건/);
});

// 갈림길에서 서 버리면 그 질문과 무관한 티켓까지 함께 선다. 질문을 티켓으로 주차하고, 의존은
// 문장이 아니라 `bd dep` 으로 적어야 가드가 «무관한 티켓» 을 읽을 수 있다.
test('갈림길은 멈추는 자리가 아니라 주차하는 자리다', () => {
  const reason = decide(base).reason;
  assert.match(reason, /--labels human/);
  assert.match(reason, /bd dep add/);
  assert.match(reason, /밀 수 있는 티켓이 없을 때/);
});

// --- 프론티어가 빈 자리 ---

// 열린 자식이 0 이라는 것은 «다 했다» 일 수도, «티켓을 안 만들었다» 일 수도 있다. 가드는 그 둘을
// 못 가르므로 조용히 놓아주지 않고, 완료 조건을 읽게 한 뒤 맵이 닫힌 것을 보고서야 선언을 지운다.
test('프론티어가 비었는데 맵이 열려 있으면 완료 조건을 검증하게 한다', () => {
  const verdict = decide({ ...base, frontier: frontierOf(), epicOpen: true });
  assert.equal(verdict.block, true);
  assert.notEqual(verdict.clear, true);
  assert.match(verdict.reason, /완료 조건/);
  assert.match(verdict.reason, /아직 규정 못 한 것/);
  assert.match(verdict.reason, /bd close map-abcd/);
});

// 일한 세션이 자기 일을 참이라고 읽는 것은 자기 보고다. 판정하는 쪽을 갈아 끼운다 — 다만 리뷰어는
// 의도를 모른 채 방향을 바꿀 수 있으므로 확정된 결정을 함께 주고, 그것을 뒤집는 지적은 반영하지 않는다.
test('맵을 닫기 전 검증은 새 컨텍스트의 서브에이전트 하나가 한다', () => {
  const reason = decide({ ...base, frontier: frontierOf(), epicOpen: true }).reason;
  assert.match(reason, /서브에이전트 하나/);
  assert.match(reason, /확정된 결정/);
  assert.match(reason, /--labels human/);
});

test('프론티어가 비었어도 컨텍스트가 절반을 넘었으면 닫는 일은 다음 세션에 넘긴다', () => {
  const verdict = decide({ ...base, frontier: frontierOf(), epicOpen: true, contextTokens: 600_000 });
  assert.match(verdict.reason, /session-handoff/);
  assert.match(verdict.reason, /완료 조건/);
});

// --- 주인 세션 ---
//
// 같은 worktree 에서 다른 일로 연 세션까지 «프론티어를 밀라» 로 되밀리면 안 된다. 주인은 claim 을
// 부른 세션 하나다 — 그 세션의 트랜스크립트에만 claim 토큰 줄이 있다.

const NOW = '2026-10-21T09:00:00.000Z';
const never = () => false;
const always = () => true;

test('주인이 적힌 마커는 그 세션만 주인이다 — 기준 시각은 주인이 된 시각이다', () => {
  const owned = { epic: 'map-abcd', session: { id: 's1', since: '2026-10-21T08:00:00.000Z' }, claimHash: 'h' };
  assert.deepEqual(ownership(owned, 's1', NOW, never), { owner: true, since: '2026-10-21T08:00:00.000Z', changed: false });
  assert.deepEqual(ownership(owned, 's2', NOW, always), { owner: false, since: null, changed: false });
});

test('주인이 비었으면 claim 을 증명한 세션이 주인이 된다', () => {
  const claimed = { epic: 'map-abcd', claimHash: 'h' };
  assert.equal(ownership(claimed, 's1', NOW, always).owner, true);
  assert.deepEqual(ownership(claimed, 's2', NOW, never), { owner: false, since: null, changed: false });
});

const CLAIMED_AT = '2026-10-21T08:30:00.000Z';
const freshClaim = { epic: 'map-abcd', claimedAt: CLAIMED_AT, claimHash: 'h' };

test('🚨 claim 을 증명한 세션은 claim 한 시각부터 센다 — 첫 멈춤 전에 닫은 티켓이 빠지지 않는다', () => {
  assert.deepEqual(ownership(freshClaim, 's1', NOW, always), { owner: true, since: CLAIMED_AT, changed: true });
});

test('claim 시각이 없거나 깨졌으면 주인이 된 시각부터 센다', () => {
  assert.equal(ownership({ epic: 'map-abcd', claimHash: 'h' }, 's1', NOW, always).since, NOW);
  assert.equal(ownership({ ...freshClaim, claimedAt: '모름' }, 's1', NOW, always).since, NOW);
});

// --- 세는 기준: 주인이 적히기 전에도 status 가 센다 ---

test('주인이 적혔으면 그 기준 시각이다', () => {
  assert.equal(countingSince({ ...freshClaim, session: { id: 's1', since: NOW } }), NOW);
});

test('🚨 claim 직후 주인이 아직 안 적혔어도 claim 시각으로 센다 — 인계받은 세션 첫 턴 내내 «닫음 모름» 이던 자리다', () => {
  assert.equal(countingSince(freshClaim), CLAIMED_AT);
});

test('인계로 옮겨진 마커의 claim 시각은 앞 세션의 것이라 기준이 못 된다', () => {
  assert.equal(countingSince({ ...freshClaim, claimHash: null }), null);
});

test('마커가 없거나 토큰 이전의 마커면 기준이 없다', () => {
  assert.equal(countingSince(null), null);
  assert.equal(countingSince({ epic: 'map-abcd', claimedAt: CLAIMED_AT }), null);
});

// 트랜스크립트를 통째로 읽는 일이라 주인이 정해진 뒤에는 턴마다 하지 않는다.
test('주인이 정해진 뒤에는 증명을 다시 묻지 않는다', () => {
  let asked = 0;
  const proves = () => ++asked > 0;
  ownership({ epic: 'map-abcd', session: { id: 's1', since: NOW }, claimHash: 'h' }, 's1', NOW, proves);
  assert.equal(asked, 0);
});

// 인계로 다른 worktree 에 옮겨진 선언은 새 claim 을 기다린다 — 아무 세션도 주인으로 세우지 않는다.
test('claimHash 가 null 이면 아무도 주인이 아니다', () => {
  assert.equal(ownership({ epic: 'map-abcd', claimHash: null }, 's1', NOW, always).owner, false);
});

// 토큰이 생기기 전의 마커다. 진행 중인 맵을 끊지 않으려고 처음 멈추는 세션을 주인으로 세운다.
test('claimHash 칸 자체가 없는 마커는 처음 멈추는 세션이 주인이 된다', () => {
  assert.deepEqual(ownership({ epic: 'map-abcd' }, 's1', NOW, never), { owner: true, since: NOW, changed: true });
});

test('마커나 세션 id 가 없으면 주인이 아니다', () => {
  assert.equal(ownership(null, 's1', NOW, always).owner, false);
  assert.equal(ownership({ epic: 'map-abcd', claimHash: 'h' }, undefined, NOW, always).owner, false);
});

test('🚨 주인이 아닌 세션은 막지 않는다 — 같은 worktree 의 다른 일이다', () => {
  assert.equal(decide({ ...base, owner: false }).block, false);
  // 주인 아닌 세션의 판정이 선언을 지우면 주인이 가드를 잃는다.
  assert.notEqual(decide({ ...base, owner: false, frontier: frontierOf(), epicOpen: false }).clear, true);
});

test('owner 를 주지 않으면 주인 자리에서 본 판정이다', () => {
  assert.equal(decide(base).block, true);
});

// --- 닫은 티켓 수 — 인계의 1차 축 ---
//
// 컨텍스트 비율은 계측기가 죽으면 0% 로 떨어지는데, 그것을 «여유» 로 말하면 세션이 «계속해도 된다» 로
// 읽는다 — 창의 76% 를 쓰고도 열 티켓을 닫은 선례가 있다. bd 는 계측기가 죽어도 답하므로 닫은 수가 1차다.

const HANDING_OFF = /session-handoff 로 넘긴다/;

// `bd list --parent <epic> --all --json` 의 행 그대로다.
test('기준 시각 이후 닫힌 자식만 센다 — 앞 세션이 닫은 것은 이 세션 몫이 아니다', () => {
  const rows = [
    { id: 'a', status: 'closed', closed_at: '2026-10-21T07:59:59Z' },
    { id: 'b', status: 'closed', closed_at: '2026-10-21T08:00:00Z' },
    { id: 'c', status: 'closed', closed_at: '2026-10-21T09:30:00Z' },
  ];
  assert.equal(countClosedSince(rows, '2026-10-21T08:00:00Z'), 2);
});

// bd 의 closed_at 은 초 단위다(실측 `2026-10-21T04:40:49Z`). 밀리초 기준과 그대로 비교하면 주인이 된
// 같은 초 안에 닫은 티켓이 빠진다.
test('🚨 기준 시각과 같은 초에 닫힌 티켓도 센다 — closed_at 은 초 단위다', () => {
  assert.equal(countClosedSince([{ status: 'closed', closed_at: '2026-10-21T04:40:49Z' }], '2026-10-21T04:40:49.617Z'), 1);
});

// 0 으로 떨어뜨리면 「안 닫았다」가 돼 되미는 축이 조용히 사라진다.
test('셀 수 없으면 0 이 아니라 null(모름)이다', () => {
  assert.equal(countClosedSince(null, '2026-10-21T08:00:00Z'), null);
  assert.equal(countClosedSince([], null), null);
  assert.equal(countClosedSince([], '아무말'), null);
});

test('인계 문턱은 닫은 티켓 2건이다 — 티켓 하나가 세션의 40~50% 다', () => {
  assert.equal(HANDOFF_CLOSED_TICKETS, 2);
});

test('🚨 이 세션이 두 건을 닫았으면 컨텍스트가 여유로 보여도 넘긴다', () => {
  const verdict = decide({ ...base, closedSinceSession: 2 });
  assert.equal(verdict.block, true);
  assert.match(verdict.reason, HANDING_OFF);
  assert.match(verdict.reason, /2건을 닫았다/);
  assert.doesNotMatch(verdict.reason, /--claim/);
});

test('한 건만 닫았으면 다음 티켓으로 되밀고 지금 몇 건인지 말한다', () => {
  const verdict = decide({ ...base, closedSinceSession: 1 });
  assert.doesNotMatch(verdict.reason, HANDING_OFF);
  assert.match(verdict.reason, /1\/2건/);
});

// 0 으로 떨어뜨리면 「안 닫았다」가 돼 되미는 축이 조용히 사라진다.
test('닫은 수를 모르면 문턱을 넘은 것으로 읽지 않고, 스스로 세라고 한다', () => {
  const verdict = decide({ ...base, closedSinceSession: null });
  assert.doesNotMatch(verdict.reason, HANDING_OFF);
  assert.match(verdict.reason, /닫은 티켓 수도 모른다/);
});

test('프론티어가 비었어도 두 건을 닫았으면 닫는 일은 다음 세션에 넘긴다', () => {
  const verdict = decide({ ...base, frontier: frontierOf(), closedSinceSession: 2 });
  assert.match(verdict.reason, HANDING_OFF);
  assert.match(verdict.reason, /완료 조건/);
});

// --- 못 잰 컨텍스트 ---

test('🚨 컨텍스트를 못 쟀으면 «여유» 라고 말하지 않는다 — 계측 불가다', () => {
  const verdict = decide({ ...base, contextTokens: 0, measured: false });
  assert.equal(verdict.block, true);
  assert.match(verdict.reason, /계측 불가/);
  assert.doesNotMatch(verdict.reason, /아직 넘길 자리가 아니다/);
});

test('못 잰 값으로는 인계를 지시하지도 않는다 — 판정은 닫은 수가 한다', () => {
  assert.doesNotMatch(decide({ ...base, contextTokens: 600_000, measured: false }).reason, HANDING_OFF);
  assert.match(decide({ ...base, measured: false, closedSinceSession: 2 }).reason, HANDING_OFF);
});

test('measured 를 주지 않으면 못 잰 것이다', () => {
  const { measured: _measured, ...unmeasured } = base;
  assert.match(decide(unmeasured).reason, /계측 불가/);
});

test('대기뿐이면 두 건을 닫았어도 인계가 아니라 질문 보고다 — 새 세션도 같은 자리에서 멈춘다', () => {
  const verdict = decide({ ...base, frontier: frontierOf([], ['map-abcd.3']), closedSinceSession: 2 });
  assert.match(verdict.reason, /모아 보고/);
  assert.doesNotMatch(verdict.reason, HANDING_OFF);
});

// --- 맵 단위로 끈 티켓 수 축: 코디네이터가 웨이브마다 여러 건을 닫는 맵 ---

test('문턱은 마커가 정한다 — 옵션 없는 claim 은 2건, 끈 맵은 축이 없다', () => {
  assert.equal(handoffClosedOf({ epic: 'map-abcd' }), HANDOFF_CLOSED_TICKETS);
  assert.equal(handoffClosedOf({ epic: 'map-abcd', ticketLimit: false }), null);
  assert.equal(handoffClosedOf(null), HANDOFF_CLOSED_TICKETS);
});

test('🚨 티켓 수 축을 끈 맵은 몇 건을 닫아도 그 축으로 넘기지 않는다', () => {
  const verdict = decide({ ...base, closedSinceSession: 7, handoffClosed: null });
  assert.doesNotMatch(verdict.reason, HANDING_OFF);
  assert.match(verdict.reason, /하고 이어간다/);
  assert.doesNotMatch(verdict.reason, /티켓 2건을 닫았다/);
  assert.match(verdict.reason, /컨텍스트 50% 초과/);
});

test('끈 맵도 컨텍스트 50% 에서는 넘긴다 — 남는 축은 그것 하나다', () => {
  const verdict = decide({ ...base, contextTokens: 600_000, closedSinceSession: 7, handoffClosed: null });
  assert.match(verdict.reason, HANDING_OFF);
});

test('🚨 같은 맵을 다시 claim 하면 끈 축을 물려받는다 — 인계받은 세션이 옵션을 빠뜨려도 2건 되밂이 살아나지 않는다', () => {
  const off = { epic: 'map-abcd', ticketLimit: false };
  assert.equal(ticketLimitOf(off, 'map-abcd', []), false);
  assert.equal(ticketLimitOf(off, 'map-abcd', ['--ticket-limit']), true);
  assert.equal(ticketLimitOf(off, 'map-other', []), true);
  assert.equal(ticketLimitOf(null, 'map-abcd', ['--no-ticket-limit']), false);
  assert.equal(ticketLimitOf({ epic: 'map-abcd' }, 'map-abcd', []), true);
});

test('🚨 끈 맵에서 계측까지 죽으면 남은 축이 없다고 말한다 — 헌장의 대체 규칙으로 스스로 판정한다', () => {
  const verdict = decide({ ...base, measured: false, closedSinceSession: 7, handoffClosed: null });
  assert.match(verdict.reason, /계측 불가/);
  assert.match(verdict.reason, /티켓 수 축을 껐다/);
  assert.match(verdict.reason, /헌장/);
});

test('끈 맵의 멈춰도 되는 자리는 컨텍스트 축만 말한다 — 기본 문구는 헌장과 같은 그대로다', () => {
  assert.match(STOP_PLACE_LIST('50%')[1], /티켓 2건을 닫았다 또는 컨텍스트 50% 초과/);
  assert.doesNotMatch(STOP_PLACE_LIST('50%', null)[1], /티켓/);
  assert.match(STOP_PLACE_LIST('50%', null)[1], /컨텍스트 50% 초과/);
});

// --- 웨이브 ---

const waving = beginWave(marker, {
  runId: 'run_1',
  startedAt: '2026-10-29T06:00:00.000Z',
  tickets: [
    { id: 'map-abcd.9', dispatchId: 'ctx_a', worktree: 'id:repo::C:/w/a' },
    { id: 'map-abcd.11', dispatchId: 'ctx_b' },
  ],
});

test('웨이브를 시작하면 마커에 run 과 티켓별 dispatch 가 실리고, 원래 마커 칸은 그대로다', () => {
  const withOwner = { ...marker, session: { id: 's1', since: 'x' }, ticketLimit: false };
  const next = beginWave(withOwner, { runId: 'run_1', startedAt: 't', tickets: [{ id: 'a', dispatchId: 'd', branch: 'b' }] });
  assert.deepEqual(next.session, withOwner.session);
  assert.equal(next.ticketLimit, false);
  assert.deepEqual(next.wave, { runId: 'run_1', startedAt: 't', tickets: [{ id: 'a', dispatchId: 'd', branch: 'b' }] });
  assert.equal(withOwner.wave, undefined);
});

test('정산한 티켓은 웨이브에서 빠지고, 마지막 티켓이 빠지면 웨이브 칸이 사라진다', () => {
  const one = settleWave(waving, 'map-abcd.9');
  assert.deepEqual(pendingWave(one).map((t) => t.id), ['map-abcd.11']);
  assert.equal(one.wave.runId, 'run_1');
  const none = settleWave(one, 'map-abcd.11');
  assert.equal('wave' in none, false);
  assert.deepEqual(pendingWave(none), []);
  assert.equal(settleWave(marker, 'x'), marker);
});

test('웨이브 인자는 <runId> <티켓>=<dispatch>... 꼴이다 — 틀린 꼴은 이유와 함께 거른다', () => {
  assert.deepEqual(parseWaveArgs(['run_1', 'map.9=ctx_a', 'map.11=ctx_b']), {
    runId: 'run_1',
    tickets: [
      { id: 'map.9', dispatchId: 'ctx_a' },
      { id: 'map.11', dispatchId: 'ctx_b' },
    ],
  });
  assert.match(parseWaveArgs([]).error, /runId/);
  assert.match(parseWaveArgs(['run_1']).error, /티켓/);
  assert.match(parseWaveArgs(['run_1', 'map.9']).error, /map\.9/);
  assert.match(parseWaveArgs(['run_1', 'map.9=a', 'map.9=b']).error, /중복/);
});

test('웨이브 인자의 셋째 칸은 정산이 지울 worktree id 다 — orca id 의 :: 와 드라이브 콜론을 그대로 싣는다', () => {
  assert.deepEqual(parseWaveArgs(['run_1', 'map.9=ctx_a=repo::C:/base/wave-map-9']).tickets, [
    { id: 'map.9', dispatchId: 'ctx_a', worktreeId: 'repo::C:/base/wave-map-9' },
  ]);
  assert.match(parseWaveArgs(['run_1', 'map.9=ctx_a=w=x']).error, /map\.9/);
});

test('🚨 웨이브가 돌고 있으면 그 티켓을 claim 하라고 하지 않고, 워커의 보고를 기다리라고 되민다', () => {
  const verdict = decide({ ...base, marker: waving });
  assert.equal(verdict.block, true);
  assert.match(verdict.reason, /--wait/);
  assert.match(verdict.reason, /run_1/);
  assert.match(verdict.reason, /map-abcd\.9/);
  assert.match(verdict.reason, /wave\.mjs settle/);
  assert.match(verdict.reason, /check --run run_1 /);
  assert.doesNotMatch(verdict.reason, /frontier-guard\.mjs wave-settle/);
  assert.doesNotMatch(verdict.reason, /bd update <id> --claim/);
  // 🚨 Bash 도구는 600000ms 를 넘는 foreground 호출을 죽인다 — 대기 시한이 그보다 길면 대기가 끝나기 전에 끊긴다.
  assert.ok(Number(verdict.reason.match(/--timeout-ms (\d+)/)[1]) < 600000);
});

test('웨이브는 bd 를 못 읽어도 마커만으로 기다리라고 말한다 — 워커가 도는 동안 가드가 사라지면 안 된다', () => {
  assert.equal(decide({ ...base, marker: waving, frontier: null }).block, true);
});

test('웨이브가 돌아도 진전 없는 멈춤과 주인 아닌 세션은 통과시킨다', () => {
  assert.equal(decide({ ...base, marker: waving, stalled: true }).block, false);
  assert.equal(decide({ ...base, marker: waving, owner: false }).block, false);
});

test('🚨 같은 맵을 다시 claim 해도 웨이브를 물려받는다 — 인계받은 코디네이터가 나간 워커를 잃으면 안 된다', () => {
  assert.deepEqual(waveCarriedBy(waving, 'map-abcd'), { wave: waving.wave });
  assert.deepEqual(waveCarriedBy(waving, 'map-other'), {});
  assert.deepEqual(waveCarriedBy(marker, 'map-abcd'), {});
  assert.deepEqual(waveCarriedBy(null, 'map-abcd'), {});
});

test('웨이브가 끝나면 평소 판정으로 돌아간다', () => {
  const settled = settleWave(settleWave(waving, 'map-abcd.9'), 'map-abcd.11');
  assert.match(decide({ ...base, marker: settled }).reason, /bd update <id> --claim/);
});

// --- 웨이브 대기열 ---

const queue = { runId: 'run_1', width: 3, tickets: ['map-abcd.12', 'map-abcd.13'], baseBranch: 'main', agent: 'claude' };
const queued = setWaveQueue(waving, queue);

test('🚨 도는 웨이브에 워커를 더 적으면 남은 워커를 잃지 않고, 띄운 티켓은 대기열에서 빠진다', () => {
  const next = beginWave(queued, { runId: 'run_1', startedAt: 'later', tickets: [{ id: 'map-abcd.12', dispatchId: 'ctx_c' }] });
  assert.deepEqual(pendingWave(next).map((t) => t.id), ['map-abcd.9', 'map-abcd.11', 'map-abcd.12']);
  assert.equal(next.wave.startedAt, waving.wave.startedAt);
  assert.deepEqual(next.waveQueue.tickets, ['map-abcd.13']);
});

test('🚨 마지막 워커가 빠져도 남은 대기열은 같은 Run 으로 살아 있고, 둘 다 비면 사라진다', () => {
  const idle = settleWave(settleWave(queued, 'map-abcd.9'), 'map-abcd.11');
  assert.equal('wave' in idle, false);
  assert.equal(waveStateOf(idle).runId, 'run_1');
  assert.deepEqual(waveStateOf(idle).tickets, []);
  assert.deepEqual(waveStateOf(idle).queue.tickets, queue.tickets);
  assert.deepEqual(waveCarriedBy(idle, 'map-abcd'), { waveQueue: queue });

  assert.equal('waveQueue' in setWaveQueue(idle, { ...queue, tickets: [] }), false);
  const drained = settleWave(settleWave(setWaveQueue(waving, { ...queue, tickets: [] }), 'map-abcd.9'), 'map-abcd.11');
  assert.equal('waveQueue' in drained, false);
  assert.equal(waveStateOf(drained), null);
});

test('빈자리와 대기열이 있으면 되밀 때 채우라고 하고, 자리가 없으면 말하지 않는다', () => {
  const reason = (m) => decide({ ...base, marker: m }).reason;
  assert.match(reason(queued), /빈자리 1[\s\S]*wave\.mjs fill/);
  assert.doesNotMatch(reason(setWaveQueue(waving, { ...queue, width: 2 })), /wave\.mjs fill/);
  assert.doesNotMatch(reason(waving), /wave\.mjs fill/);
});

test('🚨 워커가 돌아도 컨텍스트가 문턱을 넘으면 새로 띄우지 않고 인계하라고 되민다', () => {
  const full = { ...base, marker: queued, measured: true, contextTokens: 600_000, contextLimit: 1_000_000 };
  for (const frontier of [base.frontier, null]) {
    const { reason } = decide({ ...full, frontier });
    assert.match(reason, /session-handoff/);
    assert.match(reason, /정산하지 않고/);
    assert.doesNotMatch(reason, /check --run/);
  }
});

test('웨이브 중에는 닫은 수가 아니라 컨텍스트로 인계하고, 컨텍스트를 못 쟀을 때만 닫은 수를 본다', () => {
  const closed = { ...base, marker: queued, closedSinceSession: 5 };
  assert.match(decide({ ...closed, measured: true, contextTokens: 100_000, contextLimit: 1_000_000 }).reason, /check --run/);
  assert.match(decide({ ...closed, measured: false }).reason, /session-handoff/);
  assert.match(decide({ ...closed, measured: false, handoffClosed: null }).reason, /check --run/);
});

test('워커 없이 대기열만 남으면 티켓을 직접 claim 하라고 하지 않고 채우라고 되민다', () => {
  const idle = settleWave(settleWave(setWaveQueue(waving, { ...queue, tickets: ['map-abcd.12'] }), 'map-abcd.9'), 'map-abcd.11');
  const frontier = { pushable: ['map-abcd.12'], questions: [], blocked: [], deferred: [], unscoped: [] };
  const { reason } = decide({ ...base, marker: idle, frontier });
  assert.match(reason, /wave\.mjs fill/);
  assert.doesNotMatch(reason, /bd update <id> --claim/);
  assert.match(decide({ ...base, marker: idle, frontier: { ...frontier, pushable: ['map-abcd.40'] } }).reason, /bd update <id> --claim/);
});

// --- 병렬로 나눌 수 있는지 먼저 본다 ---

const two = frontierOf(['map-abcd.9', 'map-abcd.11']);

test('🚨 밀 수 있는 티켓이 둘 이상이면 하나를 잡기 전에 웨이브 계획부터 내게 한다', () => {
  const verdict = decide({ ...base, frontier: two });
  assert.equal(verdict.block, true);
  assert.match(verdict.reason, /wave\.mjs start[\s\S]*--dry-run/);
  assert.match(verdict.reason, /승인/);
  assert.deepEqual(verdict.waveConsidered, ['map-abcd.9', 'map-abcd.11']);
});

test('🚨 한 번 본 묶음은 줄어들어도 다시 묻지 않고, 새 티켓이 들어오면 다시 묻는다', () => {
  const seen = { ...marker, waveConsidered: ['map-abcd.9', 'map-abcd.11', 'map-abcd.12'] };
  const again = decide({ ...base, marker: seen, frontier: two });
  assert.match(again.reason, /곧장 다음 티켓/);
  assert.equal(again.waveConsidered, undefined);
  assert.match(decide({ ...base, marker: seen, frontier: frontierOf(['map-abcd.9', 'map-abcd.40']) }).reason, /--dry-run/);
});

test('인계할 자리이거나 이미 승인받은 대기열이 있으면 새 계획을 내라고 하지 않는다', () => {
  assert.doesNotMatch(decide({ ...base, frontier: two, contextTokens: 600_000 }).reason, /--dry-run/);
  const idle = settleWave(settleWave(queued, 'map-abcd.9'), 'map-abcd.11');
  assert.doesNotMatch(decide({ ...base, marker: idle, frontier: two }).reason, /--dry-run/);
});

test('질문을 모아 보고할 때 티켓 번호만이 아니라 배경과 추천까지 적게 한다', () => {
  const { reason } = decide({ ...base, frontier: waiting });
  assert.match(reason, /배경/);
  assert.match(reason, /추천/);
});

test('컨텍스트 문턱은 잰 값으로만 넘는다', () => {
  assert.equal(contextDue({ measured: true, contextTokens: 50, contextLimit: 100 }), true);
  assert.equal(contextDue({ measured: true, contextTokens: 49, contextLimit: 100 }), false);
  assert.equal(contextDue({ measured: false, contextTokens: 99, contextLimit: 100 }), false);
});
