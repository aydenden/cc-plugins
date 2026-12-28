/**
 * 워커 세션의 인계 — 이 세션이 웨이브의 워커인가, 넘길 때가 됐는가, 어떻게 넘기는가.
 *
 * 가드는 맵을 미는 세션만 판정한다. 워커는 하위 worktree 에 있어 문턱이 걸리지 않고, 무거운 티켓 하나로 창을 다
 * 채운다. 넘긴 뒤에도 원래 터미널 이름(`--from`)으로 보낸 `worker_done` 은 orca 가 그 dispatch 의 완료로 받는다(실측).
 */
import { contextDue, HANDOFF_SKILL, pendingWave } from './guard-core.mjs';
import { HANDED_OFF } from './wave-attention.mjs';
import { worktreeNameOf } from './wave-plan.mjs';

/** 알린 뒤 이만큼 더 차면 다시 알린다. 도구를 쓸 때마다 같은 말을 하면 그 말이 창을 채운다. */
export const REMIND_STEP = 0.1;

const norm = (p) => String(p ?? '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

/** 워커의 worktree 일 수 있는 폴더인가. 도구 호출마다 도는 훅이 마커를 읽기 전에 거른다. */
export const looksLikeWorker = (cwd) => norm(cwd).split('/').some((part) => part.startsWith(worktreeNameOf('')));

/**
 * 이 위치에서 일하는 워커의 웨이브 항목. 도는 웨이브의 worktree 안이 아니면 `null`.
 *
 * @param {(object | null)[]} markers 이 머신의 모든 마커
 * @param {string} cwd
 * @returns {{id: string, dispatchId: string} | null}
 */
export function workerEntryOf(markers, cwd) {
  const here = norm(cwd);
  const inside = ({ worktreeId }) => {
    const root = norm(String(worktreeId ?? '').split('::').pop());
    return root !== '' && (here === root || here.startsWith(`${root}/`));
  };
  return markers.flatMap(pendingWave).find(inside) ?? null;
}

/**
 * 지금 알릴 비율. 알릴 때가 아니면 `null`.
 *
 * @param {object} context `resolveContext` 의 결과
 * @param {number | undefined} told 마지막으로 알린 비율
 */
export function workerHandoffRatio(context, told) {
  if (context.windowGuessed || !contextDue(context)) return null;
  const ratio = context.contextTokens / context.contextLimit;
  return told === undefined || ratio - told >= REMIND_STEP ? ratio : null;
}

/**
 * 워커에게 넘기는 길을 말한다. `terminal` 은 dispatch 를 처음 받은 터미널이다.
 *
 * 🚨 이미 넘겨받은 세션의 터미널을 넣으면 orca 가 `worker_done` 을 `worker_identity_changed` 로 거부한다(실측). 알림이 `escalation` 인
 * 까닭은 도는 워커의 `status` 가 작업 메모로만 남고 코디네이터에게 가지 않아서다(실측).
 */
export function workerHandoffNotice({ ticket, dispatchId = '<dispatch>', ratio, terminal = '<명세를 처음 받은 터미널 handle>' }) {
  return [
    `컨텍스트가 ${Math.round(ratio * 100)}% 다. 티켓 ${ticket} 를 이 세션에서 끝까지 밀지 않고 새 세션으로 넘긴다. 남은 일이 한두 턴이면 마치고 worker_done 을 보낸다.`,
    '1. 지금까지의 일을 커밋한다.',
    `2. \`${HANDOFF_SKILL}\` 로 넘긴다. \`--close-self\` 는 붙이지 않는다 — 새 탭은 이 탭에 딸려 있어 함께 닫히고, 코디네이터의 답도 이 탭으로 온다. 인계 문서 §7 에 새 세션이 부를 명령을 그대로 적는다(id 는 받은 명세의 값):`,
    `   - 보고: \`orca orchestration send --from ${terminal} --type worker_done --subject "<상태>" --body "<커밋·검증 결과>" --task-id <task> --dispatch-id ${dispatchId} --outcome succeeded\``,
    `   - 질문: \`orca orchestration ask --from ${terminal} --question "<질문>"\`, 답 읽기: \`orca orchestration check --terminal ${terminal}\``,
    `   - 명세 읽기: \`orca orchestration brief --dispatch ${dispatchId}\``,
    `3. 턴을 끝내기 전에 코디네이터에게 알린다: \`orca orchestration send --from ${terminal} --type escalation --subject "${HANDED_OFF} ${ticket}" --body "<남은 일>"\`. 알리지 않으면 멈춘 워커로 보고 다시 지시한다.`,
  ].join('\n');
}
