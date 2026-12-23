/**
 * base 에서 도는 git 병합 어댑터. 실패하면 원문과 충돌 파일을 거둔 뒤 base 를 병합 전으로 되돌린다.
 */
import { spawnSync } from 'node:child_process';

/** 원문을 `merge-failure.mjs` 가 낱말로 가르므로 git 의 언어를 고정한다. */
const gitEnv = () => ({ ...process.env, LC_ALL: 'C', LANGUAGE: 'C' });

/**
 * @param {string} cwd base worktree
 * @returns {{trial: (branch: string) => object, commit: (branch: string, message: {text?: string, file?: string}) => object}}
 *   둘 다 `{ok: true}` 또는 `{ok: false, stdout, stderr, unmerged, inProgress, stopped}` 를 낸다
 */
export function gitMerger(cwd) {
  const git = (...args) => {
    const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: gitEnv(), maxBuffer: 64 * 1024 * 1024 });
    if (r.error) throw r.error;
    return { ok: r.status === 0, stdout: r.stdout, stderr: r.stderr };
  };
  const merging = () => git('rev-parse', '--quiet', '--verify', 'MERGE_HEAD').ok;
  const unmerged = () => git('diff', '--name-only', '-z', '--diff-filter=U').stdout.split('\0').filter(Boolean);
  const attempt = (args, keep) => {
    // 🚨 먼저 열려 있던 병합은 남의 것이다 — 아래의 abort 가 그 작업을 지우지 않게 부르기 전에 가른다.
    if (merging()) return { ok: false, stdout: '', stderr: '', unmerged: unmerged(), inProgress: true, stopped: false };
    const result = git('merge', '--no-ff', ...args);
    if (result.ok && keep) return { ok: true };
    const left = unmerged();
    const open = merging();
    if (open) {
      const undone = git('merge', '--abort');
      if (!undone.ok) throw new Error(`병합을 되돌리지 못했다 — base 가 병합 중인 채로 남았다.\n${undone.stderr}`);
    }
    if (result.ok) return { ok: true };
    return { ...result, unmerged: left, inProgress: false, stopped: open && !left.length };
  };
  return {
    trial: (branch) => attempt(['--no-commit', branch], false),
    commit: (branch, { text, file }) => attempt([...(file ? ['-F', file] : ['-m', text]), branch], true),
  };
}
