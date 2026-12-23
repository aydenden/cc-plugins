/**
 * 병합·정리 실패를 `{cause, files, git, next}` 한 꼴로 바꾼다. git 원문은 `git` 칸에 그대로 싣고, 무엇이
 * 문제인지(`cause`)와 다음 행동(`next`)만 덧붙인다. 파일·프로세스를 만지지 않는다.
 */

/** 원문이 이보다 길면 앞뒤만 남긴다 — 훅이 테스트 로그를 통째로 뱉을 수 있다. */
const GIT_TEXT_MAX = 6000;

function clip(text) {
  if (text.length <= GIT_TEXT_MAX) return text;
  const half = GIT_TEXT_MAX / 2;
  return `${text.slice(0, half)}\n… (${text.length - GIT_TEXT_MAX}자 생략) …\n${text.slice(-half)}`;
}

/** git 이 탭으로 들여 나열한 파일 이름. */
const listedFiles = (text) => [...text.matchAll(/^\t(.+)$/gm)].map((m) => m[1].trim());

/**
 * 실패한 병합의 진단.
 *
 * @param {{stdout?: string, stderr?: string, unmerged?: string[], inProgress?: boolean, stopped?: boolean}} raw
 *   `unmerged` 는 충돌로 남은 파일, `inProgress` 는 병합을 부르기 전부터 다른 병합이 열려 있었는지,
 *   `stopped` 는 내용은 합쳐졌지만 커밋이 서지 않았는지다
 * @param {{ticketId: string, worktreePath: string, baseRef: string}} where
 * @returns {{cause: 'conflict'|'merge-in-progress'|'untracked-files'|'local-changes'|'commit-rejected'|'unknown', files: string[], git: string, next: string}}
 */
export function mergeFailureOf({ stdout = '', stderr = '', unmerged = [], inProgress = false, stopped = false }, { ticketId, worktreePath, baseRef }) {
  const text = [stdout, stderr].map((s) => s.trim()).filter(Boolean).join('\n');
  const git = clip(text);
  const again = `\`wave.mjs settle ${ticketId}\` 을 다시 부른다`;
  if (inProgress) {
    return { cause: 'merge-in-progress', files: unmerged, git, next: `base 에 끝나지 않은 병합이 있다 — 누가 연 것인지 확인해 끝내거나 되돌린 뒤 ${again}. 이 스크립트는 그 병합을 건드리지 않았다.` };
  }
  if (unmerged.length) {
    // `--no-ff` 가 없으면 사용자 git 설정이 `merge.ff=only` 일 때 충돌을 풀 병합이 시작되지 않는다.
    return {
      cause: 'conflict',
      files: unmerged,
      git,
      next:
        `base 는 되돌려 두었다. 워커 worktree 에서 푼다: \`git -C "${worktreePath}" merge --no-ff ${baseRef}\` → 양쪽 의도를 살려 충돌을 풀고 커밋 → 그곳에서 검증 → ${again}. ` +
        `어느 쪽을 살릴지가 완료 조건을 바꾸면 풀지 말고 \`wave.mjs settle ${ticketId} --apply --park\` 로 주차하고 질문 티켓을 만든다.`,
    };
  }
  if (/untracked working tree files would be/i.test(text)) {
    return { cause: 'untracked-files', files: listedFiles(text), git, next: `base 에 있는 추적 안 된 파일을 병합이 덮어쓰게 된다. 내용을 보고 누구 것인지 확인해 옮기거나 커밋한 뒤 ${again}. 확인 없이 지우지 않는다.` };
  }
  if (/local changes to the following files would be overwritten/i.test(text)) {
    return { cause: 'local-changes', files: listedFiles(text), git, next: `base 의 커밋 안 된 변경을 커밋하거나 치운 뒤 ${again}.` };
  }
  if (stopped) {
    return { cause: 'commit-rejected', files: [], git, next: `내용은 충돌 없이 합쳐지지만 병합 커밋이 거부됐다(훅·서명·작성자 설정). base 는 되돌려 두었다. 원문의 사유를 고친 뒤 \`--apply\` 로 다시 부른다. 훅을 건너뛰지 않는다.` };
  }
  return { cause: 'unknown', files: [], git, next: `원문을 읽고 원인을 고친 뒤 ${again}.` };
}

const CLEANUP_CAUSES = [
  [/uncommitted|modified or untracked files/i, 'worktree-dirty', '워커 worktree 에 커밋 안 된 변경이나 추적 안 된 파일이 남았다. `git -C "<worktree>" status` 로 무엇인지 보고, 필요한 것이면 살린 뒤 worktree 를 지운다. 내용을 안 보고 강제로 지우지 않는다.'],
  [/checked out at|used by worktree/i, 'branch-in-use', '브랜치가 남은 worktree 에 체크아웃돼 있다. worktree 를 먼저 지운 뒤 `git branch -d` 를 부른다.'],
  [/open in another pro|failed to delete|permission denied|EBUSY|EPERM/i, 'worktree-locked', '다른 프로세스가 worktree 의 파일을 잡고 있을 수 있다. 이 웨이브가 띄운 서버·터미널이면 끝낸 뒤 worktree 를 지운다. 남의 프로세스는 끄지 않는다.'],
];

/**
 * 병합 뒤 정리 단계 하나의 실패. 병합은 이미 섰으므로 `settle` 을 다시 부르지 않고 그 단계만 마무리한다.
 *
 * @param {string} step
 * @param {string} message
 * @param {string | null} worktreePath
 * @returns {{step: string, cause: string, message: string, next: string}}
 */
export function cleanupFailureOf(step, message, worktreePath) {
  const [, cause, next] = CLEANUP_CAUSES.find(([re]) => re.test(message)) ?? [null, 'unknown', '원문을 읽고 이 단계만 손으로 마무리한다.'];
  return { step, cause, message: clip(message), next: next.replace('<worktree>', worktreePath ?? '<worktree>') };
}
