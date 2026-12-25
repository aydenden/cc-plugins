/**
 * 프론티어 가드의 순수 로직 — «이 세션이 지금 멈춰도 되는가» 를 판정한다.
 *
 * 규약은 사람이 지키는 것이 아니라 하네스가 막는 것이다. 맵의 운영 규약이 «묻지 않고 완료조건까지
 * 간다» 라고 적어 두었어도, 티켓 하나를 닫은 자리에서 «다음으로 갈까요?» 로 멈추는 일이 반복됐다.
 * 그래서 Stop hook 이 그 자리를 막는다.
 *
 * ## 판정의 축은 넷이다
 *
 * | 축 | 근거 |
 * |---|---|
 * | 이 세션이 미는 맵이 있는가 | 마커 파일(`claim` 이 쓴다). 없으면 가드는 아무것도 안 한다 |
 * | 이 세션이 몇 건을 닫았나 | 이 세션이 claim 한 시각(`countingSince`) 이후 `closed_at` 된 자식. **인계의 1차 축이다** |
 * | 컨텍스트가 얼마나 찼는가 | 세션이 잰 값(mod 가 CLI 에 실어 세션별로 남긴다), 없으면 트랜스크립트의 마지막 `usage` — 고르는 일은 `context-reading.mjs`. 못 재면 «계측 불가» |
 * | 프론티어에 지금 밀 수 있는 것이 있는가 | 열린 자식(`bd list --parent`)을 `bd ready` 와 `human` 라벨로 가른 것. 못 읽으면 «모름» |
 * | 맵이 닫혔는가 | `bd show <epic>` 의 status — 프론티어가 빈 것만으로는 선언을 지우지 않는다 |
 * | 워커에게 나간 웨이브가 있는가 | 마커의 `wave`(`wave-begin` 이 쓴다). 있으면 «보고를 기다리라» 로 되민다. 인계 문턱만 그보다 먼저다 — 빈자리를 계속 채우는 웨이브는 스스로 끝나지 않는다 |
 *
 * 🚨 **같은 worktree 안에서는 주인 세션 하나만 판정된다**(`ownership`). 맵이 도는 worktree 에서
 * 다른 일로 연 세션까지 «프론티어를 밀라» 로 되밀리면 안 된다. 주인은 마커의 `session.id` 이고,
 * 그 자리는 `claim` 을 부른 세션만 차지한다 — claim 이 출력한 일회용 토큰이 자기 트랜스크립트에
 * 있는 세션이다(`claim.mjs`). 인계도 같은 길이다: 새 세션이 claim 해서 주인이 되고, 그 순간 앞 세션은 풀린다.
 *
 * 🚨 **컨텍스트는 «못 잰» 칸을 따로 갖는다**(`measured`). 트랜스크립트를 못 읽으면 점유가 0 으로
 * 떨어지는데, 그것을 «여유» 로 말하면 세션이 그 문장을 «계속해도 된다» 로 읽는다 — 창의 76% 를
 * 쓰고도 열 티켓을 닫은 선례가 있다. 그래서 인계의 1차 축은 **닫은 티켓 수**다: bd 는 계측기가 죽어도
 * 답할 수 있고, 창이 20만이든 100만이든 «티켓 하나 = 세션의 40~50%» 라는 산수가 그대로 선다.
 *
 * 🚨 **되민 뒤 진전이 없을 때만 통과시킨다**(`stalledSincePush`). `stop_hook_active` 는 되민 뒤 도구를
 * 여러 번 쓰고 다시 멈출 때도 참이라(실측), 그 값만 보고 통과시키면 한 턴에 한 번밖에 못 민다 — 일을
 * 재개한 세션이 다음 티켓 앞에서 말없이 선다. 그래서 되민 뒤 **도구를 썼으면** 다시 민다. 도구 없이 또
 * 멈췄으면 승인 요청이나 보고로 보고 놓아준다. 가드는 여전히 못 멈추게 하는 장치가 아니다.
 */

import { assigneeOf, claimCommand } from './ticket.mjs';

/** 컨텍스트가 이만큼 차면 이어가지 말고 넘긴다. 맵 운영 규약의 «50% 에서 session-handoff». */
export const HANDOFF_RATIO = 0.5;

/**
 * 웨이브를 처음 시작할 때의 문턱. 코디네이터는 워커 여럿의 보고·검증·병합을 한 창에 담으므로, 이미 찬 채로 시작하면
 * 도는 중에 인계하게 된다. 도는 웨이브를 채울 때는 `HANDOFF_RATIO` 다.
 */
export const WAVE_START_RATIO = 0.35;

/**
 * 이 세션이 이만큼 닫았으면 넘긴다. 운영 규약 «티켓 하나 = 세션의 40~50%» 의 산수 그대로 — 둘이면 한 세션이다.
 * 계측기와 달리 이 축은 bd 가 답하므로 창 크기가 바뀌어도, 트랜스크립트를 못 읽어도 선다.
 */
export const HANDOFF_CLOSED_TICKETS = 2;

/**
 * 그 맵의 티켓 수 문턱. `claim --no-ticket-limit` 으로 선언한 맵(`ticketLimit: false`)은 `null` — 축이 없다.
 *
 * 코디네이터가 웨이브마다 워커의 티켓을 여러 건 닫는 맵에서는 «티켓 하나 = 세션의 40~50%» 산수가
 * 성립하지 않는다(코디네이터는 판정만 한다). 그 맵에서는 컨텍스트 축 하나만 남는다.
 *
 * @param {{ticketLimit?: boolean} | null} marker
 * @returns {number | null}
 */
export function handoffClosedOf(marker) {
  return marker?.ticketLimit === false ? null : HANDOFF_CLOSED_TICKETS;
}

/**
 * 새로 쓰는 마커의 티켓 수 축. 같은 맵의 마커가 축을 껐으면 물려받는다 — 인계받은 세션은 프롬프트의
 * `claim <맵>` 을 그대로 부르므로, 옵션을 다시 붙이라고 기대하면 2건 되밂이 조용히 살아난다.
 * 다시 켤 때만 `--ticket-limit` 을 준다.
 *
 * @param {{epic?: string, ticketLimit?: boolean} | null} existing 지금 이 worktree 의 마커
 * @param {string} epic claim 하는 맵
 * @param {string[]} flags claim 뒤의 인자
 * @returns {boolean} 축이 켜져 있으면 `true`
 */
export function ticketLimitOf(existing, epic, flags) {
  if (flags.includes('--ticket-limit')) return true;
  if (flags.includes('--no-ticket-limit')) return false;
  return !(existing?.epic === epic && existing.ticketLimit === false);
}

/** 인계를 지시할 때 부를 스킬. 문구를 여기 한 곳에 둬서 스킬 이름이 바뀔 때 갈라지지 않게 한다. */
export const HANDOFF_SKILL = '/long-run:session-handoff';

/**
 * mod 가 판정을 맡은 Stop 에 붙이는 필드. mod 는 `next({ ...e, [MOD_FLAG]: true })` 로 넘기고, 그 아래에서
 * 도는 node 훅은 stdin 에서 이 필드를 보고 빠진다. 환경변수가 아니라 이벤트에 싣는 이유: 환경변수는
 * mod 가 꺼진 뒤에도 프로세스에 남아 node 훅까지 입을 다물게 만든다.
 */
export const MOD_FLAG = 'long_run_mod';

/** 이 Stop 을 mod 가 이미 판정했는가. 표지가 없으면 mod 가 안 뜬 환경이므로 node 훅이 판정한다. */
export const isDelegatedToMod = (input) => input?.[MOD_FLAG] === true;

/** 사람의 답을 기다리는 질문 티켓의 라벨. bd 가 `bd human list`·`respond` 로 다루는 바로 그 라벨이다. */
export const QUESTION_LABEL = 'human';

/** 위임으로 답한 질문의 표시. 위임 보고서(`delegation.mjs`)가 이 라벨로 결정을 모은다. */
export const DELEGATED_LABEL = 'long-run:delegated';

/** 이 티켓의 워커를 Code Mode(실험 기능) claude 로 띄우라는 표시. 웨이브 계획(`wave-plan.mjs`)이 읽는다. */
export const CODE_MODE_LABEL = 'long-run:code-mode';

/** 「멈춰도 되는 자리」 중 승인이 필요한 바깥 쓰기의 예시. */
const EXTERNAL_WRITES = '이슈 트래커·문서·push·외부 시스템';

/**
 * 멈춰도 되는 네 자리. 문구는 헌장의 운영 규약과 **같아야 한다** — 훅이 되밀 때 헌장과 다른 목록을
 * 내밀면 세션이 어느 쪽을 따를지 모른다(`test/charter-wording.test.mjs` 가 두 곳을 대조한다).
 *
 * 갈림길이 멈추는 자리가 아닌 이유: 거기서 서면 그 질문과 무관한 티켓까지 함께 선다. 그렇다고
 * 「묻지 않는다」로 되밀면 되돌리기 비싼 선택을 에이전트가 혼자 확정한다. 그래서 질문은 티켓으로
 * 주차하고, 무엇이 그 답을 기다리는지는 문장이 아니라 `bd dep` 으로 적는다 — 가드가 읽을 수 있는
 * 것은 데이터뿐이다. 갈림길과 국소 선택을 가르는 기준은 헌장이 소유한다.
 *
 * `handoffClosed` 가 `null` 인 맵(`handoffClosedOf`)은 인계 자리를 컨텍스트로만 말한다 — 헌장이 대조하는 것은 기본 문구다.
 */
export const STOP_PLACE_LIST = (pct, handoffClosed = HANDOFF_CLOSED_TICKETS) => [
  `맵을 닫았다`,
  `${handoffClosed == null ? '' : `이 세션이 티켓 ${handoffClosed}건을 닫았다 또는 `}컨텍스트 ${pct} 초과(그때는 \`${HANDOFF_SKILL}\`)`,
  `승인이 필요한 바깥 쓰기(${EXTERNAL_WRITES}) — 묻기 전에 \`frontier-guard.mjs wait "<요지>"\``,
  `주차한 질문에 막혀 밀 수 있는 티켓이 없을 때`,
];

const STOP_PLACES = (pct, handoffClosed) => `${STOP_PLACE_LIST(pct, handoffClosed).join(' · ')}. ${PARKING_RULE}`;

/** 갈림길에서 하는 일. 헌장의 같은 문단과 낱말까지 맞춘다. */
export const PARKING_RULE =
  `목적지·완료조건을 바꾸는 갈림길(A/B)은 멈추지 않고 주차한다 — 질문을 \`bd create --labels ${QUESTION_LABEL}\` 티켓으로 만들고, ` +
  `그 답이 있어야 하는 티켓마다 \`bd dep add <티켓> <질문>\` 을 건 뒤 나머지를 민다. ` +
  `의존이 하나도 없는 질문은 맵 전체를 세운다. ` +
  `국소 선택(A.1/A.2)은 묻지 않고 고르고 이유를 close reason 에 남긴다`;

/** 기록에 `[1m]` 표시가 없어도 100만 창으로 도는 것을 확인한 모델. 두 모델 모두 표시 없는 세션이 36만 토큰을 넘게 담았다(실측). */
const LARGE_WINDOW_MODELS = /^claude-opus-5-[56]$/;

/**
 * 모델 이름에 창 크기가 실려 온다 — `claude-opus-5[1m]`. 표시도 없고 `LARGE_WINDOW_MODELS` 도 아니면 표준 창으로 본다.
 *
 * 🚨 **`message.model` 에는 그 접미사가 없다.** 거기에는 `claude-opus-5` 만 실리고, 창을 말하는 것은
 * 트랜스크립트의 `attachment.identity.modelId` 다(실측: 같은 세션에서 앞은 `claude-opus-5`,
 * 뒤는 `claude-opus-5[1m]`). 앞만 보면 100만 창 세션을 20만으로 재서 **한참 이른 인계**를 시킨다.
 */
export function contextLimitOf(model) {
  if (typeof model === 'string' && (/\[1m\]/i.test(model) || LARGE_WINDOW_MODELS.test(model))) return 1_000_000;
  return 200_000;
}

/**
 * 한 턴이 실제로 점유한 컨텍스트. 캐시에서 읽은 토큰도 창을 차지한다 — `cache_read` 를 빼면
 * 긴 세션이 영원히 «비어 있음» 으로 보인다.
 */
export function contextTokensOf(usage) {
  if (!usage) return 0;
  return (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
}

/** 트랜스크립트의 도구 호출 수. 되민 뒤 진전이 있었는지 가른다. 읽을 것이 없으면 `null`(모름). */
export function countToolUses(text) {
  return typeof text === 'string' ? (text.match(/"type":"tool_use"/g) ?? []).length : null;
}

/**
 * 되민 뒤 진전 없이 또 멈췄는가. 참이면 통과시킨다(머리말).
 *
 * @param {boolean} stopHookActive 훅 입력의 값
 * @param {number | null | undefined} lastPushTools 마지막으로 되밀 때의 도구 호출 수(마커)
 * @param {number | null} toolUses 지금 도구 호출 수
 * @returns {boolean} 어느 값이든 모르면 참 — 되돌려 보낸 쪽이 다른 플러그인일 수 있고, 모르면서 또 막지 않는다
 */
export function stalledSincePush(stopHookActive, lastPushTools, toolUses) {
  if (!stopHookActive) return false;
  if (typeof lastPushTools !== 'number' || typeof toolUses !== 'number') return true;
  return toolUses <= lastPushTools;
}

/**
 * 트랜스크립트(jsonl)에서 마지막 `usage` 와 모델을 뽑는다.
 *
 * 줄 하나가 깨져 있어도 멈추지 않는다 — 훅이 죽으면 세션이 못 멈추는 것이 아니라 가드가 조용히
 * 사라지므로, 파싱 실패는 «모름» 으로 떨어뜨린다.
 */
export function readTranscriptTail(text) {
  let usage = null;
  let model = null;
  for (const line of String(text ?? '').split('\n')) {
    if (!line) continue;
    let json;
    try {
      json = JSON.parse(line);
    } catch {
      continue;
    }
    if (json?.message?.usage) usage = json.message.usage;
    // 창을 아는 쪽이 이긴다 — `attachment.identity.modelId` 에만 `[1m]` 이 붙는다(위 함수 주석).
    const identity = json?.attachment?.identity?.modelId;
    if (identity) model = identity;
    else if (json?.message?.model && !model) model = json.message.model;
  }
  return { usage, model };
}

/**
 * 열린 자식을 «지금 밀 수 있는 것» 과 «기다리는 것» 으로 가른다.
 *
 * 열린 자식의 수만 세면 질문 하나에 걸린 티켓과 지금 밀 수 있는 티켓이 같은 한 건으로 보인다.
 * 그러면 가드는 대기뿐인 프론티어에서도 «다음 티켓을 claim 하라» 고 되민다.
 *
 * 🚨 `bd ready --parent` 는 손자까지 준다. 자식이 하위 epic 하나뿐인 맵에서 직계만 보면, 그 epic 이
 * 열려 있는 동안 맵 전체가 «막힘» 으로 읽힌다. 그래서 ready 후손은 그대로 밀 수 있는 것으로 센다.
 *
 * 🚨 **질문의 범위는 의존이 말한다.** 기다리는 티켓이 적힌 질문은 그 티켓만 세우고 나머지는 앞으로 나온다.
 * 의존이 0 인 질문(`dependent_count === 0`)은 무엇이 기다리는지 모르는 것이라 **맵 전체를 세운다**
 * (`unscoped`) — 밀어도 된다고 선언하는 길은 `bd dep` 뿐이다. 칸이 없는 행은 모름이라 세우지 않는다.
 *
 * 🚨 `bd update --claim` 은 막힌 티켓도 잡아 준다(실측). 그래서 `in_progress` 라도 열린 맵 자식에 `blocks`
 * 의존이 걸려 있으면 막힌 것이다. 맵 밖의 차단자는 상태를 알 수 없어 세지 않는다.
 *
 * @param {{children: {id: string, status?: string, labels?: string[] | null, dependent_count?: number, dependencies?: {depends_on_id: string, type: string}[]}[], ready: {id: string, labels?: string[] | null, dependent_count?: number}[]}} input
 *   `children` 은 `bd list --parent <epic>` 의 닫히지 않은 행, `ready` 는 `bd ready --parent <epic>` 의 행.
 * @returns {{pushable: string[], questions: string[], blocked: string[], deferred: string[], unscoped: string[]}}
 */
export function classifyFrontier({ children, ready }) {
  const isQuestion = (row) => row.labels?.includes(QUESTION_LABEL) === true;
  const readyIds = new Set(ready.map((row) => row.id));
  const openIds = new Set(children.map((row) => row.id));
  const waitsOnOpen = (row) => (row.dependencies ?? []).some((d) => d.type === 'blocks' && openIds.has(d.depends_on_id));
  const frontier = { pushable: [], questions: [], blocked: [], deferred: [], unscoped: [] };
  const push = (id) => frontier.pushable.includes(id) || frontier.pushable.push(id);
  const ask = (row) => {
    if (frontier.questions.includes(row.id)) return;
    frontier.questions.push(row.id);
    if (row.dependent_count === 0) frontier.unscoped.push(row.id);
  };
  for (const child of children) {
    if (isQuestion(child)) ask(child);
    else if (child.status === 'deferred') frontier.deferred.push(child.id);
    else if ((child.status === 'in_progress' && !waitsOnOpen(child)) || readyIds.has(child.id)) push(child.id);
    else frontier.blocked.push(child.id);
  }
  for (const row of ready) (isQuestion(row) ? ask(row) : push(row.id));
  if (frontier.unscoped.length) {
    frontier.blocked.push(...frontier.pushable);
    frontier.pushable = [];
  }
  return frontier;
}

/** 답을 기다리느라 밀 수 있는 것이 없는가 — 게이트가 쓰기를 막고, 가드가 보고를 시키는 자리다. */
export const isWaiting = (frontier) =>
  Boolean(frontier) && frontier.pushable.length === 0 && frontier.questions.length + frontier.blocked.length > 0;

/** 같은 질문 묶음을 두 번 보고시키지 않으려고 마커에 적는 값. */
export const waitingDigest = (frontier) => [...frontier.questions, ...frontier.blocked].sort().join(',');

/**
 * 이 세션이 그 마커의 주인인가, 그리고 이 세션의 기준 시각.
 *
 * | 마커 | 판정 |
 * |---|---|
 * | `session.id` 있음 | 그 id 인 세션만 주인. 다른 세션은 판정되지 않고 자리도 못 뺏는다 |
 * | `claimHash` 있음, 주인 없음 | 트랜스크립트로 claim 을 증명한 세션이 주인이 된다(`changed`) |
 * | `claimHash: null` | 다른 worktree 로 옮겨져 새 claim 을 기다린다 — 아무도 주인이 아니다 |
 * | 둘 다 없음 | 토큰 이전의 마커다. 처음 멈추는 세션이 주인이 된다 — 진행 중인 맵을 끊지 않으려는 것이다 |
 *
 * 🚨 **기준 시각은 이 세션이 claim 한 시각이다**(`countingSince`). 증명된 claim 의 `claimedAt` 은 그
 * claim 이 쓴 값이라 이 세션의 것이다 — 첫 Stop 의 시각으로 세면 인계받은 세션이 첫 턴에 닫은 티켓이
 * 통째로 빠진다. 앞 세션의 시각(옮겨진 마커·토큰 이전의 마커)으로는 세지 않는다 — 새 세션이 앞 세션의
 * 몫까지 떠안는다.
 *
 * @param {{epic: string, session?: {id: string, since?: string}, claimHash?: string | null} | null} marker
 * @param {string | undefined} sessionId 훅 입력의 세션 id
 * @param {string} now 지금(ISO)
 * @param {(claimHash: string) => boolean} proves 이 세션이 그 claim 을 했는가. 주인이 빌 때만 부른다 —
 *   트랜스크립트를 통째로 읽는 일이라 턴마다 하지 않는다
 * @returns {{owner: boolean, since: string | null, changed: boolean}}
 */
export function ownership(marker, sessionId, now, proves) {
  const none = { owner: false, since: null, changed: false };
  if (!marker?.epic || !sessionId) return none;
  if (marker.session?.id) {
    return marker.session.id === sessionId ? { owner: true, since: marker.session.since ?? null, changed: false } : none;
  }
  if (!('claimHash' in marker)) return { owner: true, since: now, changed: true };
  return marker.claimHash && proves(marker.claimHash) ? { owner: true, since: countingSince(marker) ?? now, changed: true } : none;
}

/**
 * 닫은 티켓을 세는 기준 시각. 주인이 적혔으면 그 시각이고, 아직이면 이 마커를 쓴 claim 의 시각이다
 * — 주인은 첫 Stop 에서야 적히므로 그 전에 `status` 가 세지 못하던 자리다(`ownership` 의 🚨).
 * 옮겨진 마커(`claimHash: null`)와 토큰 이전의 마커는 `claimedAt` 이 앞 세션의 것이라 `null` 이다.
 *
 * @param {{session?: {since?: string}, claimHash?: string | null, claimedAt?: string} | null} marker
 * @returns {string | null}
 */
export function countingSince(marker) {
  if (marker?.session?.since) return marker.session.since;
  if (!marker?.claimHash || Number.isNaN(Date.parse(marker.claimedAt))) return null;
  return marker.claimedAt;
}

/**
 * 기준 시각 이후 닫힌 자식의 수. 셀 수 없으면 `null`(모름) — 0 으로 떨어뜨리면 「안 닫았다」가 돼
 * 되미는 축이 조용히 사라진다.
 *
 * @param {{status?: string, closed_at?: string}[] | null} rows 맵의 자식 행(`readMap` 의 `children`). 닫힌 것만 센다
 * @param {string | null} since 세는 기준 시각(ISO, `countingSince`)
 * @returns {number | null}
 */
export function countClosedSince(rows, since) {
  if (!Array.isArray(rows) || !since) return null;
  // bd 의 closed_at 은 초 단위라 기준도 초로 내린다 — 같은 초 안에 닫은 티켓이 빠지지 않게.
  const from = Math.floor(Date.parse(since) / 1000) * 1000;
  if (Number.isNaN(from)) return null;
  return rows.filter((r) => r?.status === 'closed' && Date.parse(r.closed_at) >= from).length;
}

// --- 웨이브 ---

/**
 * 웨이브를 연 마커. 코디네이터가 티켓을 하위 worktree 워커에 넘긴 뒤, 그 티켓들은 bd 에서 이 세션이
 * claim 한 채(in_progress)로 남는다 — 가드가 그것을 «밀 수 있는 것» 으로 읽어 다시 claim 하라고 되밀지
 * 않게, 무엇이 누구에게 나가 있는지를 마커에 적는다. 워커 세션은 하위 worktree 라 마커 키가 달라
 * 이 가드에 판정되지 않으므로, 가드가 볼 것은 코디네이터뿐이다.
 *
 * 이미 도는 웨이브가 있으면 그 뒤에 더한다 — 덮어쓰면 남은 워커의 보고를 아무도 기다리지 않는다. 띄운 티켓은
 * 대기열에서 뺀다. 둘을 한 번에 바꿔야 그 사이에 죽어도 같은 티켓을 두 번 띄우지 않는다.
 *
 * @param {object} marker 지금 마커. 고치지 않고 새 객체를 돌려준다
 * @param {{runId: string, startedAt: string, tickets: {id: string, dispatchId: string}[]}} wave
 *   티켓 행의 다른 칸(worktree·branch 등)은 그대로 싣는다 — 정산하는 쪽이 읽는다
 * @returns {object}
 */
export function beginWave(marker, { runId, startedAt, tickets }) {
  const running = pendingWave(marker);
  const launched = new Set(tickets.map((t) => t.id));
  return {
    ...marker,
    wave: { runId, startedAt: running.length ? marker.wave.startedAt : startedAt, tickets: [...running, ...tickets.map((t) => ({ ...t }))] },
    ...(marker.waveQueue ? { waveQueue: { ...marker.waveQueue, tickets: marker.waveQueue.tickets.filter((id) => !launched.has(id)) } } : {}),
  };
}

/** 승인받고 아직 안 띄운 티켓 id. 대기열이 없으면 빈 배열. */
export const queuedOf = (marker) => (Array.isArray(marker?.waveQueue?.tickets) ? marker.waveQueue.tickets : []);

const withoutQueue = ({ waveQueue: _queue, ...rest }) => rest;

/**
 * 승인받은 대기열을 통째로 바꾼다. 웨이브 칸과 따로 두는 이유: 마지막 워커가 빠지면 웨이브 칸은 사라지지만
 * 선행 티켓을 기다리던 대기열은 남아야 한다. 도는 워커도 대기 티켓도 없으면 칸을 지운다.
 *
 * @param {object} marker
 * @param {{runId: string, width: number, tickets: string[], baseBranch: string, agent: string, model?: string}} queue
 *   `width` 는 동시 실행 수, `tickets` 는 띄울 순서다. 나머지는 다음 워커를 같은 조건으로 띄우려고 남긴다
 * @returns {object}
 */
export const setWaveQueue = (marker, queue) =>
  queue.tickets.length || pendingWave(marker).length ? { ...marker, waveQueue: queue } : withoutQueue(marker);

/**
 * 지금 웨이브의 상태. 도는 워커가 없어도 대기열이 남았으면 그 Run 은 이어진다 — 인계받은 세션이 같은 Run 의
 * 코디네이터가 되어야 다음 워커를 그 Run 에 띄운다.
 *
 * @returns {{runId: string, startedAt?: string, tickets: object[], queue?: object} | null} 도는 것도 기다리는 것도 없으면 `null`
 */
export function waveStateOf(marker) {
  const tickets = pendingWave(marker);
  if (!tickets.length && !queuedOf(marker).length) return null;
  const queue = marker.waveQueue ? { queue: marker.waveQueue } : {};
  return tickets.length ? { ...marker.wave, ...queue } : { runId: marker.waveQueue.runId, tickets: [], ...queue };
}

/**
 * 새로 쓰는 마커가 물려받을 웨이브와 대기열. claim 은 마커를 새로 쓰는데, 같은 맵의 인계에서 웨이브를 버리면
 * 나간 워커의 보고를 아무도 기다리지 않고, 대기열을 버리면 승인을 다시 받아야 한다. 다른 맵이면 물려받지 않는다.
 *
 * @returns {{wave?: object, waveQueue?: object}} 마커에 펼쳐 넣을 칸
 */
export function waveCarriedBy(existing, epic) {
  if (existing?.epic !== epic || !waveStateOf(existing)) return {};
  return { ...(pendingWave(existing).length ? { wave: existing.wave } : {}), ...(existing.waveQueue ? { waveQueue: existing.waveQueue } : {}) };
}

/** 새로 쓰는 마커가 물려받을 위임. 인계받은 세션의 claim 이 위임을 버리면 밤새 돌던 맵이 첫 질문에 선다. 다른 맵이면 물려받지 않는다. */
export const delegationCarriedBy = (existing, epic) => (existing?.epic === epic && existing.delegation ? { delegation: existing.delegation } : {});

/**
 * 이 세션이 주인인 마커를 고른다. 지금 위치의 마커가 우선이고, 없으면 다른 worktree 의 마커에서 찾는다.
 *
 * 🚨 훅의 `cwd` 는 세션의 `cd` 를 따라간다(공식 문서). 웨이브 worktree 로 옮겨 검증하면 지금 위치의 키에는
 * 마커가 없어 가드가 말없이 꺼진다. 다른 worktree 의 마커는 **명시적으로 이 세션의 것**일 때만 고른다 —
 * 토큰 이전의 마커(`claimHash` 칸 없음)는 «처음 멈추는 세션» 이 주인이 되므로 여기서 그 규칙을 쓰면 남의 맵을 빼앗는다.
 *
 * @param {{path: string, marker: object | null}[]} entries 첫 칸이 지금 위치의 마커
 * @param {string | undefined} sessionId
 * @param {string} now
 * @param {(claimHash: string) => boolean} proves
 * @returns {{path: string, marker: object, owner: true, since: string | null, changed: boolean} | null}
 */
export function pickOwned(entries, sessionId, now, proves) {
  const [here, ...others] = entries;
  if (here) {
    const own = ownership(here.marker, sessionId, now, proves);
    if (own.owner) return { path: here.path, marker: here.marker, ...own };
  }
  for (const { path, marker } of others) {
    if (!marker?.epic || !('claimHash' in marker || marker.session?.id)) continue;
    const own = ownership(marker, sessionId, now, proves);
    if (own.owner) return { path, marker, ...own };
  }
  return null;
}

/** 아직 정산하지 않은 웨이브 티켓. 웨이브가 없으면 빈 배열. */
export const pendingWave = (marker) => (Array.isArray(marker?.wave?.tickets) ? marker.wave.tickets : []);

/**
 * 그 티켓을 웨이브에서 뺀다. 마지막 티켓이 빠지면 웨이브 칸을 지운다 — 빈 웨이브를 남기면 «기다릴 것이
 * 없는데 기다리라» 가 된다. 남은 대기열은 그대로 둔다. 웨이브에 없는 티켓이면 마커를 그대로 돌려준다.
 */
export function settleWave(marker, ticketId) {
  const tickets = pendingWave(marker);
  if (!tickets.some((t) => t.id === ticketId)) return marker;
  const rest = tickets.filter((t) => t.id !== ticketId);
  const { wave, ...without } = marker;
  if (rest.length) return { ...without, wave: { ...wave, tickets: rest } };
  return queuedOf(without).length ? without : withoutQueue(without);
}

/**
 * `wave-begin <runId> <티켓>=<dispatch>[=<worktreeId>]...` 의 인자. 셋째 칸은 정산이 지울 하위 worktree 다 —
 * orca worktree id(`<repo>::<경로>`)에는 `=` 가 없어 구분자로 쓸 수 있다.
 *
 * @param {string[]} args
 * @returns {{runId: string, tickets: {id: string, dispatchId: string, worktreeId?: string}[]} | {error: string}}
 */
export function parseWaveArgs(args) {
  const [runId, ...pairs] = args;
  if (!runId) return { error: 'runId 가 없다 — wave-begin <runId> <티켓>=<dispatch>[=<worktreeId>]...' };
  if (pairs.length === 0) return { error: '티켓이 없다 — <티켓>=<dispatch> 를 하나 이상 준다' };
  const tickets = [];
  for (const pair of pairs) {
    const [id, dispatchId, worktreeId, extra] = pair.split('=');
    if (!id || !dispatchId || worktreeId === '' || extra !== undefined) {
      return { error: `${pair} 는 <티켓>=<dispatch>[=<worktreeId>] 꼴이 아니다` };
    }
    if (tickets.some((t) => t.id === id)) return { error: `${id} 가 중복됐다` };
    tickets.push(worktreeId ? { id, dispatchId, worktreeId } : { id, dispatchId });
  }
  return { runId, tickets };
}

// --- 일시정지 ---

/**
 * 사람이 되밀기를 잠시 끈 마커. 끄는 것은 Stop 뿐이다 — 질문에 답이 오기 전 진행을 막는 게이트(`gate.mjs`)는
 * 켜 둔다. `claim` 은 마커를 새로 쓰며 이 칸을 물려주지 않아, 인계받은 세션은 가드가 켜진 채 출발한다.
 *
 * @param {object} marker 지금 마커. 고치지 않고 새 객체를 돌려준다
 * @param {string} since 지금(ISO)
 * @returns {object}
 */
export const pauseMarker = (marker, since) => ({ ...marker, paused: { since } });

/** 일시정지를 푼 마커. */
export function resumeMarker(marker) {
  const { paused: _paused, ...rest } = marker;
  return rest;
}

// --- 사람 대기 ---

/**
 * 세션이 사람의 답을 기다리며 멈춘다고 적은 마커. 멈춤의 이유는 문장에서 읽을 수 없으므로 데이터로 받는다 —
 * 질문을 내놓자마자 되밀면 사람이 답을 치는 동안 세션이 말을 이어 가 답과 엇갈린다.
 * 사람이 다음에 말할 때(`--receipt`) 지워진다.
 *
 * @param {object} marker 지금 마커. 고치지 않고 새 객체를 돌려준다
 * @param {string} since 지금(ISO)
 * @param {string} reason 무엇을 기다리는지 한 줄. 상태줄에 그대로 보인다
 * @returns {object}
 */
export const awaitMarker = (marker, since, reason) => ({ ...marker, awaiting: { since, reason } });

/** 대기 표지를 지운 마커. */
export function clearAwaiting(marker) {
  const { awaiting: _awaiting, ...rest } = marker;
  return rest;
}

const ASKING_TAIL = /[?？]\s*(\*\*)?\s*$|(할까요|될까요|하실래요)/;

/**
 * 마지막 응답이 사람에게 묻는 말로 끝났는가. 표지(`wait`)를 빠뜨린 멈춤을 알아보는 휴리스틱이다 —
 * 틀려도 되미는 말에 안내 한 줄이 붙을 뿐 판정은 바뀌지 않는다.
 *
 * @param {string | null} text 트랜스크립트(jsonl)
 * @returns {boolean}
 */
export function endsWithQuestion(text) {
  if (typeof text !== 'string') return false;
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    let json;
    try {
      json = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    if (json?.type !== 'assistant' || !Array.isArray(json.message?.content)) continue;
    const parts = json.message.content;
    if (parts.some((part) => part?.type === 'tool_use')) return false;
    const said = parts.filter((part) => part?.type === 'text').map((part) => part.text).join('\n');
    if (said.trim()) return ASKING_TAIL.test(said.slice(-300));
  }
  return false;
}

/**
 * 질문으로 끝난 멈춤을 되밀 때 앞에 붙이는 안내. 뒤따르는 「묻지 않는다」 를 승인 질문까지 거두라는 말로 읽지 않게 한다.
 *
 * @param {ReturnType<typeof decide>} verdict
 * @param {string | null} text 트랜스크립트(jsonl)
 */
export function withAskHint(verdict, text) {
  if (!verdict.block || !endsWithQuestion(text)) return verdict;
  return {
    ...verdict,
    reason:
      `방금 사람에게 물었으면 \`frontier-guard.mjs wait "<요지>"\` 를 남기고 그대로 멈춘다 — 사람이 답할 때까지 되밀지 않는다. ` +
      `승인이 필요한 질문이 아니었으면 아래를 따른다.\n\n${verdict.reason}`,
  };
}

// --- 백그라운드 작업 ---

/** 이 시간이 넘도록 완료 알림이 없으면 돌고 있는 것으로 치지 않는다. 안 끝나는 작업(서버)이 가드를 영영 끄지 않게 한다. */
export const BACKGROUND_MAX_AGE_MS = 60 * 60 * 1000;

/** 안내한 뒤 이만큼의 도구 호출은 기다리는 중으로 본다. 넘으면 일을 이어 간 것이라 다시 판정한다. */
export const BACKGROUND_QUIET_TOOLS = 5;

const COMPLETION_ID = /<tool-use-id>(toolu_[A-Za-z0-9_]+)<\/tool-use-id>/g;

/**
 * 트랜스크립트에서 아직 완료 알림이 없는 백그라운드 도구 호출의 id.
 *
 * 🚨 완료 알림은 `user` 뿐 아니라 `attachment`·`queue-operation` 레코드로도 남는다. 그래서 레코드 종류를
 * 가리지 않고 줄 전체에서 찾는다.
 *
 * @param {string | null} text 트랜스크립트(jsonl). 없으면 돌고 있는 것이 없다
 * @param {number} now 지금(ms)
 * @returns {string[]}
 */
export function pendingBackground(text, now) {
  if (typeof text !== 'string') return [];
  const started = new Map();
  const finished = new Set();
  for (const line of text.split('\n')) {
    for (const match of line.matchAll(COMPLETION_ID)) finished.add(match[1]);
    if (!line.includes('run_in_background')) continue;
    let json;
    try {
      json = JSON.parse(line);
    } catch {
      continue;
    }
    if (json?.type !== 'assistant' || !Array.isArray(json.message?.content)) continue;
    for (const part of json.message.content) {
      if (part?.type === 'tool_use' && part.input?.run_in_background === true) started.set(part.id, Date.parse(json.timestamp));
    }
  }
  return [...started].filter(([id, at]) => !finished.has(id) && now - at <= BACKGROUND_MAX_AGE_MS).map(([id]) => id);
}

/**
 * 돌고 있는 묶음을 어떻게 할 것인가. 완료 알림이 세션을 다시 깨우므로 기다리는 세션을 되밀면 턴만 쓴다.
 * 그렇다고 무조건 통과시키면 알림이 영영 안 오는 작업이 세션을 말없이 세운다. 그래서 묶음마다 한 번 알려 세션이
 * 가르게 하고, 그 뒤에 일을 이어 갔으면(도구를 많이 썼으면) 다시 판정한다.
 *
 * @returns {{digest: string, tools: number | null} | null} 알려야 하면 새 기록, 지금은 놓아줄 자리면 null
 */
function backgroundNoticeDue(notice, ids, toolUses) {
  const digest = ids.join(',');
  const quiet = notice?.digest === digest && typeof toolUses === 'number' && typeof notice.tools === 'number' && toolUses - notice.tools <= BACKGROUND_QUIET_TOOLS;
  return quiet ? null : { digest, tools: toolUses };
}

/**
 * 웨이브 보고 대기 한 번의 시한(ms). 🚨 Bash 도구는 foreground 호출을 최대 600000ms 에 죽이므로 그 안에 둔다 —
 * 넘으면 대기가 끝나기 전에 끊긴다. map-run 의 references/wave.md 대기 명령이 같은 값을 쓴다.
 */
export const WAVE_WAIT_MS = 540000;

/** 잰 컨텍스트가 인계 문턱을 넘었는가. 못 쟀으면 거짓이다 — 0 도 큰 값도 믿을 근거가 없다. */
export const contextDue = ({ measured, contextTokens, contextLimit }, ratio = HANDOFF_RATIO) =>
  measured === true && contextLimit > 0 && contextTokens / contextLimit >= ratio;

/** 웨이브를 새로 시작하기 전에 넘겨야 하는가. 창 크기를 추정했으면 낮은 문턱을 쓰지 않는다 — 큰 창의 세션이 한참 일찍 걸린다. */
export const waveStartDue = (context) => contextDue(context, context.windowGuessed ? HANDOFF_RATIO : WAVE_START_RATIO);

/** 웨이브가 도는 동안의 되밂. 워커의 보고를 받고 정산하고 빈자리를 채우는 길만 말한다. */
function waveReason(epic, wave, tickets, queue) {
  const list = tickets.map((t) => `${t.id}→${t.dispatchId}`).join(', ');
  return (
    `${epic} 의 웨이브(${wave.runId})가 돌고 있다 — 워커에게 나간 티켓 ${tickets.length}건(${list}). ` +
    `**그 티켓을 다시 claim 하지 않고 워커의 보고를 기다린다**: ` +
    `\`orca orchestration check --run ${wave.runId} --wait --types "worker_done,escalation,question" --timeout-ms ${WAVE_WAIT_MS} --json\` ` +
    `(Bash 호출의 timeout 을 그보다 길게 준다). ` +
    `빈 결과·시한 초과는 실패가 아니다 — \`wave.mjs attention\` 으로 답 안 한 질문과 멈춘 워커가 없는지 보고 다시 기다린다. 질문에는 답하고, worker_done 이 온 티켓은 ` +
    `\`wave.mjs settle <티켓>\` 으로 판정받아 검증한 뒤 \`--apply\`(떨어뜨리면 \`--apply --park\`)로 병합·정리하고 웨이브에서 뺀다. ` +
    fillHint(tickets.length, queue) +
    `웨이브가 비면 평소처럼 다음 티켓을 민다.`
  );
}

/** 빈자리와 대기 티켓이 둘 다 있을 때만 채우라고 한다. 지금 넣을 수 있는지는 bd 와 파일 겹침을 보는 `fill` 이 가른다. */
function fillHint(running, queue) {
  const free = (queue?.width ?? 0) - running;
  if (free <= 0 || !queue.tickets.length) return '';
  return (
    `**빈자리 ${free} · 대기열 ${queue.tickets.length}건** — 정산한 티켓을 \`bd close\` 한 뒤 \`wave.mjs fill\` 로 채운다` +
    `(닫아야 뒤 티켓이 풀린다). 띄울 것이 없다고 답하면 그대로 보고를 기다린다. `
  );
}

/**
 * 멈춰도 되는가.
 *
 * @param {{
 *   marker: {epic: string} | null,
 *   contextTokens: number,
 *   contextLimit: number,
 *   frontier: ReturnType<typeof classifyFrontier> | null,
 *   epicOpen?: boolean,
 *   stalled: boolean,
 *   isStopEvent?: boolean,
 *   owner?: boolean,
 *   measured?: boolean,
 *   closedSinceSession?: number | null,
 *   handoffRatio?: number,
 *   handoffClosed?: number | null,
 *   background?: string[],
 *   toolUses?: number | null,
 * }} input `background` 는 돌고 있는 백그라운드 호출(`pendingBackground`), `toolUses` 는 트랜스크립트의 도구 호출 수다. `handoffClosed` 가 `null` 이면 티켓 수 축이 없는 맵이다(`handoffClosedOf`). `frontier` 가 null 이면 «모름» 이다 — bd 를 못 읽었다는 뜻이지 비었다는 뜻이 아니다.
 *   `owner` 를 주지 않으면 주인 자리에서 본 판정이다. `measured` 가 거짓이면 `contextTokens` 는
 *   «못 쟀다» 는 뜻이지 «비었다» 가 아니다. `closedSinceSession` 의 `null` 도 «모름» 이라 문턱을 넘은 것으로 읽지 않는다.
 * @returns {{block: boolean, reason?: string, clear?: boolean, ratio: number, waveConsidered?: string[]}} `waveConsidered` 는 병렬로 나눌지 보라고 한 묶음이다 — 마커에 남겨 다시 묻지 않는다
 */
export function decide({
  marker,
  contextTokens,
  contextLimit,
  frontier,
  epicOpen = true,
  stalled,
  isStopEvent = true,
  owner = true,
  measured = false,
  closedSinceSession = null,
  handoffRatio = HANDOFF_RATIO,
  handoffClosed = HANDOFF_CLOSED_TICKETS,
  background = [],
  toolUses = null,
}) {
  const ratio = contextLimit > 0 ? contextTokens / contextLimit : 0;
  const pct = `${Math.round(ratio * 100)}%`;

  // 🚨 Stop 이 아닌 이벤트에서는 아무 말도 하지 않는다. 배선이 `PostToolUse` 로 들어가면 파일을
  // 고칠 때마다 판정이 터져 «작업 중» 을 «멈추려 함» 으로 오해한 잔소리가 된다(실측으로 밟았다).
  if (!isStopEvent) return { block: false, ratio };
  // 🚨 되민 뒤 진전이 없으면 놓아준다(머리말).
  if (stalled) return { block: false, ratio };
  // 가드는 선언한 세션에만 붙는다 — 맵을 밀고 있지 않은 세션까지 막으면 못 쓰는 도구가 된다.
  if (!marker?.epic) return { block: false, ratio };
  // 같은 worktree 의 다른 세션이다(`ownership`) — 막지도, 주인의 선언을 지우지도 않는다.
  if (!owner) return { block: false, ratio };
  // 인계를 보낸 세션이다 — 새 세션이 claim 해 마커를 새로 쓸 때까지 이 칸이 남는다. 또 밀면 맵을 두 세션이 민다.
  if (marker.handedOffAt) return { block: false, ratio };
  // 사람이 끈 동안, 또는 답을 기다리는 동안 맵이 닫혔으면 선언까지 지운다 — 남기면 재개할 맵 없는 표시만 남는다.
  if (marker.paused || marker.awaiting) {
    const done = frontier && !epicOpen && frontier.pushable.length === 0 && !isWaiting(frontier);
    return done ? { block: false, clear: true, ratio } : { block: false, ratio };
  }
  // 웨이브는 마커가 말하므로 bd 를 못 읽어도 선다 — 워커가 도는 동안 코디네이터가 떠나면 보고를 받을 이가 없다.
  const inFlight = pendingWave(marker);
  const queued = queuedOf(marker);
  // 코디네이터는 판정만 하므로 닫은 수가 컨텍스트를 말해 주지 않는다. 컨텍스트를 못 쟀을 때만 그 수로 물러선다.
  const closedLimit = (inFlight.length || queued.length) && measured ? null : handoffClosed;
  const closedDue = closedLimit != null && closedSinceSession != null && closedSinceSession >= closedLimit;
  if (inFlight.length) {
    const due = contextDue({ measured, contextTokens, contextLimit }, handoffRatio);
    if (!due && !closedDue) return { block: true, ratio, reason: waveReason(marker.epic, marker.wave, inFlight, marker.waveQueue) };
    return {
      block: true,
      ratio,
      reason:
        `${due ? `컨텍스트 ${pct} 다` : `컨텍스트를 못 쟀고 이 세션이 ${closedSinceSession}건을 닫았다`}. ${marker.epic} 의 웨이브(${marker.wave.runId})에 워커 ${inFlight.length}건이 돌고 대기열에 ${queued.length}건이 남았다. ` +
        `새 워커를 띄우지 않고 **도는 웨이브를 정산하지 않고 그대로 ${HANDOFF_SKILL} 로 넘긴다**(\`--bd ${marker.epic}\`) — 워커와 대기열은 새 세션이 이어받는다. ` +
        `이미 병합한 티켓이 안 닫혔으면 그것만 닫고 넘긴다. 🚨 마커는 지우지 않는다. 사용자에게 넘길지 묻지 않는다 — 그것이 규약이다.`,
    };
  }
  if (background.length) {
    const backgroundNotice = backgroundNoticeDue(marker.backgroundNotice, background, toolUses);
    if (!backgroundNotice) return { block: false, ratio };
    return {
      block: true,
      ratio,
      backgroundNotice,
      reason:
        `백그라운드 작업 ${background.length}건이 돌고 있다(${background.join(', ')}). ` +
        `**결과를 기다리는 작업이면 감시 도구를 더 부르지 말고 그대로 멈춘다** — 끝나면 완료 알림이 이 세션을 다시 깨운다. ` +
        `서버처럼 끝나지 않는 작업이면 기다리지 말고 다음 티켓을 민다.`,
    };
  }
  // 모르면 세션을 되밀지 않는다 — 다시 읽어 보라는 말뿐이라 턴만 쓴다. 가드가 사라진 것과 구분되도록 `unread` 로
  // 사람에게 알리고(mod 의 토스트) 선언은 남긴다. 실패 사유는 bd 조회 로그에 있다.
  if (!frontier) return { block: false, unread: true, ratio };

  const { pushable, questions, blocked, unscoped = [] } = frontier;
  if (isWaiting(frontier)) {
    const digest = waitingDigest(frontier);
    // 이미 보고한 묶음이다 — 사람이 답할 때까지 턴마다 같은 보고를 시키지 않는다.
    if (marker.reportedWaiting === digest) return { block: false, ratio };
    const asked = questions.length
      ? `답을 기다리는 질문이 ${questions.length}건이다(${questions.join(', ')}).`
      : `질문 티켓은 없는데 열린 티켓이 전부 막혀 있다 — 무엇에 막혔는지 \`bd blocked\` 로 본다.`;
    const held = blocked.length ? ` 거기 막힌 티켓 ${blocked.length}건(${blocked.join(', ')}).` : '';
    const scope = unscoped.length
      ? ` 🚨 ${unscoped.join(', ')} 는 기다리는 티켓이 적히지 않아 맵 전체를 세웠다 — 뒤로 밀어도 되는 질문이면 \`bd dep add <티켓> <질문>\` 으로 범위를 적고 나머지를 민다.`
      : '';
    const delegated = marker.delegation
      ? ` 지금은 위임 중이다 — 헌장의 Destination·완료 조건으로 판정되는 질문은 \`frontier-guard.mjs delegate-answer <질문> --choice "<고른 것>" --cite "<헌장 원문>" --why "<이유>"\` 로 답하고 민다. 헌장으로 판정되지 않는 질문만 남긴다.`
      : '';
    return {
      block: true,
      ratio,
      reported: digest,
      reason:
        `${marker.epic} 에 지금 밀 수 있는 티켓이 없다. ${asked}${held}${scope}${delegated} ` +
        `**기다리는 것을 한 번에 모아 보고하고 멈춘다** — 질문마다 배경(무엇을 하다 왜 갈렸는지), 선택지와 각 선택이 완료 조건에 무엇을 바꾸는지, 추천을 적는다. 사람은 앞 대화를 못 본 채 읽는다. ` +
        `🚨 사람의 답 없이 진행하지 않는다 — 쓰기와 claim 은 게이트가 막는다. 사람이 답하면 \`frontier-guard.mjs answer <질문> --quote "<사람이 친 원문>" --answer "<뜻>"\` 로 닫는다(닫히면 막힌 티켓이 풀린다). ` +
        `🚨 마커는 지우지 않는다 — 답이 오면 이 worktree 에서 이어 민다.`,
    };
  }
  const closing = pushable.length === 0;
  // 맵이 닫힌 것을 본 뒤에만 선언을 지운다 — 열린 자식이 0 이라는 것만으로는 «다 했다» 가 아니다.
  if (closing && !epicOpen) return { block: false, clear: true, ratio };

  const left = closing
    ? `프론티어는 비었지만 맵을 닫는 일(완료 조건 검증)이 남았고`
    : `프론티어가 ${pushable.length}건 남았지만`;
  const handoff = (why) => ({
    block: true,
    ratio,
    reason:
      `${why} ${marker.epic} 의 ${left} ` +
      `이 세션에서 더 밀지 않는다 — **${HANDOFF_SKILL} 로 넘긴다**(\`--bd ${marker.epic}\`). ` +
      `🚨 마커는 지우지 않는다 — worktree 당 파일 하나라 지우면 새 세션이 가드 없이 출발한다. ` +
      `보내는 세션은 지우지 않아도 멈출 수 있다(\`handoff.mjs send\` 가 인계를 적으면 더 밀지 않는다). ` +
      `사용자에게 넘길지 묻지 않는다 — 그것이 규약이다.`,
  });

  // 🚨 1차 축이다 — 계측기가 죽어도 서고, 창 크기가 바뀌어도 뜻이 안 변한다(머리말).
  if (closedDue) {
    return handoff(`이 세션이 ${closedSinceSession}건을 닫았다(문턱 ${handoffClosed}건 — 티켓 하나가 세션의 40~50% 다).`);
  }
  if (contextDue({ measured, contextTokens, contextLimit }, handoffRatio)) {
    return handoff(`컨텍스트 ${pct} 다(${contextTokens.toLocaleString()} / ${contextLimit.toLocaleString()}).`);
  }

  if (closing) {
    return {
      block: true,
      ratio,
      reason:
        `${marker.epic} 의 프론티어가 비었다. 그것은 «다 했다» 일 수도, «티켓을 안 만들었다» 일 수도 있다 — 닫기 전에 가른다. ` +
        `**새 컨텍스트의 서브에이전트 하나**에게 헌장(Destination·완료 조건·확정된 결정)과 이 맵의 변경 범위를 주고, ` +
        `완료 조건을 줄마다 실제로 돌려 참/거짓과 그 출력을 받아 온다. 헌장의 「아직 규정 못 한 것」이 비었는지도 본다. ` +
        `거짓인 줄과 남은 안개는 그 자리에서 티켓으로 만든다(그러면 프론티어가 다시 찬다). ` +
        `확정된 결정을 뒤집는 지적은 반영하지 않고 \`bd create --labels ${QUESTION_LABEL}\` 질문으로 주차한다. ` +
        (marker.delegation ? `위임으로 답한 결정이 있으면 먼저 \`frontier-guard.mjs delegation-report\` 로 보고서를 만들고, 그 경로를 close reason 에 싣고 사용자에게 알린다. ` : '') +
        `전부 참이면 \`bd close ${marker.epic} --reason "<줄마다의 관측>"\` 으로 맵을 닫는다 — 닫힌 것을 보고서야 가드가 선언을 지운다. ` +
        `맵을 접는 것이라면 \`frontier-guard.mjs clear\` 로 선언을 직접 지운다.`,
    };
  }

  const startable = queued.filter((id) => pushable.includes(id));
  if (startable.length) {
    return {
      block: true,
      ratio,
      reason:
        `${marker.epic} 의 대기열에 띄울 수 있는 티켓이 ${startable.length}건 있다(${startable.join(', ')}). ` +
        `직접 claim 하지 않고 \`wave.mjs fill\` 로 띄운다. 띄우지 못하면 결과의 \`waiting\` 에 티켓마다 사유가 있다 — 그 사유를 푼다. ` +
        `승인한 계획에서 뺄 티켓이면 \`wave.mjs drop <티켓>\` 이다.`,
    };
  }

  // 기본이 한 티켓씩이라 병렬로 나눌 수 있는 맵도 말없이 순차로 간다. 처음 보는 티켓이 섞인 묶음에서 한 번만 묻는다.
  const considered = marker.waveConsidered ?? [];
  if (!queued.length && pushable.length > 1 && pushable.some((id) => !considered.includes(id))) {
    return {
      block: true,
      ratio,
      waveConsidered: pushable,
      reason:
        `${marker.epic} 에 지금 밀 수 있는 티켓이 ${pushable.length}건이다(${pushable.join(', ')}). ` +
        `**하나씩 밀기 전에 병렬로 나눌 수 있는지 먼저 본다.** 이미 잡은 티켓이 있으면 그것을 마친 뒤다. ` +
        `map-run 의 \`references/wave.md\` 대로 선행 티켓과 예상 파일을 적고 \`wave.mjs start <티켓>... --width <동시 실행 수> --dry-run\` 으로 계획을 내 사용자의 승인을 받는다(헌장이 미리 승인했으면 바로 띄운다). ` +
        `파일이 겹치거나 나눌 만큼 크지 않으면 그 이유를 한 줄 남기고 다음 티켓을 \`${claimCommand('<id>', assigneeOf(marker.worktree))}\` 해 이어간다. 이 묶음으로는 다시 묻지 않는다.`,
    };
  }

  // 못 잰 컨텍스트를 «여유» 로 말하지 않는다 — 그 문장이 세션에게 «계속해도 된다» 로 읽힌 자리다.
  const gauge = measured
    ? `컨텍스트는 ${pct} 라 아직 넘길 자리가 아니다`
    : `🚨 컨텍스트는 **계측 불가**다(잰 값이 없다) — 그 값으로 판정하지 않는다`;
  // 끈 맵에서 계측까지 죽으면 남은 축이 없다 — 0% 를 여유로 읽지 않도록 헌장의 대체 규칙을 가리킨다.
  const counted =
    handoffClosed == null
      ? measured
        ? `이 맵은 티켓 수 축을 껐다(닫은 ${closedSinceSession ?? '?'}건) — 컨텍스트만 본다`
        : `그리고 이 맵은 티켓 수 축을 껐다 — 남은 축이 없으니 헌장의 대체 규칙(인계 시점)으로 스스로 판정한다`
      : closedSinceSession == null
        ? `그리고 닫은 티켓 수도 모른다(bd 가 답을 못 했다) — 이 세션이 claim 뒤 닫은 수를 스스로 세어 판정한다`
        : `잣대는 이 세션이 닫은 티켓 수다: 지금 ${closedSinceSession}/${handoffClosed}건`;
  const waitingParts = [questions.length && `질문 ${questions.length}건`, blocked.length && `막힌 티켓 ${blocked.length}건`].filter(Boolean);
  const parked = waitingParts.length
    ? `${waitingParts.join('·')}은 답을 기다리므로 건드리지 않는다${marker.delegation && questions.length ? ` — 위임 중이므로 헌장으로 판정되는 질문은 \`delegate-answer\` 로 답한다` : ''}. `
    : '';
  return {
    block: true,
    ratio,
    reason:
      `${marker.epic} 의 프론티어가 ${pushable.length}건 남았다(${pushable.join(', ')}). ${parked}` +
      `**곧장 다음 티켓을 \`${claimCommand('<id>', assigneeOf(marker.worktree))}\` 하고 이어간다 — «다음으로 갈까요?» 라고 묻지 않는다.** ` +
      `${gauge}. ${counted}. 멈춰도 되는 자리는 넷뿐이다: ` +
      `${STOP_PLACES(`${Math.round(handoffRatio * 100)}%`, handoffClosed)}. ` +
      `그 넷이 아니면 보고는 작업 사이가 아니라 세션 끝에 한 번 한다.`,
  };
}
