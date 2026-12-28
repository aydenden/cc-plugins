/**
 * 넘기는 세션의 백그라운드 작업을 살려 두고 새 세션이 결과를 받는 길 — 판정만 있는 순수 로직.
 *
 * 완료 알림은 작업을 띄운 세션에만 온다. 그래서 새 세션은 출력 파일을 지켜본다(`wait-output.mjs`). 끝난 셸 작업의
 * 출력 파일은 마지막 줄이 `[exited with code N]` 이나 `[killed]` 다(실측: 끝난 작업 거의 전부).
 */

const ENDED = /^\[(?:exited with code (-?\d+)|killed)\]$/;

/**
 * 출력의 끝부분으로 끝난 까닭을 읽는다.
 *
 * @param {string} tail 출력 파일의 끝부분
 * @returns {{ended: 'exit', code: number} | {ended: 'killed'} | null} 아직 돌면 `null`
 */
export function outcomeOf(tail) {
  const last = String(tail).trimEnd().split('\n').at(-1).trim();
  const match = ENDED.exec(last);
  if (!match) return null;
  return match[1] === undefined ? { ended: 'killed' } : { ended: 'exit', code: Number(match[1]) };
}

/**
 * `orca terminal show --json` 의 출력으로 그 탭이 사라졌는지 읽는다. 다른 실패(orca 가 잠깐 안 뜸)는 모르는 것이지 사라진 것이 아니다.
 *
 * 🚨 막 닫힌 탭은 한동안 조회가 성공하고 `connected: false` 와 `exitCause` 로만 드러난다(실측).
 */
export function isTerminalGone(output) {
  let reply;
  try {
    reply = JSON.parse(output);
  } catch {
    return false;
  }
  if (reply?.ok === false) return reply.error?.code === 'terminal_handle_stale';
  const terminal = reply?.result?.terminal;
  return terminal?.connected === false && Boolean(terminal.exitCause);
}

/**
 * `send --keep-output` 의 계획.
 *
 * @param {{outputs?: string | true, terminal?: string, own?: string, closeSelf?: boolean}} input `outputs` 는 쉼표로 나눈 출력 파일,
 *   `terminal` 은 작업이 도는 탭(앞 세션에게서 이어받은 작업이면 그 원래 탭), `own` 은 이 세션의 탭
 * @returns {{files: string[], terminal: string | null} | {error: string} | null} 살려 둘 것이 없으면 `null`
 */
export function keepPlanOf({ outputs, terminal, own, closeSelf = false }) {
  if (outputs === undefined) return null;
  const files = typeof outputs === 'string' ? outputs.split(',').map((file) => file.trim()).filter(Boolean) : [];
  if (!files.length) return { error: '--keep-output 에는 살려 둘 작업의 출력 파일 경로를 준다(여럿이면 쉼표로 나눈다).' };
  const host = terminal ?? own ?? null;
  if (closeSelf && host === (own ?? null)) {
    return { error: '이 탭에서 도는 작업을 살리려면 --close-self 를 뺀다 — 탭이 닫히면 작업도 끝난다. 작업이 끝난 뒤 새 세션의 감시가 이 탭을 닫는다.' };
  }
  return { files, terminal: host };
}
