/**
 * 티켓의 담당자(그 일을 하는 worktree 이름)와 걸린 시간. 파일·프로세스를 만지지 않는다.
 *
 * 🚨 bd 는 담당자와 `--actor` 가 다르면 close 를 거부하고, 담당자가 남은 티켓은 `open` 이어도 다른 이름의
 * claim 을 거부한다(bd 1.3.4 실측). 그래서 잡기·닫기·놓기 명령을 여기서 짝으로 만든다.
 */

const quoted = (word) => (/^[\w.-]+$/.test(word) ? word : `"${word}"`);
const actorFlag = (name) => (name ? ` --actor ${quoted(name)}` : '');

/** worktree 경로의 폴더 이름. 경로가 없으면 `null`. */
export const assigneeOf = (worktree) => String(worktree ?? '').split(/[\\/]/).filter(Boolean).at(-1) ?? null;

export const claimCommand = (id, name) => `bd update ${id} --claim${actorFlag(name)}`;
export const closeCommand = (id, name) => `bd close ${id}${actorFlag(name)} --reason "<관측>"`;
/** 담당자까지 비워야 다른 worktree 가 잡을 수 있다. */
export const releaseCommand = (id) => `bd update ${id} --status open --assignee ""`;

/**
 * 웨이브 티켓을 워커 worktree 이름으로 잡는 bd 인자. 코디네이터가 먼저 잡아 둔 티켓은 넘겨받는다.
 *
 * @param {{ticket: {id: string, assignee?: string}, name: string, own: string | null}} input `own` 은 코디네이터 worktree 이름
 * @returns {string[]}
 * @throws 다른 담당자가 잡고 있으면 — 그쪽에서 돌고 있을 수 있어 빼앗지 않는다
 */
export function waveClaimArgs({ ticket, name, own }) {
  const holder = ticket.assignee || null;
  if (holder && holder !== name && holder !== own) {
    throw new Error(`${ticket.id} 의 담당자는 ${holder} 다 — 그쪽에서 돌고 있지 않은 것을 확인하고 \`${releaseCommand(ticket.id)}\` 로 놓은 뒤 웨이브에 넣는다.`);
  }
  return ['update', ticket.id, '--claim', '--assignee', name, '--actor', holder ?? name];
}

const minutesBetween = (from, to) => {
  const ms = Date.parse(to) - Date.parse(from);
  return Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 6000) / 10 : null;
};

/**
 * 예상과 실제(분). 실제는 claim 부터 close(안 닫혔으면 `now`)까지라 답·인계를 기다린 시간도 들어 있다.
 *
 * @param {{estimated_minutes?: number, started_at?: string, closed_at?: string} | null} ticket
 * @param {string} now
 * @returns {{estimatedMinutes: number | null, elapsedMinutes: number | null}} 모르는 값은 `null`
 */
export function timingOf(ticket, now) {
  return {
    estimatedMinutes: ticket?.estimated_minutes || null,
    elapsedMinutes: ticket?.started_at ? minutesBetween(ticket.started_at, ticket.closed_at ?? now) : null,
  };
}

const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return Math.round((sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2) * 10) / 10;
};

/**
 * 맵의 시간 기록. 중앙값은 닫힌 티켓으로만 낸다 — 다음 예상의 기준이다.
 *
 * @param {object[]} rows 맵의 자식(질문은 부르는 쪽이 뺀다)
 * @param {string} now
 */
export function timingReport(rows, now) {
  const tickets = rows
    .filter((r) => r.started_at || r.estimated_minutes)
    .map((r) => ({ id: r.id, title: r.title ?? '', status: r.status, assignee: r.assignee ?? null, startedAt: r.started_at ?? null, closedAt: r.closed_at ?? null, ...timingOf(r, now) }));
  const done = tickets.filter((t) => t.status === 'closed' && t.elapsedMinutes !== null);
  const compared = done.filter((t) => t.estimatedMinutes);
  return {
    medianElapsedMinutes: median(done.map((t) => t.elapsedMinutes)),
    measured: done.length,
    medianActualOverEstimate: median(compared.map((t) => t.elapsedMinutes / t.estimatedMinutes)),
    compared: compared.length,
    tickets,
  };
}
