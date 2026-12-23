import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { CODE_MODE_LABEL } from '../lib/guard-core.mjs';
import { envelopeResult } from '../lib/orca-adapter.mjs';
import { startWave } from '../lib/wave-start.mjs';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/orca/${name}.json`, import.meta.url), 'utf8'));
const schema = fixture('agent-context-1.4.282');
const runCreated = envelopeResult(fixture('run-create'));
const readyReceipt = (dispatchId, worktreeId) => {
  const base = envelopeResult(fixture('worker-start-ready'));
  return { ...base, dispatchId, effects: base.effects.map((e) => (e.kind === 'worktree' ? { ...e, action: 'created', id: worktreeId } : e)) };
};

/** 부른 순서를 남기는 가짜 I/O. orca 를 안 부르는 경로에서는 `orcaForbidden` 으로 부르는 순간 터진다. */
function fakeDeps({ orcaForbidden = false, epic = 'map-x', waveRun = null, gaps = false, startFails = [], codeIds = [], idleFails = false, holder, claimFails = false } = {}) {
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
      readTicket: (id) => ({ id, title: `제목 ${id}`, description: '본문', status: 'open', estimated_minutes: 15, assignee: holder, labels: codeIds.includes(id) ? [CODE_MODE_LABEL] : [] }),
      gitHead: () => 'main',
      ownName: () => 'glorp',
      claimTicket: (args) => {
        calls.push(['claim', args]);
        if (claimFails) throw new Error('issue already claimed');
      },
      epic: () => epic,
      pendingWaveRun: () => waveRun,
      orcaVersion: orcaCall('version', () => '1.4.282'),
      orcaSchema: orcaCall('schema', () =>
        gaps ? { ...schema, commands: schema.commands.filter((c) => c.command !== 'worktree rm') } : schema
      ),
      orca: orcaCall('orca', (args) => {
        if (args[1] === 'run-create') return runCreated;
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

test('선언된 맵이 없거나 정산 안 된 웨이브가 있으면 시작하지 않는다', () => {
  assert.throws(() => startWave({ ticketIds: ['t'], flags: {}, deps: fakeDeps({ epic: null }).deps }), /claim/);
  assert.throws(() => startWave({ ticketIds: ['t'], flags: {}, deps: fakeDeps({ waveRun: 'run_old' }).deps }), /run_old/);
});

test('🚨 쓰는 orca 서브커맨드가 없으면 설치 버전과 그 이름을 말하며 Run 을 만들기 전에 실패한다', () => {
  const { deps, calls } = fakeDeps({ gaps: true });
  assert.throws(() => startWave({ ticketIds: ['map-x.1'], flags: {}, deps }), /1\.4\.282[\s\S]*worktree rm/);
  assert.ok(!calls.some(([name]) => name === 'orca'));
});

test('Run 을 만들고 티켓마다 exclude 뒤 워커를 띄운 다음, 웨이브를 dispatch·worktree 와 함께 적는다', () => {
  const { deps, calls } = fakeDeps();
  const out = startWave({ ticketIds: ['map-x.1', 'map-x.2'], flags: {}, deps });
  assert.equal(out.ok, true);
  assert.equal(out.runId, 'run_fb4934954c3b');

  const order = calls.filter(([n]) => n !== 'version' && n !== 'schema').map(([n, a]) => (n === 'orca' ? a[1] : n));
  assert.deepEqual(order, ['run-create', 'exclude', 'claim', 'worker-start', 'exclude', 'claim', 'worker-start', 'beginWave']);

  const starts = calls.filter(([n, a]) => n === 'orca' && a[1] === 'worker-start').map(([, a]) => a);
  assert.ok(starts.every((a) => a[a.indexOf('--run') + 1] === 'run_fb4934954c3b'));

  const [, runId, tickets] = calls.find(([n]) => n === 'beginWave');
  assert.equal(runId, 'run_fb4934954c3b');
  assert.deepEqual(tickets, [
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
    'orchestration run-create',
    'exclude', 'claim', 'orchestration worker-start',
    'exclude', 'claim', 'worktree create', 'terminal create', 'waitTuiIdle', 'orchestration worker-start',
    'beginWave',
  ]);

  const terminalCreate = calls.find(([n, a]) => n === 'orca' && a[0] === 'terminal')[1];
  assert.equal(terminalCreate[terminalCreate.indexOf('--worktree') + 1], 'id:repo::C:/base/wave-map-x-2');
  assert.match(terminalCreate[terminalCreate.indexOf('--command') + 1], /--settings .*code-mode\.json/);

  const codeStart = calls.filter(([n, a]) => n === 'orca' && a[1] === 'worker-start')[1][1];
  assert.equal(codeStart[codeStart.indexOf('--terminal') + 1], 'term_wave-map-x-2');
  assert.equal(codeStart[codeStart.indexOf('--run') + 1], 'run_fb4934954c3b');

  const [, , tickets] = calls.find(([n]) => n === 'beginWave');
  assert.deepEqual(tickets[1], { id: 'map-x.2', dispatchId: 'ctx_2', worktreeId: 'repo::C:/base/wave-map-x-2' });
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
