/**
 * 웨이브 정산 — 워커 하나의 결과를 판정하고(병합·base 갱신·충돌·주차·대기·거부), 판정대로 base 병합과 정리를 한다.
 * I/O 는 전부 주입받는다(`wave.mjs` 가 실제 git·orca·가드를 꽂는다).
 *
 * 결과는 우편함(`check`)이 아니라 dispatch 의 영수증(`worker-show`)에서 읽는다 — 우편함 배치는 코디네이터가
 * 읽고 ack 하는 것이라, 스크립트가 소비하면 코디네이터가 질문·에스컬레이션을 놓친다.
 */

import { cleanupFailureOf, mergeFailureOf } from './merge-failure.mjs';
import { closeCommand, releaseCommand, timingOf } from './ticket.mjs';

const normPath = (p) => String(p ?? '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

/**
 * worker-show 영수증에서 정산에 쓰는 칸. `projection.outcome` 이 있으면 워커가 worker_done 으로 끝났다.
 *
 * @returns {{dispatchId: string|null, settled: boolean, outcome: string|null, branch: string|null, worktreePath: string|null, worktreeId: string|null, released: boolean}}
 */
export function workerStateOf(result) {
  const outcome = result?.projection?.outcome ?? null;
  const ref = result?.terminal?.branch ?? null;
  return {
    dispatchId: result?.dispatch?.id ?? result?.projection?.dispatchId ?? null,
    settled: outcome === 'succeeded' || outcome === 'failed',
    outcome,
    branch: ref ? String(ref).replace(/^refs\/heads\//, '') : null,
    worktreePath: result?.terminal?.worktreePath ?? null,
    worktreeId: result?.worker?.worktreeId ?? result?.terminal?.worktreeId ?? null,
    released: result?.projection?.resource?.releaseState === 'released',
  };
}

/** base 의 추적 파일 변경(`git status --porcelain --untracked-files=no`). 있으면 시험 병합이 그 변경과 섞인다. */
export function baseDirtyReason(porcelain) {
  const lines = String(porcelain ?? '').split(/\r?\n/).filter((l) => l.trim());
  return lines.length ? `base 에 커밋 안 된 변경이 있다(${lines.map((l) => l.trim()).join(', ')}) — 커밋하거나 치운 뒤 정산한다.` : null;
}

/**
 * 워커 하나의 정산 판정. 병합은 코디네이터 검증 뒤 순차로 한다. 충돌은 코디네이터가 풀 수 있는 일이라
 * 주차와 가르고, base 쪽 문제로 병합이 안 되면 워커를 주차하지 않고 거부한다.
 *
 * @param {{entry: {id: string, dispatchId: string}, worker: ReturnType<typeof workerStateOf>, basePath: string, ahead?: number, behind?: number, baseRef?: string, failure?: ReturnType<typeof mergeFailureOf> | null, park?: boolean}} input
 *   `ahead`·`behind`(워커 브랜치에 없는 base 커밋 수)·`failure`(시험 병합의 실패)는 병합 후보일 때만 잰 값이다
 * @returns {{action: 'merge'|'update'|'conflict'|'park'|'wait'|'refuse', reason: string}}
 */
export function settleVerdict({ entry, worker, basePath, ahead, behind = 0, baseRef, failure = null, park }) {
  if (worker.dispatchId !== entry.dispatchId) {
    return { action: 'refuse', reason: `${entry.id} 의 기대 dispatch 는 ${entry.dispatchId} 인데 영수증은 ${worker.dispatchId} 다 — 다른 시도의 결과를 합치지 않는다.` };
  }
  if (!worker.settled) return { action: 'wait', reason: `${entry.id} 의 워커가 아직 worker_done 을 보내지 않았다 — check --wait 로 기다린다.` };
  if (!worker.branch || !worker.worktreePath) {
    return { action: 'refuse', reason: `${entry.id} 워커의 브랜치·worktree 를 영수증에서 못 읽었다 — 손으로 확인한다.` };
  }
  if (normPath(worker.worktreePath) === normPath(basePath)) {
    return { action: 'refuse', reason: `${entry.id} 워커가 base 자체에서 일했다 — 합칠 워커 브랜치가 없다.` };
  }
  if (worker.outcome === 'failed') return { action: 'park', reason: `${entry.id} 워커가 --outcome failed 로 끝났다 — 병합하지 않는다.` };
  if (park) return { action: 'park', reason: `코디네이터가 ${entry.id} 를 검증에서 떨어뜨렸다 — 병합하지 않는다.` };
  if (ahead === 0) return { action: 'park', reason: `${worker.branch} 에 base 보다 앞선 커밋이 없다 — 워커가 커밋하지 않았다.` };
  if (failure?.cause === 'conflict') return { action: 'conflict', reason: `${worker.branch} 를 base 에 시험 병합하니 ${failure.files.length}개 파일이 충돌한다.`, ...failure };
  if (failure) return { action: 'refuse', reason: `${worker.branch} 를 base 에 합치지 못했다(${failure.cause}) — 워커의 결과가 아니라 base 쪽 문제다.`, ...failure };
  // 텍스트가 안 부딪혀도 합친 코드는 깨질 수 있다. 워커가 검증한 것은 옛 base 위의 결과뿐이다.
  if (behind > 0) {
    return {
      action: 'update',
      reason: `워커가 도는 사이 base 에 커밋 ${behind}개가 더 들어왔다 — 합친 상태를 검증한 적이 없다.`,
      next: `워커 worktree 에서 base 를 먼저 합친다: \`git -C "${worker.worktreePath}" merge --no-ff ${baseRef}\` → 그곳에서 검증 → 통과면 \`wave.mjs settle ${entry.id} --apply\`, 떨어지면 \`--apply --park\`.`,
    };
  }
  return { action: 'merge', reason: `${worker.branch} 가 커밋 ${ahead}개를 갖고 base 에 깨끗이 합쳐진다.` };
}

/**
 * 티켓 하나를 정산한다. `apply` 가 없으면 판정만 낸다 — 코디네이터는 그 `worktreePath` 에서 검증을 돌린
 * 뒤 `apply` 로 다시 부르거나, 떨어뜨렸으면 `park` 와 함께 부른다.
 *
 * 병합이 안 되면 `cause`·`files`·`git`(원문)·`next` 가 실리고 웨이브는 그대로다. `apply` 결과의 `cleanupFailed` 는
 * 병합 뒤 정리(release·worktree rm·브랜치 삭제) 중 실패한 단계다. 그래도 티켓은 웨이브에서 빠졌으므로,
 * 코디네이터는 그 단계만 손으로 마무리한다.
 *
 * @param {{ticketId: string, apply?: boolean, park?: boolean, message?: {text?: string, file?: string}, deps: {
 *   waveEntry: (id: string) => object|null, basePath: () => string, orca: (args: string[]) => object,
 *   porcelain: () => string, ahead: (branch: string) => number, behind: (branch: string) => number, queued: () => number, trialMerge: (branch: string) => object,
 *   merge: (branch: string, message: {text?: string, file?: string}) => object, baseRef: () => string,
 *   readTicket: (id: string) => object, now: () => string, branchExists: (branch: string) => boolean,
 *   deleteBranch: (branch: string) => void, guardSettle: (id: string) => void,
 * }}} input
 */
export function settleTicket({ ticketId, apply = false, park = false, message, deps }) {
  const entry = deps.waveEntry(ticketId);
  if (!entry) throw new Error(`${ticketId} 는 진행 중 웨이브에 없다.`);
  const basePath = deps.basePath();
  const worker = workerStateOf(deps.orca(['orchestration', 'worker-show', '--dispatch', entry.dispatchId]));

  const where = { ticketId, worktreePath: worker.worktreePath };
  let verdict = settleVerdict({ entry, worker, basePath, park });
  let ahead;
  if (verdict.action === 'merge') {
    const dirty = baseDirtyReason(deps.porcelain());
    if (dirty) throw new Error(dirty);
    ahead = deps.ahead(worker.branch);
    const trial = ahead > 0 ? deps.trialMerge(worker.branch) : { ok: true };
    const failure = trial.ok ? null : mergeFailureOf(trial, { ...where, baseRef: deps.baseRef() });
    verdict = settleVerdict({ entry, worker, basePath, ahead, behind: deps.behind(worker.branch), baseRef: deps.baseRef(), failure });
  }

  const ticket = ticketOf(ticketId, deps);
  const report = { ticket: ticketId, ...verdict, branch: worker.branch, worktreePath: worker.worktreePath, ahead: ahead ?? null, time: timingOf(ticket, deps.now()) };
  if (!apply || !['merge', 'park'].includes(verdict.action)) return { ...report, applied: false };

  if (verdict.action === 'merge') {
    const merged = deps.merge(worker.branch, message ?? { text: `chore(wave): ${ticketId} 워커 브랜치 ${worker.branch} 병합` });
    if (!merged.ok) {
      const failure = mergeFailureOf(merged, { ...where, baseRef: deps.baseRef() });
      return { ...report, ...settleVerdict({ entry, worker, basePath, ahead, failure }), applied: false };
    }
  }
  // 🚨 병합(또는 주차 결정) 뒤의 정리는 실패해도 웨이브에서 뺀다 — 남기면 다시 정산할 때 이미 합친 브랜치가
  // «앞선 커밋 0» 으로 읽혀 주차로 오판되고, 가드는 끝난 워커를 계속 기다리라고 되민다. 실패는 보고로 돌려준다.
  const cleanupFailed = [];
  const attempt = (step, fn) => {
    try {
      fn();
    } catch (error) {
      cleanupFailed.push(cleanupFailureOf(step, error.message, worker.worktreePath));
    }
  };
  if (!worker.released) attempt('worker-release', () => deps.orca(['orchestration', 'worker-release', '--dispatch', entry.dispatchId]));
  // 주차는 worktree·브랜치를 남긴다 — 코디네이터가 실패·충돌을 들여다볼 자리다.
  if (verdict.action === 'merge') {
    attempt('worktree rm', () => deps.orca(['worktree', 'rm', '--worktree', `id:${worker.worktreeId}`]));
    attempt('branch -d', () => {
      if (deps.branchExists(worker.branch)) deps.deleteBranch(worker.branch);
    });
  }
  deps.guardSettle(ticketId);
  const bd = verdict.action === 'merge' ? { close: closeCommand(ticketId, ticket?.assignee) } : { release: releaseCommand(ticketId) };
  const next = deps.queued() ? { next: `${bd.close ? '`close` 명령(bd close)으로 닫은 뒤' : '다시 시킬 티켓이면 `release` 로 놓고'} \`wave.mjs fill\` 로 빈자리를 채운다.` } : {};
  return { ...report, applied: true, cleanupFailed, ...bd, ...next };
}

/** 담당자·시간은 보고에 덧붙일 뿐이라 bd 를 못 읽어도 정산은 간다. */
function ticketOf(id, deps) {
  try {
    return deps.readTicket(id);
  } catch {
    return null;
  }
}
