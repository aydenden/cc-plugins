/**
 * 웨이브 대기열 — 어느 티켓을 지금 띄워도 되는가. 파일·프로세스를 만지지 않는다.
 *
 * 하나를 정산할 때마다 하나를 넣으므로 순서를 묶음으로 나눌 수 없다. 대신 넣는 순간마다 선행 티켓이 닫혔는지와
 * 도는 티켓과 파일이 겹치는지를 다시 본다. 못 넣는 티켓은 건너뛰고 사유를 돌려준다.
 */
import { QUESTION_LABEL } from './guard-core.mjs';
import { releaseCommand } from './ticket.mjs';
import { FILES_KEY, worktreeNameOf } from './wave-plan.mjs';

/**
 * 예상 시간이 이 이상이면 티켓을 나누라고 한다. 워커 기록 442개에서 30분 미만은 0.6%, 45분 이상은 27% 가 50만 토큰을 넘었다.
 */
export const LARGE_TICKET_MINUTES = 45;

export const filesCommand = (id) => `bd update ${id} --set-metadata "${FILES_KEY}=<경로>,<폴더/>"`;

/** 저장소 기준 경로 하나. glob 은 그 앞의 폴더로 넓힌다 — 좁게 읽으면 겹침을 놓친다. */
function pathOf(raw) {
  const text = raw.trim().replace(/\\/g, '/');
  const glob = text.search(/[*?[{]/);
  const fixed = glob < 0 ? text : text.slice(0, text.lastIndexOf('/', glob) + 1);
  return fixed.replace(/^(\.\/)+/, '').replace(/\/+$/, '').replace(/^\.$/, '');
}

/**
 * 티켓이 건드릴 파일(`metadata.files`, 쉼표 구분). 폴더와 glob 을 받는다.
 *
 * @returns {string[] | null} 안 적혔으면 `null` — «없음» 이 아니라 «모름» 이다. 빈 문자열은 저장소 전체다
 */
export function expectedFilesOf(ticket) {
  const parts = String(ticket?.metadata?.[FILES_KEY] ?? '').split(',').filter((p) => p.trim());
  return parts.length ? parts.map(pathOf) : null;
}

const covers = (dir, file) => dir === '' || dir === file || file.startsWith(`${dir}/`);

/** 두 파일 목록이 겹치는가. 모르는 쪽이 있으면 겹치는 것으로 본다. 대소문자는 가리지 않는다(Windows). */
export function filesOverlap(a, b) {
  if (!a || !b) return true;
  const [xs, ys] = [a, b].map((list) => list.map((p) => p.toLowerCase()));
  return xs.some((x) => ys.some((y) => covers(x, y) || covers(y, x)));
}

/** 아직 안 닫힌 선행 티켓. 병합만으로는 풀리지 않고 `bd close` 가 되어야 빠진다. */
export const openBlockersOf = (ticket) =>
  (ticket.dependencies ?? []).filter((d) => d.type === 'blocks' && d.status !== 'closed').map((d) => d.depends_on_id);

/** 빈자리·파일과 상관없이 이 티켓을 띄울 수 없는 사유. 띄울 수 있으면 `null`. */
function holdReason(ticket, frontier) {
  if (ticket.labels?.includes(QUESTION_LABEL)) return '사람에게 묻는 질문이라 워커에게 맡기지 않는다.';
  if (frontier.unscoped?.length) return `범위 없는 질문(${frontier.unscoped.join(', ')})이 맵 전체를 세웠다 — 답을 받거나 \`bd dep add\` 로 범위를 적는다.`;
  if (ticket.assignee === worktreeNameOf(ticket.id) && ticket.status === 'in_progress') {
    return `워커 이름(${ticket.assignee})으로 잡혀 있는데 도는 웨이브에 없다 — 반쯤 뜬 워커가 남았는지 보고 정리한 뒤 \`${releaseCommand(ticket.id)}\` 로 놓는다.`;
  }
  const blockers = openBlockersOf(ticket);
  if (blockers.length) return `선행 티켓이 안 닫혔다: ${blockers.join(', ')}`;
  if (ticket.status !== 'in_progress' && !frontier.pushable.includes(ticket.id)) return `\`bd ready\` 에 없다(상태 ${ticket.status}).`;
  return null;
}

function overlapReason(ticket, busy) {
  const files = expectedFilesOf(ticket);
  const hit = busy.find((other) => filesOverlap(files, expectedFilesOf(other)));
  if (!hit) return null;
  if (!files) return `예상 파일을 몰라 혼자만 돌린다(지금 ${busy.map((t) => t.id).join(', ')}) — 알면 \`${filesCommand(ticket.id)}\``;
  if (!expectedFilesOf(hit)) return `${hit.id} 의 예상 파일을 몰라 함께 돌리지 않는다.`;
  return `${hit.id} 와 건드릴 파일이 겹친다.`;
}

/**
 * 지금 띄울 티켓을 대기열 순서대로 고른다.
 *
 * @param {{queued: object[], running: object[], slots: number, frontier: {pushable: string[], unscoped?: string[]}}} input
 *   `queued`·`running` 은 `bd show` 의 행(`normalizeBdOutput`), `frontier` 는 `readMap` 의 것
 * @returns {{start: object[], waiting: {ticket: string, reason: string}[]}}
 */
export function pickNext({ queued, running, slots, frontier }) {
  const start = [];
  const waiting = [];
  for (const ticket of queued) {
    const reason =
      holdReason(ticket, frontier) ??
      (start.length >= slots ? '빈자리가 없다.' : overlapReason(ticket, [...running, ...start]));
    if (reason) waiting.push({ ticket: ticket.id, reason });
    else start.push(ticket);
  }
  return { start, waiting };
}

/** 앞 티켓이 뒤에 적힌 티켓을 기다리는 계획의 문제. 순서가 맞으면 `null`. */
export function orderProblemOf(tickets) {
  const at = new Map(tickets.map((t, i) => [t.id, i]));
  for (const [i, ticket] of tickets.entries()) {
    const later = openBlockersOf(ticket).filter((id) => at.get(id) > i);
    if (later.length) return `${ticket.id} 는 뒤에 적은 ${later.join(', ')} 가 닫혀야 시작할 수 있다`;
  }
  return null;
}

/** 자기와 그 뒤에 줄줄이 걸린 티켓의 예상 시간 중 가장 긴 줄. 모르는 예상은 아는 것들의 평균으로 친다. */
function chainMinutesOf(tickets) {
  const known = tickets.map((t) => t.estimated_minutes).filter(Boolean);
  const fallback = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 1;
  const memo = new Map();
  const visit = (ticket, path) => {
    if (memo.has(ticket.id)) return memo.get(ticket.id);
    if (path.includes(ticket.id)) return 0;
    const after = tickets.filter((t) => openBlockersOf(t).includes(ticket.id)).map((t) => visit(t, [...path, ticket.id]));
    const total = (ticket.estimated_minutes || fallback) + Math.max(0, ...after);
    memo.set(ticket.id, total);
    return total;
  };
  for (const ticket of tickets) visit(ticket, []);
  return memo;
}

/**
 * 승인에 보일 대기열. 순서를 정할 근거(선행·파일·겹침)와 추천 순서, 승인 전에 고칠 것을 함께 낸다.
 *
 * @param {object[]} tickets 대기열 순서
 * @param {string[]} [runningIds] 지금 도는 티켓 — 이들을 기다리는 것은 계획 안의 일이다
 * @returns {{queue: object[], suggestedOrder: string[], warnings: string[]}}
 */
export function queuePlanOf(tickets, runningIds = []) {
  const inPlan = new Set([...tickets.map((t) => t.id), ...runningIds]);
  const chain = chainMinutesOf(tickets);
  const queue = tickets.map((ticket) => {
    const files = expectedFilesOf(ticket);
    return {
      ticket: ticket.id,
      estimatedMinutes: ticket.estimated_minutes || null,
      blockedBy: openBlockersOf(ticket),
      files,
      overlaps: files ? tickets.filter((t) => t !== ticket && expectedFilesOf(t) && filesOverlap(files, expectedFilesOf(t))).map((t) => t.id) : [],
    };
  });
  const warnings = queue.flatMap(({ ticket, files, estimatedMinutes, blockedBy }) => {
    const outside = blockedBy.filter((id) => !inPlan.has(id));
    return [
      ...(files ? [] : [`${ticket}: 예상 파일이 없어 혼자만 돌고, 다른 티켓이 도는 동안 계속 밀린다 — ${filesCommand(ticket)}`]),
      ...(estimatedMinutes ? [] : [`${ticket}: 예상 시간이 없어 추천 순서가 부정확하다 — bd update ${ticket} --estimate <분>`]),
      ...(estimatedMinutes >= LARGE_TICKET_MINUTES ? [`${ticket}: 예상 ${estimatedMinutes}분이다 — 워커의 창이 찰 크기라 따로 검증할 수 있는 조각으로 나눈다. 나눌 수 없으면 그 이유를 계획에 적고 그대로 둔다`] : []),
      ...(outside.length ? [`${ticket}: 계획 밖의 ${outside.join(', ')} 가 닫혀야 시작한다 — 이 대기열만으로는 풀리지 않는다`] : []),
    ];
  });
  return { queue, suggestedOrder: tickets.map((t) => t.id).sort((a, b) => chain.get(b) - chain.get(a)), warnings };
}
