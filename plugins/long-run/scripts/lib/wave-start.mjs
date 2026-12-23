/**
 * 웨이브 기동의 순서 — 계획 → orca 점검 → Run → 대기열 기록 → (티켓 claim → 워커 기동 → 마커에 기록)을 빈자리만큼.
 * 처음 시작(`startWave`)과 빈자리 채우기(`fillWave`)가 같은 길을 탄다. I/O 는 전부 주입받는다(`wave.mjs` 가 실제
 * bd·git·orca·가드를 꽂는다).
 */
import { contextDue, HANDOFF_SKILL } from './guard-core.mjs';
import { capabilityGaps, requiredCapabilities, runIdOf, workerReceiptOf } from './orca-adapter.mjs';
import { releaseCommand, waveClaimArgs } from './ticket.mjs';
import { baseBranchOf, planWave, TERMINAL_SLOT } from './wave-plan.mjs';
import { orderProblemOf, pickNext, queuePlanOf } from './wave-queue.mjs';

/**
 * 워커 하나를 띄우고 영수증을 낸다. code mode 워커는 worktree → claude 터미널 → 입력 대기 → 그 터미널을
 * 넘기는 worker-start 순이다. 만든 worktree 는 실패해도 `worktreeId` 로 알린다 — 정리할 것을 잃지 않게.
 */
function launchWorker(worker, deps) {
  if (!worker.codeMode) return { receipt: workerReceiptOf(deps.orca(worker.args)) };
  const worktreeId = deps.orca(worker.launch.worktreeArgs)?.worktree?.id;
  if (!worktreeId) throw new Error('worktree create 영수증에 worktree id 가 없다');
  try {
    const handle = deps.orca(['terminal', 'create', '--worktree', `id:${worktreeId}`, '--title', worker.title, '--command', worker.launch.command])?.terminal?.handle;
    if (!handle) throw new Error('terminal create 영수증에 터미널 handle 이 없다');
    // 입력 대기 전에 넘기면 worker-start 가 보낸 과업이 기동 중인 TUI 에 유실된다.
    deps.waitTuiIdle(handle);
    const receipt = workerReceiptOf(deps.orca(worker.args.map((a) => (a === TERMINAL_SLOT ? handle : a))));
    return { receipt: { ...receipt, worktreeId: receipt.worktreeId ?? worktreeId } };
  } catch (error) {
    error.worktreeId = worktreeId;
    throw error;
  }
}

/** 동시 실행 수. 지정이 없으면 이미 승인받은 폭, 처음이면 준 티켓 전부다. */
function widthOf(flag, approved, count) {
  if (flag === undefined) return approved ?? count;
  const width = Number(flag);
  if (flag === true || !Number.isInteger(width) || width < 1) throw new Error('--width 는 1 이상의 정수다 — 동시에 돌릴 워커 수.');
  return width;
}

function requireMap(deps) {
  const epic = deps.epic();
  if (!epic) throw new Error('이 worktree 에 선언된 맵이 없다 — frontier-guard claim <맵> 뒤에 웨이브를 연다.');
  return epic;
}

/**
 * 대기열에서 빈자리만큼 띄운다.
 *
 * @param {{epic: string, queued: object[], wave: object | null, settings: {width: number, baseBranch: string, agent: string, model?: string, runId?: string}, dryRun: boolean, deps: object}} input
 */
function launchNext({ epic, queued, wave, settings, dryRun, deps }) {
  const { width, baseBranch, agent, model } = settings;
  const input = { epic, tickets: queued, baseBranch, agent, model };
  const draft = queued.length ? planWave(input) : { objective: '', workers: [] };
  const frontier = deps.frontier();
  if (!frontier) throw new Error('bd 에서 맵을 못 읽었다 — 막힌 티켓을 가릴 수 없어 띄우지 않는다. frontier-guard status 로 원인을 본다.');

  const own = deps.ownName();
  const claims = new Map();
  const heldByOther = [];
  for (const [i, ticket] of queued.entries()) {
    try {
      claims.set(ticket.id, waveClaimArgs({ ticket, name: draft.workers[i].name, own }));
    } catch (error) {
      heldByOther.push({ ticket: ticket.id, reason: error.message });
    }
  }
  const running = (wave?.tickets ?? []).map((t) => deps.readTicket(t.id));
  const picked = pickNext({ queued: queued.filter((t) => claims.has(t.id)), running, slots: Math.max(0, width - running.length), frontier });
  const waiting = [...heldByOther, ...picked.waiting];
  const startIds = picked.start.map((t) => t.id);

  if (dryRun) {
    // 승인용 출력이라 spec 을 인자 안에 한 번 더 싣지 않는다.
    const workers = draft.workers.map((w) => ({ ...w, args: w.args.map((a) => (a === w.spec ? '<spec>' : a)) }));
    const order = queuePlanOf(queued, running.map((t) => t.id));
    return { dryRun: true, plan: { objective: draft.objective, baseBranch, width, running: running.map((t) => t.id), ...order, startNow: startIds, waiting, workers } };
  }

  const context = deps.context();
  if (contextDue(context)) {
    throw new Error(`컨텍스트가 인계 문턱을 넘었다(${Math.round((context.contextTokens / context.contextLimit) * 100)}%) — 새 워커를 띄우지 않고 ${HANDOFF_SKILL} 로 넘긴다. 도는 워커와 대기열은 새 세션이 이어받는다.`);
  }
  if (!startIds.length && !wave) {
    throw new Error(`지금 띄울 수 있는 티켓이 없다 — ${waiting.map((w) => `${w.ticket}: ${w.reason}`).join(' / ')}`);
  }
  if (startIds.length) {
    const gaps = capabilityGaps(deps.orcaSchema(), requiredCapabilities({ codeMode: draft.workers.some((w) => w.codeMode) }));
    if (gaps.length) {
      throw new Error(`설치된 orca(${deps.orcaVersion()})에 웨이브가 쓰는 명령이 없다: ${gaps.join(', ')}. orca 를 갱신하거나 어댑터(lib/orca-adapter.mjs)를 그 버전에 맞춘다.`);
    }
  }

  const runId = settings.runId ?? runIdOf(deps.orca(['orchestration', 'run-create', '--objective', draft.objective]));
  // 워커보다 먼저 적는다 — 띄우다 죽어도 승인받은 나머지가 남는다.
  deps.saveQueue({ runId, width, tickets: queued.map((t) => t.id), baseBranch, agent, ...(model ? { model } : {}) });
  const workers = startIds.length ? planWave({ ...input, tickets: picked.start, runId }).workers : [];

  const started = [];
  let failed = null;
  for (const worker of workers) {
    deps.excludeWorktree(worker.name);
    let claimed = false;
    try {
      // 워커를 띄우기 전에 잡는다 — 잡지 못한 티켓에 워커를 붙이지 않고, 시작 시각에 기동 시간까지 든다.
      deps.claimTicket(claims.get(worker.ticket));
      claimed = true;
      const { receipt } = launchWorker(worker, deps);
      if (!receipt.ready) {
        throw Object.assign(new Error(`worker-start 가 ready 가 아니다(단계 ${receipt.stage}): ${JSON.stringify(receipt)}`), { worktreeId: receipt.worktreeId });
      }
      // 뜬 즉시 적는다 — 다 띄운 뒤에 한 번 적으면 그 사이에 죽었을 때 아무도 기다리지 않는 워커가 남는다.
      try {
        deps.beginWave(runId, [{ id: worker.ticket, dispatchId: receipt.dispatchId, ...(receipt.worktreeId ? { worktreeId: receipt.worktreeId } : {}) }]);
      } catch (error) {
        throw Object.assign(error, { worktreeId: receipt.worktreeId, dispatchId: receipt.dispatchId });
      }
      started.push({ ticket: worker.ticket, name: worker.name, codeMode: worker.codeMode, ...receipt });
    } catch (error) {
      // 🚨 재시도하지 않는다 — 반쯤 뜬 워커가 있을 수 있고, 같은 티켓에 둘을 띄우면 안 된다.
      failed = { ticket: worker.ticket, name: worker.name, error: error.message, ...(error.worktreeId ? { worktreeId: error.worktreeId } : {}), ...(error.dispatchId ? { dispatchId: error.dispatchId } : {}), ...(claimed ? { release: releaseCommand(worker.ticket) } : {}) };
      break;
    }
  }

  const launched = new Set(started.map((s) => s.ticket));
  return {
    ok: !failed,
    runId,
    baseBranch,
    width,
    started,
    ...(failed ? { failed } : {}),
    notStarted: startIds.filter((id) => !launched.has(id) && id !== failed?.ticket),
    waiting,
    queue: queued.map((t) => t.id).filter((id) => !launched.has(id)),
  };
}

/**
 * 승인받은 티켓을 순서대로 대기열에 넣고 동시 실행 수만큼 띄운다. 이미 도는 웨이브가 있으면 그 대기열 뒤에 붙인다.
 *
 * @param {{ticketIds: string[], flags: {width?: string, run?: string, 'base-branch'?: string, agent?: string, model?: string, 'dry-run'?: boolean}, deps: {
 *   readTicket: (id: string) => object, gitHead: () => string, epic: () => string|null,
 *   wave: () => {runId: string, tickets: object[], queue?: object}|null, frontier: () => object|null,
 *   context: () => {measured: boolean, contextTokens?: number, contextLimit?: number},
 *   orca: (args: string[]) => object, orcaSchema: () => object, orcaVersion: () => string,
 *   waitTuiIdle: (handle: string) => void,
 *   ownName: () => string|null, claimTicket: (args: string[]) => void, excludeWorktree: (name: string) => void,
 *   saveQueue: (queue: object) => void, beginWave: (runId: string, tickets: object[]) => void,
 * }}} input
 * @returns {object} `--dry-run` 이면 `{dryRun, plan}`, 아니면 `{ok, runId, width, started, failed?, notStarted, waiting, queue}`
 */
export function startWave({ ticketIds, flags, deps }) {
  const epic = requireMap(deps);
  const wave = deps.wave();
  if (wave && flags.run && String(flags.run) !== wave.runId) throw new Error(`웨이브 ${wave.runId} 가 아직 돈다 — 티켓은 그 Run 에 더한다. --run 을 뺀다.`);
  const before = wave?.queue?.tickets ?? [];
  const twice = ticketIds.filter((id) => before.includes(id) || wave?.tickets.some((t) => t.id === id));
  if (twice.length) throw new Error(`${twice.join(', ')} 는 이미 돌고 있거나 대기열에 있다.`);

  const added = ticketIds.map((id) => deps.readTicket(id));
  const settings = {
    width: widthOf(flags.width, wave?.queue?.width, (wave?.tickets.length ?? 0) + ticketIds.length),
    baseBranch: flags['base-branch'] || !wave?.queue ? baseBranchOf({ flag: flags['base-branch'], head: deps.gitHead() }) : wave.queue.baseBranch,
    agent: flags.agent ? String(flags.agent) : (wave?.queue?.agent ?? 'claude'),
    model: flags.model ?? wave?.queue?.model,
    runId: wave?.runId ?? (flags.run ? String(flags.run) : undefined),
  };
  // 계획은 orca 를 부르기 전에 따진다 — 티켓·순서·담당자 문제로 죽을 웨이브가 Run 부터 만들지 않게.
  const own = deps.ownName();
  for (const [i, worker] of planWave({ epic, tickets: added, ...settings }).workers.entries()) waveClaimArgs({ ticket: added[i], name: worker.name, own });
  const queued = [...before.map((id) => deps.readTicket(id)).filter((t) => t.status !== 'closed'), ...added];
  const problem = orderProblemOf(queued);
  if (problem) throw new Error(`${problem} — 추천 순서: ${queuePlanOf(queued).suggestedOrder.join(' ')}`);

  return launchNext({ epic, queued, wave, settings, dryRun: !!flags['dry-run'], deps });
}

/**
 * 빈자리를 대기열의 다음 티켓으로 채운다. 넣을 것이 없으면 자리를 비워 두고 `waiting` 에 사유를 낸다.
 *
 * @param {{flags: {'dry-run'?: boolean}, deps: object}} input `deps` 는 `startWave` 와 같다
 */
export function fillWave({ flags, deps }) {
  const epic = requireMap(deps);
  const wave = deps.wave();
  if (!wave?.queue) throw new Error('이 worktree 에 대기열이 없다 — wave.mjs start 로 승인받은 티켓을 넣는다.');
  const { tickets, ...settings } = wave.queue;
  const queued = tickets.map((id) => deps.readTicket(id)).filter((t) => t.status !== 'closed');
  return launchNext({ epic, queued, wave, settings, dryRun: !!flags['dry-run'], deps });
}

/**
 * 승인한 계획에서 아직 안 띄운 티켓을 뺀다.
 *
 * @param {{ticketIds: string[], deps: {wave: () => object|null, saveQueue: (queue: object) => void}}} input
 * @returns {{dropped: string[], queue: string[]}}
 */
export function dropFromQueue({ ticketIds, deps }) {
  const queue = deps.wave()?.queue;
  const missing = ticketIds.filter((id) => !queue?.tickets.includes(id));
  if (missing.length) throw new Error(`${missing.join(', ')} 는 대기열에 없다 — 이미 뜬 워커는 settle 로 정산한다.`);
  const tickets = queue.tickets.filter((id) => !ticketIds.includes(id));
  deps.saveQueue({ ...queue, tickets });
  return { dropped: ticketIds, queue: tickets };
}
