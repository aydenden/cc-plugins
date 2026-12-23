/**
 * mod(`hooks/register.mjs`)의 순수 로직 — `frontier-guard.mjs status` 출력과 세션의 컨텍스트 측정값을
 * 상태줄 문구와 Stop 판정으로 바꾼다.
 *
 * 마커 경로·프론티어는 CLI 가 계속 소유한다. mod 는 `node:` 모듈을 못 쓰므로 키 계산을 다시 짜면
 * 같은 규칙이 두 벌이 된다. mod 가 새로 가져오는 것은 컨텍스트뿐이다 — 세션이 실제 창 크기와 점유를
 * 알려주므로 트랜스크립트를 파싱하거나 모델 이름에서 창을 추측할 필요가 없다.
 *
 * `node:` import 를 두지 않는다. 이 파일은 hooks module 이 import 하므로 mod 의 실행 환경에서 돌아야 한다.
 */

import { HANDOFF_RATIO, HANDOFF_SKILL, handoffClosedOf, pendingWave, waveStateOf } from './guard-core.mjs';

/**
 * `frontier-guard.mjs status` 의 stdout 을 읽는다. 못 읽으면 null(«모름»)이고, 가드는 모를 때 통과시킨다.
 *
 * @param {string | undefined} stdout
 * @returns {{
 *   markerPath: string,
 *   marker: {epic: string} | null,
 *   frontier: {pushable: string[], questions: string[], blocked: string[]} | null,
 *   epicOpen?: boolean,
 *   epicTitle?: string | null,
 *   claimed?: {id: string, title: string | null}[] | null,
 * } | null} `frontier` 가 null 이면 CLI 가 bd 를 못 읽은 것이다.
 */
export function parseStatus(stdout) {
  try {
    const json = JSON.parse(stdout);
    return json && typeof json === 'object' ? json : null;
  } catch {
    return null;
  }
}

/**
 * `frontier-guard.mjs judge`·`status` 에 넘길 컨텍스트 인자. 세션이 실제 창을 알려주므로 모델 이름에서
 * 추측하지 않는다. CLI 는 이것을 세션별로 남겨, 모델이 `status` 를 직접 불러도 같은 값을 읽는다
 * (`lib/context-reading.mjs`).
 *
 * 창은 늘 싣고 채움은 있을 때만 싣는다 — 측정 전(새 세션·압축 직후)에는 채움이 없으니 CLI 가 «못 쟀다» 로
 * 판정하고, 지난 큰 값이 남아 이른 인계를 시키지도 않는다. 0 을 여유로 읽히게 두지 않는다.
 *
 * @param {{context?: {tokens?: number, window?: number}} | null} usage
 * @returns {string[]}
 */
export function usageArgs(usage) {
  const { tokens, window } = usage?.context ?? {};
  if (!(window > 0)) return [];
  return [...(typeof tokens === 'number' && tokens >= 0 ? ['--tokens', String(tokens)] : []), '--window', String(window)];
}

/** 상태줄에 그리는 맵 제목의 최대 글자 수. 한글은 터미널 두 칸이라 칸이 아니라 글자로 센다. */
export const EPIC_TITLE_MAX = 20;

/** 상태줄에 그리는 잡은 티켓 제목의 최대 글자 수. 지금 미는 일이라 맵보다 길게 둔다. */
export const TICKET_TITLE_MAX = 40;

/** 글자(코드 포인트) 단위로 자른다 — 문자열 길이로 자르면 서로게이트 쌍이 갈라진다. */
function clip(text, max) {
  const chars = [...text];
  return chars.length > max ? `${chars.slice(0, max).join('')}…` : text;
}

/** `🧭 [맵][잡은 티켓]`. 사람은 bd id 를 모르므로 제목을 쓰고, 제목이 없을 때만 id 로 물러선다. */
function heading(status, withTicket) {
  const epic = `[${clip(status.epicTitle || status.marker.epic, EPIC_TITLE_MAX)}]`;
  const [first, ...rest] = (withTicket && status.claimed) || [];
  if (!first) return `🧭 ${epic}`;
  const more = rest.length ? ` +${rest.length}` : '';
  return `🧭 ${epic}[${clip(first.title || first.id, TICKET_TITLE_MAX)}${more}]`;
}

/**
 * 상태줄 한 줄. 선언하지 않은 세션이면 undefined(상태줄을 지운다).
 *
 * 열린 티켓은 밀기·막힘·질문으로 빠짐없이 갈리므로 셋을 늘 그린다 — 멈춘 이유가 막힘인지 질문인지가
 * 한 줄에서 보여야 한다. 문턱이 있는 값(닫음·컨텍스트)은 `값/문턱` 으로 그린다.
 *
 * @param {ReturnType<typeof parseStatus>} status
 * @param {{context?: {tokens?: number, window: number, percent?: number}} | null} usage
 * @returns {string | undefined}
 */
export function statusLine(status, usage) {
  if (!status?.marker?.epic) return undefined;
  if (status.owner === false) return `${heading(status, false)} · 다른 세션이 주인`;
  const parts = [heading(status, true)];
  if (status.marker.paused) parts.push('⏸ 일시정지');
  if (status.marker.awaiting) parts.push(`⌛ 답 대기: ${clip(status.marker.awaiting.reason, TICKET_TITLE_MAX)}`);
  const count = (ids) => (status.frontier ? ids.length : '?');
  const { pushable = [], blocked = [], questions = [] } = status.frontier ?? {};
  parts.push(`밀기 ${count(pushable)}`, `막힘 ${count(blocked)}`, `질문 ${count(questions)}`);
  const inFlight = pendingWave(status.marker).length;
  const queue = waveStateOf(status.marker)?.queue;
  if (queue) parts.push(`웨이브 ${inFlight}/${queue.width}`, `대기열 ${queue.tickets.length}`);
  else if (inFlight) parts.push(`웨이브 ${inFlight}건 대기`);
  if (status.frontier?.unscoped?.length) parts.push(`범위 없는 질문 ${status.frontier.unscoped.length} — 맵 정지`);
  // 위임 중이라는 사실과 에이전트가 대신 고른 수를 늘 보인다 — 사람이 돌아와 무엇을 볼지 아는 자리다.
  if (status.marker.delegation) parts.push(`위임 답변 ${status.delegated ?? '?'}`);
  const closed = status.closedSinceSession;
  const limit = handoffClosedOf(status.marker);
  // 축을 끈 맵은 문턱 없이 센 값만 그린다 — 없는 문턱을 그리면 «인계할 때» 가 거짓으로 뜬다.
  const threshold = limit == null ? '' : `/${limit}`;
  // 주인인데 못 셌으면 세션이 스스로 세야 한다 — 칸을 지우면 그 사실이 안 보인다.
  if (typeof closed === 'number') parts.push(`닫음 ${closed}${threshold}`);
  else if (status.owner === true && limit != null) parts.push(`닫음 ?${threshold}`);
  const percent = usage?.context?.percent;
  parts.push(`컨텍스트 ${typeof percent === 'number' ? `${percent}%` : '?'}/${HANDOFF_RATIO * 100}%`);
  const due = (limit != null && typeof closed === 'number' && closed >= limit) || (typeof percent === 'number' && percent >= HANDOFF_RATIO * 100);
  if (due) parts.push('인계할 때');
  return parts.join(' · ');
}

/**
 * 입력창 위 띠의 상태. 되밀릴 수 있는 세션에만 있다 — 첫 되밂 전에도 미리 끌 수 있게 맵을 미는 내내 그린다.
 *
 * @param {ReturnType<typeof parseStatus>} status
 * @returns {{paused: boolean} | null} 띠가 없는 세션이면 null
 */
export function bandOf(status) {
  if (!status?.marker?.epic || status.owner === false || status.marker.handedOffAt) return null;
  return { paused: Boolean(status.marker.paused) };
}

/** 띠의 왼쪽 글. */
export function bandText({ paused, pushes }) {
  if (paused) return '⏸ 가드 일시정지 중 · 질문 게이트는 켜져 있음';
  return pushes > 0 ? `🧭 가드 동작 중 · 되밀림 ${pushes}회` : '🧭 가드 동작 중';
}

/** 띠의 버튼. 이미 되민 턴은 취소되지 않으므로 전환은 «다음 멈춤부터» 로 말한다. */
export function toggleOf(paused) {
  return paused
    ? { label: '▶', command: 'resume', toast: '▶ 가드 재개 — 다음 멈춤부터 다시 판정합니다' }
    : { label: '⏸', command: 'pause', toast: '⏸ 가드 일시정지 — 다음 멈춤부터 되밀지 않습니다' };
}

/** 맵의 티켓이나 선언을 움직이는 셸 명령. status 는 bd 를 여러 번 부르므로 이것이 돈 뒤에만 상태줄을 다시 그린다. */
const MAP_COMMAND = /\bbd\s+(update|close|create|reopen|dep|human|label|delete|defer)\b|frontier-guard|\bwave\.mjs\b/;

/** 그 셸 명령이 상태줄의 숫자를 바꿀 수 있는가. */
export const movesMap = (command) => typeof command === 'string' && MAP_COMMAND.test(command);

/**
 * 맵을 미는 세션이 압축될 때 요약 지시와 압축 뒤 대화에 남길 말. 그 세션의 맵이 아니면 undefined.
 *
 * 압축된 세션은 맵의 운영 규약을 잃는다. 그렇다고 압축을 막으면 창이 넘칠 때 막다른 길이 된다 —
 * 그래서 막지 않고, 하던 티켓까지만 가서 넘기라고 남긴다. 주인이 아직 정해지지 않은(null) 맵은 이
 * 세션이 claim 한 직후일 수 있어 지시를 남긴다.
 *
 * @param {ReturnType<typeof parseStatus>} status
 * @returns {string | undefined}
 */
export function compactNote(status) {
  const epic = status?.marker?.epic;
  if (!epic || status.owner === false) return undefined;
  return (
    `이 세션은 맵 ${epic} 을 밀고 있었고 방금 대화가 압축됐다. 맵 id 와 지금 claim 한 티켓 id 는 요약에 남긴다. ` +
    `압축된 세션은 맵의 운영 규약을 잃으므로 새 티켓을 잡지 않는다 — 하던 티켓을 닫을 수 있는 자리까지만 가고 ` +
    `${HANDOFF_SKILL} --bd ${epic} 으로 넘긴다.`
  );
}
