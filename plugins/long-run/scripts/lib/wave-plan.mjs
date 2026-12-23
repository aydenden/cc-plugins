/**
 * 웨이브 계획 — 티켓 목록을 하위 worktree 워커들의 worker-start 인자로 바꾼다. 파일·프로세스를 만지지
 * 않는다(`wave-start.mjs` 가 주입받은 I/O 로 실행한다).
 */
import { claudeCommandOf } from './cli.mjs';
import { CODE_MODE_LABEL, QUESTION_LABEL } from './guard-core.mjs';

/** code mode 워커의 worker-start 인자에서 기동한 터미널 handle 이 들어갈 자리. 실행이 채운다. */
export const TERMINAL_SLOT = '<terminal>';

/** 예상 파일을 적는 bd `metadata` 의 키. 본문을 해석하지 않아도 되는 자리다. 값의 꼴은 `wave-queue.mjs` 가 읽는다. */
export const FILES_KEY = 'files';

/** 워커가 돌리지 않을 검사를 적는 맵(epic) `metadata` 의 키. 무엇이 무거운지는 저장소마다 다르다. */
export const HEAVY_CHECKS_KEY = 'heavy_checks';

const DEFAULT_HEAVY_CHECKS = '전체 테스트, 전체 빌드, e2e';

/** 맵이 적은 무거운 검사 목록. 안 적혔으면 `undefined` — 명세가 기본 목록을 쓴다. */
export const heavyChecksOf = (epic) => epic?.metadata?.[HEAVY_CHECKS_KEY]?.trim() || undefined;

/** 티켓의 하위 worktree 이름. git 브랜치·폴더 이름이 되므로 영숫자와 `-` 만 남긴다. */
export const worktreeNameOf = (ticketId) => `wave-${String(ticketId).replace(/[^A-Za-z0-9-]+/g, '-')}`;

/**
 * 워커 worktree 가 갈라질 base 브랜치. 🚨 지정이 없으면 orca 는 저장소 기본 base(origin 기본 브랜치)에서
 * 가른다 — 로컬 base 가 앞서 있으면 워커가 낡은 코드에서 일하므로 base 의 지금 브랜치를 명시한다.
 *
 * @param {{flag?: string, head?: string}} input `head` 는 `git rev-parse --abbrev-ref HEAD` 출력
 */
export function baseBranchOf({ flag, head }) {
  if (flag) return String(flag);
  const branch = String(head ?? '').trim();
  if (!branch || branch === 'HEAD') {
    throw new Error('base 가 브랜치에 있지 않다(detached) — 워커가 갈라질 지점을 --base-branch <ref> 로 지정한다.');
  }
  return branch;
}

/**
 * 워커에게 보내는 과업 명세. 워커는 bd 를 못 읽으므로(하위 worktree 엔 맵 DB 설정이 없다) 티켓 본문·완료
 * 조건·노트를 여기 다 싣는다. 합치는 것은 코디네이터라서 워커는 자기 브랜치에 커밋만 한다.
 */
export function specOf({ ticket, baseBranch, heavyChecks = DEFAULT_HEAVY_CHECKS }) {
  const acceptance = ticket.acceptance_criteria?.trim() || '위 본문에 적힌 완료 조건.';
  const notes = ticket.notes?.trim();
  const files = ticket.metadata?.[FILES_KEY];
  return [
    `[웨이브 워커] 티켓 ${ticket.id}: ${ticket.title ?? ''}`,
    '',
    '## 대상',
    `이 worktree 안의 파일(${baseBranch} 에서 갈라진 브랜치). 범위는 아래 본문이 정한다.`,
    '',
    '## 변경',
    ticket.description?.trim() || '(본문 없음)',
    '',
    '## 완료 조건',
    acceptance,
    ...(notes ? ['', '## 노트', notes] : []),
    ...(files ? ['', '## 예상 파일', String(files)] : []),
    '',
    '## 제약',
    '- bd 를 쓰지 않는다 — 이 worktree 에는 맵 DB 가 없다. 티켓은 이 명세가 전부다.',
    '- 이 worktree 밖의 파일과 다른 워커의 worktree 를 건드리지 않는다.',
    ...(files ? ['- 예상 파일 밖의 기존 파일은 다른 워커가 고치고 있을 수 있다. 고쳐야 하면 먼저 orchestration ask 로 묻는다. 새 파일은 그냥 만든다.'] : []),
    `- 무거운 검사(${heavyChecks})는 코디네이터가 돌린다 — 워커 여럿이 함께 돌리면 PC 가 느려진다. 워커는 바꾼 곳의 테스트만 돌린다. 완료 조건이 무거운 검사의 결과를 직접 요구하면 그것만 한 번 돌린다.`,
    '- 결과는 이 worktree 의 브랜치에 저장소의 커밋 규약대로 커밋한다. push·merge·rebase 하지 않는다 — base 에 합치는 것은 코디네이터다.',
    '- 완료 조건으로 판정이 서지 않는 선택을 만나면 추측하지 말고 orchestration ask 로 묻는다.',
    '',
    '## 보고',
    'worker_done 본문에 커밋 해시, 바뀐 파일, 돌린 검증 명령과 그 결과 요지를 적는다. 완료 조건을 못 채웠으면 --outcome failed 로 보낸다.',
  ].join('\n');
}

/**
 * 한 워커의 `orca orchestration worker-start` 인자(`--json` 은 어댑터가 붙인다).
 *
 * `terminal` 을 주면 이미 띄운 터미널을 워커로 넘긴다 — 그 터미널이 worktree·에이전트·모델을 정하므로
 * 나머지는 싣지 않는다(orca 가 `--model` 과 `--terminal` 을 함께 받지 않는다).
 */
export function workerStartArgs({ name, spec, title, baseBranch, runId, agent, model, terminal }) {
  const placement = terminal
    ? ['--terminal', terminal]
    : ['--worktree', 'new-child', '--name', name, '--base-branch', baseBranch, '--agent', agent, ...(model ? ['--model', String(model)] : [])];
  return ['orchestration', 'worker-start', '--spec', spec, '--task-title', title, ...placement, ...(runId ? ['--run', runId] : [])];
}

/**
 * code mode 워커의 기동 계획. orca 의 `--agent` 기동은 실행 명령·env 를 받지 않아, worktree 와 claude
 * 터미널을 직접 띄운다. worktree 는 new-child 와 같이 base 안에 생기고, 브랜치는 접두 없이 이름과 같다.
 */
function codeModeLaunchOf({ name, baseBranch, model }) {
  return {
    worktreeArgs: ['worktree', 'create', '--name', name, '--branch', name, '--base-branch', baseBranch],
    command: claudeCommandOf({ codeMode: true, model }),
  };
}

/**
 * base 의 `.git/info/exclude` 에 덧붙일 줄. orca 는 new-child worktree 를 base 디렉터리 안에 만들어,
 * 가리지 않으면 base 의 `git status` 에 `?? <이름>/` 로 잡히고 `git add -A` 가 워커 체크아웃을 쓸어 담는다.
 *
 * @returns {string} 덧붙일 텍스트. 이미 있으면 빈 문자열
 */
export function excludeAddition(existing, name) {
  const line = `/${name}/`;
  const text = String(existing ?? '');
  if (text.split(/\r?\n/).includes(line)) return '';
  return `${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`;
}

const isCodeMode = (ticket) => Array.isArray(ticket.labels) && ticket.labels.includes(CODE_MODE_LABEL);

/**
 * 웨이브 계획. Run id 는 아직 없을 수 있다 — 실행이 Run 을 정한 뒤 인자에 붙인다.
 *
 * @param {{epic: string, tickets: object[], baseBranch: string, agent: string, model?: string, runId?: string, heavyChecks?: string}} input
 */
export function planWave({ epic, tickets, baseBranch, agent, model, runId, heavyChecks }) {
  if (!tickets.length) throw new Error('웨이브에 넣을 티켓이 없다 — 승인받은 티켓 id 를 하나 이상 준다.');
  const ids = tickets.map((t) => t.id);
  const dup = ids.find((id, i) => ids.indexOf(id) !== i);
  if (dup) throw new Error(`${dup} 가 중복됐다 — 한 티켓에 워커 둘을 띄우지 않는다.`);
  const closed = tickets.filter((t) => t.status === 'closed').map((t) => t.id);
  if (closed.length) throw new Error(`닫힌 티켓이 섞였다(${closed.join(', ')}) — 끝난 일을 워커에게 다시 시키지 않는다.`);
  const asked = tickets.filter((t) => t.labels?.includes(QUESTION_LABEL)).map((t) => t.id);
  if (asked.length) throw new Error(`${asked.join(', ')} 는 사람에게 묻는 질문이다 — 워커에게 맡기지 않는다.`);
  const coded = tickets.filter(isCodeMode).map((t) => t.id);
  if (coded.length && agent !== 'claude') {
    throw new Error(`code mode 는 claude 에만 있다 — ${coded.join(', ')} 를 ${agent} 로 띄울 수 없다. --agent 를 빼거나 ${CODE_MODE_LABEL} 라벨을 뗀다.`);
  }
  return {
    objective: `${epic} 웨이브: ${ids.join(', ')}`,
    baseBranch,
    workers: tickets.map((ticket) => {
      const name = worktreeNameOf(ticket.id);
      const spec = specOf({ ticket, baseBranch, heavyChecks });
      const title = `${ticket.id}: ${ticket.title ?? ''}`.trim();
      const estimatedMinutes = ticket.estimated_minutes || null;
      if (!isCodeMode(ticket)) {
        return { ticket: ticket.id, name, title, estimatedMinutes, spec, codeMode: false, args: workerStartArgs({ name, spec, title, baseBranch, runId, agent, model }) };
      }
      return {
        ticket: ticket.id,
        name,
        title,
        estimatedMinutes,
        spec,
        codeMode: true,
        launch: codeModeLaunchOf({ name, baseBranch, model }),
        args: workerStartArgs({ name, spec, title, runId, terminal: TERMINAL_SLOT }),
      };
    }),
  };
}
