/**
 * 웨이브에서 코디네이터가 아직 손대지 않은 것 — 답 없는 질문과 보고 없이 멈춘 워커.
 *
 * `check` 로 받아 간 배치는 곧바로 처리됨으로 표시되어 다시 오지 않는다. 그 배치를 읽다 놓치면 워커는 답을
 * 기다리며 서 있고 아무도 모른다. 그래서 웨이브 명령마다 우편함 기록(`inbox`, 소비하지 않는다)을 다시 대조한다.
 */

/** 워커가 새 세션으로 넘겼다고 알리는 메시지의 제목 앞머리. orca 는 넘긴 세션의 끝을 «보고 없이 멈춤» 으로 알린다. */
export const HANDED_OFF = '[인계]';

const INBOX_LIMIT = '200';

const dispatchOf = (message) => {
  try {
    const id = JSON.parse(message.payload ?? 'null')?.dispatchId;
    if (id) return id;
  } catch {
    // 아래에서 주소로 읽는다.
  }
  return [message.from_handle, message.to_handle].map((h) => /^dispatch:(.+)$/.exec(h ?? '')?.[1]).find(Boolean) ?? null;
};

/** orca 가 받아들인 `worker_done` 인가. 거부된 것도 같은 종류의 메시지로 온다. */
const isDone = (message) => {
  if (message.type !== 'worker_done') return false;
  try {
    return !JSON.parse(message.payload ?? 'null')?._orcaLifecycleRejection;
  } catch {
    return true;
  }
};

const stopReasonOf = (message) => {
  try {
    return JSON.parse(message.payload ?? 'null')?.stopReason ?? null;
  } catch {
    return null;
  }
};

/** 멈춘 워커의 종류와 할 일. */
function haltOf(message, { dispatchId, ticket, handedOff }) {
  if (handedOff) return { kind: 'handed-off', next: '워커가 새 세션으로 넘겼다. 다시 지시하지 않고 그 세션의 worker_done 을 기다린다.' };
  if (stopReasonOf(message) === 'lost') return ticket ? { kind: 'lost', next: `워커 터미널이 사라졌다. \`wave.mjs settle ${ticket}\` 로 판정받는다.` } : null;
  if (/usage limit/i.test(message.subject)) {
    return { kind: 'usage-limit', next: '다시 지시해도 또 멈춘다. 한도가 풀리는 때와 남은 일을 사용자에게 바로 알리고 `frontier-guard.mjs wait` 를 남긴다.' };
  }
  return {
    kind: 'stopped',
    next: `메시지 본문의 마지막 출력을 읽고 재개시킨다: \`orca orchestration send --to dispatch:${dispatchId} --subject "재개" --body "<멈춘 자리와 남은 일>"\``,
  };
}

/**
 * 손대지 않은 것의 목록. 오래된 것부터다.
 *
 * 🚨 답은 `reply` 로 묶인 것(`thread_id`)만 센다 — 같은 워커에게 보낸 다른 안내를 답으로 읽으면 질문이 묻힌다.
 *
 * @param {object[]} messages `inbox --run <run> --full` 의 행
 * @param {{runId: string, tickets: {id: string, dispatchId: string}[], now: string}} wave
 * @returns {{kind: 'question'|'stopped'|'usage-limit'|'lost'|'handed-off', ticket: string|null, dispatchId: string|null, messageId: string, subject: string, waitedMinutes: number, next: string}[]}
 */
export function attentionOf(messages, { runId, tickets, now }) {
  const rows = [...messages].sort((a, b) => a.sequence - b.sequence);
  const ticketOf = (dispatchId) => tickets.find((t) => t.dispatchId === dispatchId)?.id ?? null;
  const ended = new Set(rows.filter((m) => isDone(m) || stopReasonOf(m) === 'lost').map(dispatchOf));
  const report = (message, found) => ({
    ...found,
    ticket: ticketOf(dispatchOf(message)),
    dispatchId: dispatchOf(message),
    messageId: message.id,
    subject: message.subject,
    waitedMinutes: Math.round((Date.parse(now) - Date.parse(message.created_at)) / 60_000),
  });

  return rows.flatMap((message, at) => {
    const dispatchId = dispatchOf(message);
    if (message.type === 'question') {
      const answered = rows.some((m) => m.id !== message.id && m.thread_id === message.id);
      if (answered || ended.has(dispatchId)) return [];
      return [report(message, { kind: 'question', next: `본문은 \`orca orchestration inbox --run ${runId} --full\` 에 있다. \`orca orchestration reply --run ${runId} --id ${message.id} --body "<답>"\` 로 답한다. 사용자에게 물어 둔 질문이면 그 답이 온 뒤에 한다.` })];
    }
    if (message.type !== 'escalation' || rows.slice(at + 1).some((m) => dispatchOf(m) === dispatchId)) return [];
    const handedOff = rows.slice(0, at + 1).some((m) => (m.from_handle === message.from_handle || (dispatchId && dispatchOf(m) === dispatchId)) && String(m.subject).startsWith(HANDED_OFF));
    const halt = haltOf(message, { dispatchId, ticket: ticketOf(dispatchId), handedOff });
    return halt ? [report(message, halt)] : [];
  });
}

/**
 * 웨이브 명령의 결과에 손대지 않은 것을 붙인다. 없으면 칸을 만들지 않고, 못 읽으면 결과는 살리고 사유만 싣는다.
 *
 * @param {object} out 명령의 결과
 * @param {{wave: {runId: string, tickets: object[]} | null, now: string, orca: (args: string[]) => object}} input
 */
export function withAttention(out, { wave, now, orca }) {
  if (!wave?.runId) return out;
  try {
    const { messages } = orca(['orchestration', 'inbox', '--run', wave.runId, '--limit', INBOX_LIMIT]);
    const attention = attentionOf(messages, { runId: wave.runId, tickets: wave.tickets, now });
    return attention.length ? { ...out, attention } : out;
  } catch (error) {
    return { ...out, attentionUnread: error.message };
  }
}
