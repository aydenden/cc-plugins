import test from 'node:test';
import assert from 'node:assert/strict';

import { claudeCommandOf } from '../lib/cli.mjs';
import { CODE_MODE_LABEL } from '../lib/guard-core.mjs';
import { baseBranchOf, excludeAddition, heavyChecksOf, planWave, specOf, TERMINAL_SLOT, workerStartArgs, worktreeNameOf } from '../lib/wave-plan.mjs';

const ticket = {
  id: 'map-x.14',
  title: '시작 스크립트',
  description: '무엇을 만든다.',
  acceptance_criteria: '단위 테스트가 초록이다.',
  notes: '실측 기준 orca 1.4.218.',
};

test('worktree 이름은 티켓 id 에서 정해지고 git·orca 가 받는 글자만 남는다', () => {
  assert.equal(worktreeNameOf('map-x.14'), 'wave-map-x-14');
  assert.equal(worktreeNameOf('a/b c'), 'wave-a-b-c');
});

test('base-branch 는 지정이 이기고, 없으면 base 의 지금 브랜치다', () => {
  assert.equal(baseBranchOf({ flag: 'develop', head: 'main' }), 'develop');
  assert.equal(baseBranchOf({ head: 'main\n' }), 'main');
});

test('🚨 base 가 브랜치에 있지 않으면(detached) 정하지 않고 실패한다 — orca 가 origin 기본 브랜치로 떨어진다', () => {
  assert.throws(() => baseBranchOf({ head: 'HEAD' }), /--base-branch/);
  assert.throws(() => baseBranchOf({ head: '' }), /--base-branch/);
});

test('spec 은 티켓 본문·완료조건·노트를 싣고, 워커가 bd 를 안 쓰며 base 에 합치지 않는다고 말한다', () => {
  const spec = specOf({ ticket, baseBranch: 'main' });
  assert.match(spec, /map-x\.14/);
  assert.match(spec, /무엇을 만든다/);
  assert.match(spec, /단위 테스트가 초록이다/);
  assert.match(spec, /orca 1\.4\.218/);
  assert.match(spec, /bd 를 쓰지 않는다/);
  assert.match(spec, /push·merge·rebase 하지 않는다/);
  assert.match(spec, /worker_done/);
  assert.match(spec, /--outcome failed/);
});

test('완료조건 칸이 비면 본문의 완료 조건을 따르라고 말한다', () => {
  const spec = specOf({ ticket: { id: 't', title: 'x', description: '본문' }, baseBranch: 'main' });
  assert.match(spec, /본문에 적힌 완료 조건/);
  assert.doesNotMatch(spec, /## 노트/);
});

test('worker-start 인자는 new-child·이름·base-branch·Run 을 명시한다', () => {
  const args = workerStartArgs({ name: 'wave-t', spec: 's', title: 't: x', baseBranch: 'main', runId: 'run_1', agent: 'claude', model: 'm1' });
  assert.deepEqual(args, [
    'orchestration', 'worker-start',
    '--spec', 's',
    '--task-title', 't: x',
    '--worktree', 'new-child',
    '--name', 'wave-t',
    '--base-branch', 'main',
    '--agent', 'claude',
    '--model', 'm1',
    '--run', 'run_1',
  ]);
  assert.ok(!workerStartArgs({ name: 'n', spec: 's', title: 't', baseBranch: 'main', agent: 'claude' }).includes('--model'));
  assert.ok(!workerStartArgs({ name: 'n', spec: 's', title: 't', baseBranch: 'main', agent: 'claude' }).includes('--run'));
});

test('exclude 줄은 base 안에 생기는 worktree 폴더를 가리고, 이미 있으면 덧붙이지 않는다', () => {
  assert.equal(excludeAddition('', 'wave-t'), '/wave-t/\n');
  assert.equal(excludeAddition('# git\n*.log', 'wave-t'), '\n/wave-t/\n');
  assert.equal(excludeAddition('/wave-t/\n', 'wave-t'), '');
});

test('계획은 티켓마다 이름·spec·인자를 내고, 중복 티켓·빈 목록을 거부한다', () => {
  const plan = planWave({ epic: 'map-x', tickets: [ticket, { ...ticket, id: 'map-x.15' }], baseBranch: 'main', agent: 'claude' });
  assert.equal(plan.baseBranch, 'main');
  assert.match(plan.objective, /map-x/);
  assert.deepEqual(plan.workers.map((w) => w.name), ['wave-map-x-14', 'wave-map-x-15']);
  assert.ok(plan.workers.every((w) => w.args.includes('new-child')));

  assert.throws(() => planWave({ epic: 'map-x', tickets: [], baseBranch: 'main', agent: 'claude' }), /티켓/);
  assert.throws(() => planWave({ epic: 'map-x', tickets: [ticket, ticket], baseBranch: 'main', agent: 'claude' }), /중복/);
});

// --- code mode 워커 ---
//
// orca 의 --agent 기동은 실행 명령·env 를 받지 않는다. code mode 티켓은 worktree 와 claude 터미널을 직접
// 띄워 worker-start --terminal 로 넘긴다(orca 1.4.282 실측).

test('터미널을 넘기는 worker-start 는 worktree·이름·base·agent·model 대신 --terminal 을 싣는다', () => {
  const args = workerStartArgs({ name: 'wave-t', spec: 's', title: 't: x', baseBranch: 'main', runId: 'run_1', agent: 'claude', model: 'm1', terminal: 'term_1' });
  assert.deepEqual(args, ['orchestration', 'worker-start', '--spec', 's', '--task-title', 't: x', '--terminal', 'term_1', '--run', 'run_1']);
});

test('🚨 code-mode 라벨 티켓은 worktree 를 만들고 code mode claude 를 띄울 계획을 낸다 — 모델은 기동 명령에 싣는다', () => {
  const coded = { ...ticket, labels: [CODE_MODE_LABEL] };
  const plan = planWave({ epic: 'map-x', tickets: [coded, { ...ticket, id: 'map-x.15' }], baseBranch: 'main', agent: 'claude', model: 'claude-sonnet-5-5', runId: 'run_1' });
  const [code, plain] = plan.workers;

  assert.equal(code.codeMode, true);
  assert.deepEqual(code.launch.worktreeArgs, ['worktree', 'create', '--name', 'wave-map-x-14', '--branch', 'wave-map-x-14', '--base-branch', 'main']);
  assert.equal(code.launch.command, claudeCommandOf({ codeMode: true, model: 'claude-sonnet-5-5' }));
  assert.equal(code.args[code.args.indexOf('--terminal') + 1], TERMINAL_SLOT);
  assert.ok(!code.args.includes('--model'));

  assert.equal(plain.codeMode, false);
  assert.equal(plain.launch, undefined);
  assert.ok(plain.args.includes('new-child'));
});

test('🚨 code mode 는 claude 에만 있다 — 다른 에이전트로 code-mode 티켓을 띄우지 않는다', () => {
  assert.throws(
    () => planWave({ epic: 'map-x', tickets: [{ ...ticket, labels: [CODE_MODE_LABEL] }], baseBranch: 'main', agent: 'codex' }),
    /code mode[\s\S]*claude/
  );
});

test('🚨 닫힌 티켓은 계획에 넣지 않는다 — 끝난 일을 워커에게 다시 시킨다', () => {
  assert.throws(() => planWave({ epic: 'map-x', tickets: [{ ...ticket, status: 'closed' }], baseBranch: 'main', agent: 'claude' }), /닫힌/);
});

test('질문 티켓은 워커에게 맡기지 않는다', () => {
  assert.throws(() => planWave({ epic: 'map-x', tickets: [{ ...ticket, labels: ['human'] }], baseBranch: 'main', agent: 'claude' }), /질문/);
});

test('🚨 무거운 검사는 코디네이터 몫이라고 말한다 — 맵이 적은 목록이 있으면 그 목록을 싣는다', () => {
  assert.match(specOf({ ticket, baseBranch: 'main' }), /무거운 검사\(전체 테스트, 전체 빌드, e2e\)는 코디네이터가 돌린다/);
  const epic = { id: 'map-x', metadata: { heavy_checks: 'karma, dotnet test' } };
  const { workers } = planWave({ epic: 'map-x', tickets: [ticket], baseBranch: 'main', agent: 'claude', heavyChecks: heavyChecksOf(epic) });
  assert.match(workers[0].spec, /무거운 검사\(karma, dotnet test\)/);
  assert.equal(heavyChecksOf({ id: 'map-x' }), undefined);
});

test('🚨 예상 파일이 있으면 spec 에 싣고, 목록 밖의 기존 파일은 고치기 전에 묻게 한다', () => {
  const spec = specOf({ ticket: { ...ticket, metadata: { files: 'src/a.mjs,docs/' } }, baseBranch: 'main' });
  assert.match(spec, /src\/a\.mjs,docs\//);
  assert.match(spec, /다른 워커[\s\S]*orchestration ask/);
  assert.doesNotMatch(specOf({ ticket, baseBranch: 'main' }), /예상 파일/);
});
