/**
 * 맵을 미는 세션이 작업하는 도중의 인계 안내 — 언제 알리고 무엇을 말하는가.
 *
 * Stop 판정은 세션이 멈출 때만 돈다. 한 턴에서 도구를 이어 부르는 세션은 문턱을 넘은 것을 모른 채 창을 끝까지
 * 채운다(실측: 50% 를 넘긴 뒤 한 번도 멈추지 않고 16분 만에 창이 찼다). 그래서 도구 결과에 안내를 덧붙인다.
 * 멈춤을 막는 판정이 아니다 — 그것은 `guard-core.mjs` 의 `decide` 가 한다.
 */
import { backgroundHandoffRule, CARRY_RULE, contextDue, HANDOFF_FORCE_RATIO, HANDOFF_SKILL } from './guard-core.mjs';
import { REMIND_STEP, workerHandoffRatio } from './worker-handoff.mjs';

/**
 * 지금 알릴 비율. 알릴 때가 아니면 `null`.
 *
 * @param {object} context `resolveContext` 의 결과
 * @param {number | undefined} told 마지막으로 알린 비율
 * @returns {number | null}
 */
export function ownerHandoffRatio(context, told) {
  const ratio = context.contextTokens / context.contextLimit;
  // 알린 것보다 크게 줄었으면 압축된 세션이다. 옛 비율과 견주면 다시 차도 알리지 못한다.
  const since = told - ratio >= REMIND_STEP ? undefined : told;
  const forced = !context.windowGuessed && contextDue(context, HANDOFF_FORCE_RATIO) && since < HANDOFF_FORCE_RATIO;
  return forced ? ratio : workerHandoffRatio(context, since);
}

/**
 * 안내 문구.
 *
 * @param {{epic: string, ratio: number, background: string[], inWave: boolean, awaiting?: boolean}} input `background` 는 돌고 있는 백그라운드 호출(`pendingBackground`),
 *   `awaiting` 은 사람에게 물어 둔 것이 있는가(마커의 대기 표지)
 * @returns {string}
 */
export function ownerHandoffNotice({ epic, ratio, background, inWave, awaiting = false }) {
  const asked = awaiting ? ' 사용자의 답을 기다리는 질문은 인계 문서 §4 에 배경·선택지와 함께 옮긴다.' : '';
  const send = `\`${HANDOFF_SKILL}\` 로 넘긴다(\`--bd ${epic}\`). 넘길지 사용자에게 묻지 않는다.`;
  const head = `컨텍스트가 ${Math.round(ratio * 100)}% 다. 맵 ${epic} 를 이 세션에서 더 밀지 않는다. 새 티켓을 잡지 않는다.`;
  if (inWave) return `${head} 새 워커를 띄우지 않고, 도는 웨이브를 정산하지 않은 채 ${send}${asked}${backgroundHandoffRule(background)}`;
  if (background.length && ratio < HANDOFF_FORCE_RATIO) {
    return `${head} 새 일을 벌이지 말고 도는 백그라운드 작업 ${background.length}건(${background.join(', ')})이 10분 안에 끝나면 결과만 정리해 ${send} ${CARRY_RULE}${asked}`;
  }
  return `${head} 지금 하던 일만 매듭짓고 ${send}${asked}${backgroundHandoffRule(background)}`;
}
