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

const replyOf = (output) => {
  try {
    return JSON.parse(output);
  } catch {
    return null;
  }
};

/**
 * `orca terminal show --json` 의 출력으로 읽은 탭의 상태. orca 가 답하지 않은 것은 `unknown` 이다 — 사라진 것이 아니다.
 *
 * 🚨 막 닫힌 탭은 한동안 조회가 성공하고 `connected: false` 와 `exitCause` 로만 드러난다. 프로세스 없이
 * 자리만 남은 탭은 `exitCause` 없이 `ptyId: null` 이다(둘 다 실측).
 *
 * @returns {'alive' | 'closed' | 'detached' | 'stale' | 'unknown'}
 */
function terminalStateOf(reply) {
  if (reply?.ok === false) return reply.error?.code === 'terminal_handle_stale' ? 'stale' : 'unknown';
  const terminal = reply?.result?.terminal;
  if (!terminal) return 'unknown';
  if (terminal.connected !== false) return 'alive';
  if (terminal.exitCause) return 'closed';
  return terminal.ptyId === null ? 'detached' : 'unknown';
}

/** 까닭 없이 프로세스만 없는 탭을 사라졌다고 보기까지 이어서 확인하는 횟수. orca 가 켜지며 다시 붙는 중일 수 있다. */
const DETACHED_CHECKS = 2;

/**
 * 작업이 도는 탭이 살아 있는지 지켜본다. orca 를 다시 시작하면 핸들이 바뀔 수 있어(orca 안내) 탭의 자리(`leafId`)를 기억해 새 핸들을 찾는다.
 *
 * @param {string} terminal 탭의 핸들
 * @param {(args: string[]) => string | undefined} orca `orca terminal <args> --json` 의 출력. 실패해도 던지지 않는다
 * @returns {{readonly handle: string, gone: () => boolean}} `handle` 은 지금 유효한 핸들
 */
export function terminalWatch(terminal, orca) {
  let handle = terminal;
  let detached = 0;
  const show = () => replyOf(orca(['show', '--terminal', handle]));
  const leafId = show()?.result?.terminal?.leafId;

  /** 같은 자리의 새 핸들. 없으면 `null`, 목록을 못 읽었으면 `undefined`. */
  const renamed = () => {
    const list = replyOf(orca(['list']))?.result;
    const found = leafId && list?.terminals?.find((t) => t.leafId === leafId);
    if (found) return found.handle;
    return Array.isArray(list?.terminals) && !list.truncated ? null : undefined;
  };

  return {
    get handle() {
      return handle;
    },
    gone() {
      let state = terminalStateOf(show());
      if (state === 'stale') {
        const next = renamed();
        if (next === null) return true;
        if (next === undefined) return false;
        handle = next;
        state = terminalStateOf(show());
      }
      detached = state === 'detached' ? detached + 1 : 0;
      return state === 'closed' || detached >= DETACHED_CHECKS;
    },
  };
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
