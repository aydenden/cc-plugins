import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { normalizeBdOutput } from '../lib/bd-shape.mjs';
import { expectedFilesOf, filesOverlap, LARGE_TICKET_MINUTES, openBlockersOf, orderProblemOf, pickNext, queuePlanOf } from '../lib/wave-queue.mjs';

const blocks = (id, status = 'open') => ({ depends_on_id: id, type: 'blocks', status });
const ticket = (id, { files, deps = [], estimate, ...rest } = {}) => ({
  id,
  status: 'open',
  dependencies: deps.map((d) => (typeof d === 'string' ? blocks(d) : d)),
  estimated_minutes: estimate,
  ...(files ? { metadata: { files } } : {}),
  ...rest,
});
const open = (...ids) => ({ pushable: ids, questions: [], blocked: [], deferred: [], unscoped: [] });
const pick = (input) => {
  const out = pickNext({ running: [], slots: 3, frontier: open(...input.queued.map((t) => t.id)), ...input });
  return { start: out.start.map((t) => t.id), waiting: Object.fromEntries(out.waiting.map((w) => [w.ticket, w.reason])) };
};

// --- 예상 파일 ---

test('예상 파일은 metadata.files 의 쉼표 목록이고, 안 적혔으면 null(모름)이다', () => {
  assert.deepEqual(expectedFilesOf(ticket('a', { files: ' ./src/a.mjs, lib\\b/ ,' })), ['src/a.mjs', 'lib/b']);
  assert.equal(expectedFilesOf(ticket('a')), null);
  assert.equal(expectedFilesOf(ticket('a', { files: ' , ' })), null);
});

test('🚨 glob 은 앞쪽 폴더 전체로 넓게 읽는다 — 좁게 읽으면 겹침을 놓친다', () => {
  assert.deepEqual(expectedFilesOf(ticket('a', { files: 'src/**/*.ts,docs/api-*.md,*.json' })), ['src', 'docs', '']);
});

test('같은 파일이거나 한쪽이 다른 쪽의 폴더면 겹치고, 이름만 비슷하면 겹치지 않는다', () => {
  assert.equal(filesOverlap(['src/a.mjs'], ['src/A.mjs']), true);
  assert.equal(filesOverlap(['src'], ['src/deep/a.mjs']), true);
  assert.equal(filesOverlap(['src/a'], ['src/ab.mjs']), false);
  assert.equal(filesOverlap([''], ['anything.md']), true);
});

test('🚨 파일을 모르는 티켓은 무엇과도 겹치는 것으로 본다', () => {
  assert.equal(filesOverlap(null, ['a']), true);
  assert.equal(filesOverlap(['a'], null), true);
});

// --- 의존 ---

test('열린 blocks 의존만 선행으로 센다 — bd show 의 실측 꼴에서', () => {
  const raw = JSON.parse(readFileSync(new URL('./fixtures/bd/1.3.4/show-with-deps.json', import.meta.url), 'utf8'));
  raw[0].dependencies[0].status = 'open';
  raw[0].dependencies[1].status = 'open';
  assert.deepEqual(openBlockersOf(normalizeBdOutput(['show', 'x'], raw).rows[0]), ['ccp-2ps.19']);
});

// --- 고르기 ---

test('순서대로 빈자리만큼 고르고 나머지는 자리를 기다린다', () => {
  const queued = [ticket('a', { files: 'a' }), ticket('b', { files: 'b' }), ticket('c', { files: 'c' })];
  const out = pick({ queued, slots: 2 });
  assert.deepEqual(out.start, ['a', 'b']);
  assert.match(out.waiting.c, /빈자리/);
});

test('🚨 막힌 티켓은 건너뛰고 다음 것을 넣으며, 무엇을 기다리는지 말한다', () => {
  const out = pick({ queued: [ticket('a', { files: 'a', deps: ['z'] }), ticket('b', { files: 'b', deps: [blocks('y', 'closed')] })], slots: 1 });
  assert.deepEqual(out.start, ['b']);
  assert.match(out.waiting.a, /z/);
});

test('🚨 도는 티켓이나 방금 고른 티켓과 파일이 겹치면 건너뛴다', () => {
  const out = pick({ running: [ticket('r', { files: 'src/x' })], queued: [ticket('a', { files: 'src' }), ticket('b', { files: 'lib' }), ticket('c', { files: 'lib/c' })] });
  assert.deepEqual(out.start, ['b']);
  assert.match(out.waiting.a, /r/);
  assert.match(out.waiting.c, /b/);
});

test('🚨 파일이 안 적힌 티켓은 혼자만 돈다', () => {
  assert.deepEqual(pick({ queued: [ticket('a'), ticket('b', { files: 'b' })] }).start, ['a']);
  const busy = pick({ running: [ticket('r', { files: 'r' })], queued: [ticket('a')] });
  assert.deepEqual(busy.start, []);
  assert.match(busy.waiting.a, /metadata/);
});

test('🚨 범위 없는 질문이 맵을 세웠거나 bd 가 밀 수 없다고 하면 띄우지 않는다', () => {
  const queued = [ticket('a', { files: 'a' })];
  assert.match(pick({ queued, frontier: { ...open(), unscoped: ['q'] } }).waiting.a, /q/);
  assert.match(pick({ queued, frontier: open() }).waiting.a, /bd ready/);
});

test('🚨 워커 이름으로 잡혔는데 도는 웨이브에 없는 티켓은 다시 띄우지 않는다 — 반쯤 뜬 워커일 수 있다', () => {
  const out = pick({ queued: [ticket('m.1', { files: 'a', status: 'in_progress', assignee: 'wave-m-1' })] });
  assert.deepEqual(out.start, []);
  assert.match(out.waiting['m.1'], /bd update m\.1 --status open --assignee ""/);
});

test('코디네이터가 잡아 둔 티켓은 막힌 것이 아니면 띄운다', () => {
  assert.deepEqual(pick({ queued: [ticket('a', { files: 'a', status: 'in_progress', assignee: 'glorp' })], frontier: open() }).start, ['a']);
});

// --- 계획의 순서 ---

test('🚨 뒤에 적은 티켓을 앞 티켓이 기다리면 순서가 틀린 것이다', () => {
  assert.match(orderProblemOf([ticket('a', { deps: ['b'] }), ticket('b')]), /a[\s\S]*b/);
  assert.equal(orderProblemOf([ticket('b'), ticket('a', { deps: ['b'] })]), null);
  assert.equal(orderProblemOf([ticket('a', { deps: ['outside'] })]), null);
});

test('추천 순서는 뒤에 걸린 일까지 합쳐 오래 걸리는 것부터이고, 선행이 늘 앞이다', () => {
  const plan = queuePlanOf([
    ticket('short', { files: 's', estimate: 10 }),
    ticket('long', { files: 'l', estimate: 40 }),
    ticket('root', { files: 'r', estimate: 15 }),
    ticket('leaf', { files: 'f', estimate: 30, deps: ['root'] }),
  ]);
  assert.deepEqual(plan.suggestedOrder, ['root', 'long', 'leaf', 'short']);
});

test('계획은 티켓마다 선행·파일·겹치는 티켓을 보인다', () => {
  const plan = queuePlanOf([ticket('a', { files: 'src', estimate: 5 }), ticket('b', { files: 'src/b', estimate: 5, deps: ['a'] })]);
  assert.deepEqual(plan.queue, [
    { ticket: 'a', estimatedMinutes: 5, blockedBy: [], files: ['src'], overlaps: ['b'] },
    { ticket: 'b', estimatedMinutes: 5, blockedBy: ['a'], files: ['src/b'], overlaps: ['a'] },
  ]);
  assert.deepEqual(plan.warnings, []);
});

test('파일·예상 시간이 빈 티켓과 계획 밖 티켓을 기다리는 티켓은 승인 전에 경고한다', () => {
  assert.match(queuePlanOf([ticket('big', { files: 'x', estimate: LARGE_TICKET_MINUTES })]).warnings.join(), /big[\s\S]*나눈다/);
  assert.deepEqual(queuePlanOf([ticket('ok', { files: 'x', estimate: LARGE_TICKET_MINUTES - 1 })]).warnings, []);
  const { warnings } = queuePlanOf([ticket('a', { deps: ['q'] }), ticket('b', { files: 'b', estimate: 5, deps: ['run'] })], ['run']);
  assert.equal(warnings.length, 3);
  assert.match(warnings.join('\n'), /a[\s\S]*혼자[\s\S]*a[\s\S]*예상 시간[\s\S]*a[\s\S]*q/);
});

test('의존이 서로 물려도 멈추지 않고 추천 순서를 낸다', () => {
  assert.equal(queuePlanOf([ticket('a', { deps: ['b'] }), ticket('b', { deps: ['a'] })]).suggestedOrder.length, 2);
});
