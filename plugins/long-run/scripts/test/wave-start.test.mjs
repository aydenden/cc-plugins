import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { CODE_MODE_LABEL } from '../lib/guard-core.mjs';
import { envelopeResult } from '../lib/orca-adapter.mjs';
import { dropFromQueue, fillWave, startWave } from '../lib/wave-start.mjs';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/orca/${name}.json`, import.meta.url), 'utf8'));
const schema = fixture('agent-context-1.4.282');
const runCreated = envelopeResult(fixture('run-create'));
const readyReceipt = (dispatchId, worktreeId) => {
  const base = envelopeResult(fixture('worker-start-ready'));
  return { ...base, dispatchId, effects: base.effects.map((e) => (e.kind === 'worktree' ? { ...e, action: 'created', id: worktreeId } : e)) };
};

/** 부른 순서를 남기는 가짜 I/O. orca 를 안 부르는 경로에서는 `orcaForbidden` 으로 부르는 순간 터진다. */
function fakeDeps({ orcaForbidden = false, epic = 'map-x', wave = null, frontier, context = { measured: false }, extra = {}, gaps = false, startFails = [], codeIds = [], idleFails = false, holder, claimFails = false, createError = null, lateWorktree = null } = {}) {
  const calls = [];
  const orcaCall = (name, fn) => (...args) => {
    calls.push([name, ...args]);
    if (orcaForbidden) throw new Error(`dry-run 이 orca 를 불렀다: ${name}`);
    return fn(...args);
  };
  let started = 0;
  return {
    calls,
    deps: {
      readTicket: (id) => ({ id, title: `제목 ${id}`, description: '본문', status: 'open', estimated_minutes: 15, assignee: holder, labels: codeIds.includes(id) ? [CODE_MODE_LABEL] : [], metadata: { files: `src/${id}` }, ...extra[id] }),
      gitHead: () => 'main',
      ownName: () => 'glorp',
      claimTicket: (args) => {
        calls.push(['claim', args]);
        if (claimFails) throw new Error('issue already claimed');
      },
      epic: () => epic,
      wave: () => wave,
      frontier: () => frontier ?? { pushable: ['map-x.1', 'map-x.2', 'map-x.3', 'map-x.4'], questions: [], blocked: [], deferred: [], unscoped: [] },
      context: () => context,
      saveQueue: (queue) => calls.push(['saveQueue', queue]),
      orcaVersion: orcaCall('version', () => '1.4.282'),
      orcaSchema: orcaCall('schema', () =>
        gaps ? { ...schema, commands: schema.commands.filter((c) => c.command !== 'worktree rm') } : schema
      ),
      orca: orcaCall('orca', (args) => {
        if (args[1] === 'run-create') return runCreated;
        if (args[0] === 'worktree' && createError) throw new Error(`orca worktree create 실패\n{"ok": false, "error": {"code": "${createError}"}}`);
        if (args[0] === 'worktree') return { worktree: { id: `repo::C:/base/${args[args.indexOf('--name') + 1]}` } };
        if (args[0] === 'terminal') return { terminal: { handle: `term_${args[args.indexOf('--worktree') + 1].split('/').pop()}` } };
        started += 1;
        const terminal = args.includes('--terminal') ? args[args.indexOf('--terminal') + 1] : null;
        const name = terminal ? terminal.replace(/^term_/, '') : args[args.indexOf('--name') + 1];
        if (startFails.includes(started)) throw new Error(`worker-start 실패 ${name}`);
        return readyReceipt(`ctx_${started}`, `repo::C:/base/${name}`);
      }),
      waitTuiIdle: (handle) => {
        calls.push(['waitTuiIdle', handle]);
        if (idleFails) throw new Error(`${handle} 가 입력 대기 상태가 되지 않았다`);
      },
      awaitWorktree: (name) => {
        calls.push(['awaitWorktree', name]);
        return lateWorktree;
      },
      excludeWorktree: (name) => calls.push(['exclude', name]),
      beginWave: (runId, tickets) => calls.push(['beginWave', runId, tickets]),
    },
  };
}

test('🚨 --dry-run 은 orca 를 부르지 않고 마커·exclude 도 건드리지 않은 채 계획을 낸다', () => {
  const { deps, calls } = fakeDeps({ orcaForbidden: true });
  const out = startWave({ ticketIds: ['map-x.1', 'map-x.2'], flags: { 'dry-run': true }, deps });
  assert.equal(out.dryRun, true);
  assert.equal(out.plan.baseBranch, 'main');
  assert.deepEqual(out.plan.workers.map((w) => w.ticket), ['map-x.1', 'map-x.2']);
  assert.deepEqual(calls, []);
});

test('선언된 맵이 없으면 시작하지 않는다', () => {
  assert.throws(() => startWave({ ticketIds: ['t'], flags: {}, deps: fakeDeps({ epic: null }).deps }), /claim/);
});

test('🚨 쓰는 orca 서브커맨드가 없으면 설치 버전과 그 이름을 말하며 Run 을 만들기 전에 실패한다', () => {
  const { deps, calls } = fakeDeps({ gaps: true });
  assert.throws(() => startWave({ ticketIds: ['map-x.1'], flags: {}, deps }), /1\.4\.282[\s\S]*worktree rm/);
  assert.ok(!calls.some(([name]) => name === 'orca'));
});

test('🚨 Run 을 만들고 대기열을 적은 뒤, 워커가 뜰 때마다 dispatch·worktree 를 곧바로 적는다 — 중간에 죽어도 뜬 워커를 잃지 않게', () => {
  const { deps, calls } = fakeDeps();
  const out = startWave({ ticketIds: ['map-x.1', 'map-x.2'], flags: {}, deps });
  assert.equal(out.ok, true);
  assert.equal(out.runId, 'run_fb4934954c3b');

  const order = calls.filter(([n]) => n !== 'version' && n !== 'schema').map(([n, a]) => (n === 'orca' ? a[1] : n));
  assert.deepEqual(order, ['run-create', 'saveQueue', 'exclude', 'claim', 'worker-start', 'beginWave', 'exclude', 'claim', 'worker-start', 'beginWave']);

  const starts = calls.filter(([n, a]) => n === 'orca' && a[1] === 'worker-start').map(([, a]) => a);
  assert.ok(starts.every((a) => a[a.indexOf('--run') + 1] === 'run_fb4934954c3b'));

  const recorded = calls.filter(([n]) => n === 'beginWave');
  assert.ok(recorded.every(([, runId]) => runId === 'run_fb4934954c3b'));
  assert.deepEqual(recorded.flatMap(([, , tickets]) => tickets), [
    { id: 'map-x.1', dispatchId: 'ctx_1', worktreeId: 'repo::C:/base/wave-map-x-1' },
    { id: 'map-x.2', dispatchId: 'ctx_2', worktreeId: 'repo::C:/base/wave-map-x-2' },
  ]);
});

test('--run 을 주면 그 Run 을 쓰고 새로 만들지 않는다', () => {
  const { deps, calls } = fakeDeps();
  const out = startWave({ ticketIds: ['map-x.1'], flags: { run: 'run_given' }, deps });
  assert.equal(out.runId, 'run_given');
  assert.ok(!calls.some(([n, a]) => n === 'orca' && a[1] === 'run-create'));
});

test('🚨 워커 하나가 실패하면 더 띄우지 않고, 이미 뜬 워커만 웨이브에 적고 실패를 보고한다', () => {
  const { deps, calls } = fakeDeps({ startFails: [2] });
  const out = startWave({ ticketIds: ['map-x.1', 'map-x.2', 'map-x.3'], flags: {}, deps });
  assert.equal(out.ok, false);
  assert.deepEqual(out.started.map((s) => s.ticket), ['map-x.1']);
  assert.equal(out.failed.ticket, 'map-x.2');
  assert.deepEqual(out.notStarted, ['map-x.3']);
  const [, , tickets] = calls.find(([n]) => n === 'beginWave');
  assert.deepEqual(tickets.map((t) => t.id), ['map-x.1']);
});

test('🚨 code-mode 티켓은 worktree → code mode 터미널 → 입력 대기 → worker-start --terminal 순으로 띄운다', () => {
  const { deps, calls } = fakeDeps({ codeIds: ['map-x.2'] });
  const out = startWave({ ticketIds: ['map-x.1', 'map-x.2'], flags: {}, deps });
  assert.equal(out.ok, true);

  const order = calls.filter(([n]) => n !== 'version' && n !== 'schema').map(([n, a]) => (n === 'orca' ? a.slice(0, 2).join(' ') : n));
  assert.deepEqual(order, [
    'orchestration run-create', 'saveQueue',
    'exclude', 'claim', 'orchestration worker-start', 'beginWave',
    'exclude', 'claim', 'worktree create', 'terminal create', 'waitTuiIdle', 'orchestration worker-start',
    'beginWave',
  ]);

  const terminalCreate = calls.find(([n, a]) => n === 'orca' && a[0] === 'terminal')[1];
  assert.equal(terminalCreate[terminalCreate.indexOf('--worktree') + 1], 'id:repo::C:/base/wave-map-x-2');
  assert.match(terminalCreate[terminalCreate.indexOf('--command') + 1], /--settings .*code-mode\.json/);

  const codeStart = calls.filter(([n, a]) => n === 'orca' && a[1] === 'worker-start')[1][1];
  assert.equal(codeStart[codeStart.indexOf('--terminal') + 1], 'term_wave-map-x-2');
  assert.equal(codeStart[codeStart.indexOf('--run') + 1], 'run_fb4934954c3b');

  const [, , tickets] = calls.findLast(([n]) => n === 'beginWave');
  assert.deepEqual(tickets[0], { id: 'map-x.2', dispatchId: 'ctx_2', worktreeId: 'repo::C:/base/wave-map-x-2' });
});

test('🚨 code mode 워커가 worktree 를 만든 뒤 실패하면 그 worktree 를 실패 보고에 남긴다 — 정리할 것을 잃지 않게', () => {
  const { deps } = fakeDeps({ codeIds: ['map-x.1'], idleFails: true });
  const out = startWave({ ticketIds: ['map-x.1'], flags: {}, deps });
  assert.equal(out.ok, false);
  assert.equal(out.failed.ticket, 'map-x.1');
  assert.equal(out.failed.worktreeId, 'repo::C:/base/wave-map-x-1');
  assert.match(out.failed.error, /입력 대기/);
});

test('code mode 워커가 있는 웨이브는 터미널 기동 명령이 없는 orca 에서 Run 을 만들기 전에 막힌다', () => {
  const { deps, calls } = fakeDeps({ codeIds: ['map-x.1'] });
  const bare = { ...schema, commands: schema.commands.filter((c) => c.command !== 'worktree create') };
  deps.orcaSchema = () => bare;
  assert.throws(() => startWave({ ticketIds: ['map-x.1'], flags: {}, deps }), /worktree create/);
  assert.ok(!calls.some(([name]) => name === 'orca'));
});

// 큰 저장소에서는 orca CLI 가 worktree 생성을 기다리다 runtime_timeout 을 내도 런타임은 생성을 끝낸다(orca 1.4.x 실측).
test('🚨 code mode worktree 생성이 runtime_timeout 이면 다시 만들지 않고 늦게 생긴 worktree 로 이어 띄운다', () => {
  const { deps, calls } = fakeDeps({ codeIds: ['map-x.1'], createError: 'runtime_timeout', lateWorktree: 'repo::C:/base/wave-map-x-1' });
  const out = startWave({ ticketIds: ['map-x.1', 'map-x.2'], flags: {}, deps });
  assert.equal(out.ok, true);
  assert.deepEqual(out.started.map((s) => s.ticket), ['map-x.1', 'map-x.2']);
  assert.equal(calls.filter(([n, a]) => n === 'orca' && a[0] === 'worktree').length, 1);
  assert.deepEqual(calls.filter(([n]) => n === 'awaitWorktree'), [['awaitWorktree', 'wave-map-x-1']]);
});

test('늦게도 안 생기면 원래 오류로 실패하고, 다른 오류는 기다리지 않는다', () => {
  const gone = fakeDeps({ codeIds: ['map-x.1'], createError: 'runtime_timeout' });
  assert.match(startWave({ ticketIds: ['map-x.1'], flags: {}, deps: gone.deps }).failed.error, /runtime_timeout/);
  const denied = fakeDeps({ codeIds: ['map-x.1'], createError: 'branch_exists', lateWorktree: 'repo::C:/base/wave-map-x-1' });
  assert.match(startWave({ ticketIds: ['map-x.1'], flags: {}, deps: denied.deps }).failed.error, /branch_exists/);
  assert.ok(!denied.calls.some(([n]) => n === 'awaitWorktree'));
});

test('--dry-run 은 code mode 워커의 기동 명령을 보여 준다', () => {
  const { deps } = fakeDeps({ orcaForbidden: true, codeIds: ['map-x.1'] });
  const out = startWave({ ticketIds: ['map-x.1'], flags: { 'dry-run': true }, deps });
  const [worker] = out.plan.workers;
  assert.equal(worker.codeMode, true);
  assert.match(worker.launch.command, /code-mode\.json/);
});

test('첫 워커부터 실패하면 웨이브를 열지 않는다 — 기다릴 워커가 없다', () => {
  const { deps, calls } = fakeDeps({ startFails: [1] });
  const out = startWave({ ticketIds: ['map-x.1'], flags: {}, deps });
  assert.equal(out.ok, false);
  assert.ok(!calls.some(([n]) => n === 'beginWave'));
});

test('🚨 워커를 띄우기 전에 티켓을 그 worktree 이름으로 claim 한다', () => {
  const { deps, calls } = fakeDeps({ holder: 'glorp' });
  startWave({ ticketIds: ['map-x.1'], flags: {}, deps });
  assert.deepEqual(calls.find(([n]) => n === 'claim')[1], ['update', 'map-x.1', '--claim', '--assignee', 'wave-map-x-1', '--actor', 'glorp']);
});

test('🚨 남이 잡은 티켓이 섞이면 dry-run 부터 막고 Run 을 만들지 않는다', () => {
  for (const flags of [{ 'dry-run': true }, {}]) {
    const { deps, calls } = fakeDeps({ holder: 'wumpus' });
    assert.throws(() => startWave({ ticketIds: ['map-x.1'], flags, deps }), /wumpus/);
    assert.deepEqual(calls, []);
  }
});

test('claim 이 실패하면 워커를 띄우지 않는다', () => {
  const { deps, calls } = fakeDeps({ claimFails: true });
  const out = startWave({ ticketIds: ['map-x.1'], flags: {}, deps });
  assert.match(out.failed.error, /already claimed/);
  assert.equal(out.failed.release, undefined);
  assert.ok(!calls.some(([n, a]) => n === 'orca' && a[1] === 'worker-start'));
});

test('claim 뒤 워커 기동이 실패하면 티켓을 놓는 명령을 보고한다', () => {
  const out = startWave({ ticketIds: ['map-x.1'], flags: {}, deps: fakeDeps({ startFails: [1] }).deps });
  assert.match(out.failed.release, /bd update map-x\.1 --status open --assignee ""/);
});

test('계획은 티켓의 예상 시간을 싣는다', () => {
  const out = startWave({ ticketIds: ['map-x.1'], flags: { 'dry-run': true }, deps: fakeDeps().deps });
  assert.equal(out.plan.workers[0].estimatedMinutes, 15);
});

// --- 빈자리 채우기 ---

const deps1 = (id) => ({ dependencies: [{ depends_on_id: id, type: 'blocks', status: 'open' }] });
const running = (tickets, queue) => ({ runId: 'run_live', tickets: tickets.map((id) => ({ id, dispatchId: `ctx_${id}` })), ...(queue ? { queue } : {}) });
const queueOf = (tickets, width = 2) => ({ runId: 'run_live', width, tickets, baseBranch: 'develop', agent: 'claude', model: 'm1' });
const startsOf = (calls) => calls.filter(([n, a]) => n === 'orca' && a[1] === 'worker-start').map(([, a]) => a);

test('--width 만큼만 띄우고 나머지는 순서대로 대기열에 남긴다', () => {
  const { deps, calls } = fakeDeps();
  const out = startWave({ ticketIds: ['map-x.1', 'map-x.2', 'map-x.3'], flags: { width: '2' }, deps });
  assert.deepEqual(out.started.map((s) => s.ticket), ['map-x.1', 'map-x.2']);
  assert.deepEqual(out.queue, ['map-x.3']);
  assert.match(out.waiting[0].reason, /빈자리/);
  assert.deepEqual(calls.find(([n]) => n === 'saveQueue')[1], { runId: 'run_fb4934954c3b', width: 2, tickets: ['map-x.1', 'map-x.2', 'map-x.3'], baseBranch: 'main', agent: 'claude' });
});

test('--width 는 1 이상의 정수다', () => {
  for (const width of ['0', 'x', '1.5', true]) assert.throws(() => startWave({ ticketIds: ['map-x.1'], flags: { width }, deps: fakeDeps().deps }), /--width/);
});

test('🚨 워커 하나가 도는 채로 fill 은 대기열의 다음 티켓을 같은 Run·같은 조건으로 띄운다', () => {
  const { deps, calls } = fakeDeps({ wave: running(['map-x.1'], queueOf(['map-x.2', 'map-x.3'])) });
  const out = fillWave({ flags: {}, deps });
  assert.deepEqual(out.started.map((s) => s.ticket), ['map-x.2']);
  assert.deepEqual(out.queue, ['map-x.3']);
  const [args] = startsOf(calls);
  assert.equal(args[args.indexOf('--run') + 1], 'run_live');
  assert.equal(args[args.indexOf('--base-branch') + 1], 'develop');
  assert.equal(args[args.indexOf('--model') + 1], 'm1');
  assert.ok(!calls.some(([n, a]) => n === 'orca' && a[1] === 'run-create'));
});

test('🚨 막혔거나 도는 티켓과 파일이 겹치면 건너뛰고, 넣을 것이 없으면 자리를 비워 둔다', () => {
  const extra = { 'map-x.2': deps1('map-x.1'), 'map-x.3': { metadata: { files: 'src/map-x.1/deep' } } };
  const one = fillWave({ flags: {}, deps: fakeDeps({ extra, wave: running(['map-x.1'], queueOf(['map-x.2', 'map-x.3', 'map-x.4'])) }).deps });
  assert.deepEqual(one.started.map((s) => s.ticket), ['map-x.4']);

  const { deps, calls } = fakeDeps({ extra, wave: running(['map-x.1'], queueOf(['map-x.2', 'map-x.3'])) });
  const none = fillWave({ flags: {}, deps });
  assert.equal(none.ok, true);
  assert.deepEqual(none.started, []);
  assert.deepEqual(none.waiting.map((w) => w.ticket), ['map-x.2', 'map-x.3']);
  assert.ok(!calls.some(([n]) => n === 'orca'));
});

test('도는 웨이브에 start 하면 승인받은 티켓이 대기열 뒤에 붙고 폭은 그대로다', () => {
  const { deps, calls } = fakeDeps({ wave: running(['map-x.1'], queueOf(['map-x.2'], 1)) });
  const out = startWave({ ticketIds: ['map-x.3'], flags: {}, deps });
  assert.deepEqual(out.started, []);
  assert.deepEqual(calls.find(([n]) => n === 'saveQueue')[1], queueOf(['map-x.2', 'map-x.3'], 1));
});

test('🚨 이미 돌거나 대기 중인 티켓을 또 넣거나 다른 Run 을 대면 거부한다', () => {
  const wave = running(['map-x.1'], queueOf(['map-x.2']));
  const start = (ticketIds, flags = {}) => () => startWave({ ticketIds, flags, deps: fakeDeps({ wave }).deps });
  assert.throws(start(['map-x.1']), /map-x\.1/);
  assert.throws(start(['map-x.2']), /map-x\.2/);
  assert.throws(start(['map-x.3'], { run: 'run_other' }), /run_live/);
});

test('🚨 순서가 거꾸로면 dry-run 부터 막고 추천 순서를 말한다', () => {
  const { deps, calls } = fakeDeps({ extra: { 'map-x.1': deps1('map-x.2') } });
  assert.throws(() => startWave({ ticketIds: ['map-x.1', 'map-x.2'], flags: { 'dry-run': true }, deps }), /map-x\.2 map-x\.1/);
  assert.deepEqual(calls, []);
});

test('🚨 지금 띄울 수 있는 티켓이 하나도 없으면 사유를 말하고 Run 을 만들지 않는다', () => {
  const { deps, calls } = fakeDeps({ extra: { 'map-x.1': deps1('map-x.9') } });
  assert.throws(() => startWave({ ticketIds: ['map-x.1'], flags: {}, deps }), /map-x\.9/);
  assert.deepEqual(calls, []);
});

test('--dry-run 은 순서의 근거·추천 순서·경고와 지금 뜰 티켓을 보인다', () => {
  const { deps } = fakeDeps({ orcaForbidden: true, extra: { 'map-x.2': deps1('map-x.1') } });
  const { plan } = startWave({ ticketIds: ['map-x.1', 'map-x.2'], flags: { 'dry-run': true, width: '2' }, deps });
  assert.equal(plan.width, 2);
  assert.deepEqual(plan.queue.map((q) => [q.ticket, q.blockedBy, q.files]), [['map-x.1', [], ['src/map-x.1']], ['map-x.2', ['map-x.1'], ['src/map-x.2']]]);
  assert.deepEqual(plan.suggestedOrder, ['map-x.1', 'map-x.2']);
  assert.deepEqual(plan.warnings, []);
  assert.deepEqual(plan.startNow, ['map-x.1']);
});

test('🚨 컨텍스트가 인계 문턱을 넘었으면 새 워커를 띄우지 않는다', () => {
  const { deps, calls } = fakeDeps({ context: { measured: true, contextTokens: 60, contextLimit: 100 }, wave: running(['map-x.1'], queueOf(['map-x.2'])) });
  assert.throws(() => fillWave({ flags: {}, deps }), /session-handoff/);
  assert.deepEqual(calls, []);
});

const filled = (percent, extra = {}) => ({ measured: true, contextTokens: percent * 10_000, contextLimit: 1_000_000, ...extra });

test('🚨 웨이브를 처음 시작할 때는 컨텍스트 35% 부터 인계를 먼저 시키고, 계획은 그 사실과 함께 보인다', () => {
  const first = fakeDeps({ context: filled(35) });
  assert.throws(() => startWave({ ticketIds: ['map-x.1'], flags: {}, deps: first.deps }), /35%[\s\S]*session-handoff[\s\S]*승인을 다시 받지 않는다/);
  assert.deepEqual(first.calls, []);
  assert.match(startWave({ ticketIds: ['map-x.1'], flags: { 'dry-run': true }, deps: first.deps }).plan.handoffFirst, /session-handoff/);

  const roomy = fakeDeps({ context: filled(34) });
  assert.equal(startWave({ ticketIds: ['map-x.1'], flags: {}, deps: roomy.deps }).ok, true);
  assert.equal(startWave({ ticketIds: ['map-x.1'], flags: { 'dry-run': true }, deps: roomy.deps }).plan.handoffFirst, undefined);
});

test('도는 웨이브에 더하거나 채울 때는 35% 가 아니라 50% 다', () => {
  const wave = running(['map-x.1'], queueOf(['map-x.2'], 3));
  assert.equal(fillWave({ flags: {}, deps: fakeDeps({ wave, context: filled(45) }).deps }).ok, true);
  assert.equal(startWave({ ticketIds: ['map-x.3'], flags: {}, deps: fakeDeps({ wave, context: filled(45) }).deps }).ok, true);
});

// 모델 이름에 창 크기가 없으면 200k 로 추정한다 — 그 추정으로 재면 1M 세션이 7만 토큰에서 인계당한다.
test('🚨 창 크기를 추정한 값으로는 35% 문턱을 적용하지 않는다', () => {
  const { deps } = fakeDeps({ context: { measured: true, windowGuessed: true, contextTokens: 80_000, contextLimit: 200_000 } });
  assert.equal(startWave({ ticketIds: ['map-x.1'], flags: {}, deps }).ok, true);
});

test('bd 를 못 읽었으면 띄우지 않는다 — 막힌 티켓을 가릴 수 없다', () => {
  const { deps } = fakeDeps({ wave: running(['map-x.1'], queueOf(['map-x.2'])) });
  deps.frontier = () => null;
  assert.throws(() => fillWave({ flags: {}, deps }), /bd/);
});

test('fill 은 그사이 닫힌 티켓을 대기열에서 빼고, 남이 잡은 티켓은 건너뛴다', () => {
  const extra = { 'map-x.2': { status: 'closed' }, 'map-x.3': { assignee: 'wumpus' } };
  const { deps, calls } = fakeDeps({ extra, wave: running(['map-x.1'], queueOf(['map-x.2', 'map-x.3', 'map-x.4'])) });
  const out = fillWave({ flags: {}, deps });
  assert.deepEqual(calls.find(([n]) => n === 'saveQueue')[1].tickets, ['map-x.3', 'map-x.4']);
  assert.deepEqual(out.started.map((s) => s.ticket), ['map-x.4']);
  assert.match(out.waiting[0].reason, /wumpus/);
});

test('🚨 워커가 뜬 뒤 마커에 못 적으면 그 dispatch 를 실패 보고에 남긴다', () => {
  const { deps } = fakeDeps();
  deps.beginWave = () => {
    throw new Error('마커 잠김');
  };
  const { failed } = startWave({ ticketIds: ['map-x.1'], flags: {}, deps });
  assert.equal(failed.dispatchId, 'ctx_1');
  assert.equal(failed.worktreeId, 'repo::C:/base/wave-map-x-1');
});

test('기동에 실패한 티켓은 대기열에 남는다', () => {
  const out = startWave({ ticketIds: ['map-x.1', 'map-x.2'], flags: {}, deps: fakeDeps({ startFails: [1] }).deps });
  assert.deepEqual(out.queue, ['map-x.1', 'map-x.2']);
});

test('drop 은 승인한 계획에서 티켓을 빼고, 대기열에 없는 티켓은 거부한다', () => {
  const { deps, calls } = fakeDeps({ wave: running(['map-x.1'], queueOf(['map-x.2', 'map-x.3'])) });
  assert.deepEqual(dropFromQueue({ ticketIds: ['map-x.2'], deps }).queue, ['map-x.3']);
  assert.deepEqual(calls, [['saveQueue', queueOf(['map-x.3'])]]);
  assert.throws(() => dropFromQueue({ ticketIds: ['map-x.1'], deps }), /map-x\.1/);
});
