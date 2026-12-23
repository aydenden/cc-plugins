import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { gitMerger } from '../lib/git-merge.mjs';
import { cleanupFailureOf, mergeFailureOf } from '../lib/merge-failure.mjs';

const where = { ticketId: 't.1', worktreePath: 'C:/w/wave-t-1', baseRef: 'main' };

/** base(main)와 워커 브랜치(w)가 있는 저장소. 워커는 a.txt 를 고치고 new.txt 를 더했다. */
function repo(t) {
  const dir = mkdtempSync(join(tmpdir(), 'long-run-merge-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' }).trim();
  const put = (file, text) => writeFileSync(join(dir, file), text);
  git('init', '-b', 'main');
  git('config', 'user.name', 'wumpus');
  git('config', 'user.email', 'wumpus@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'core.autocrlf', 'false');
  git('config', 'core.hooksPath', join(dir, '.git', 'hooks'));
  put('a.txt', 'one\n');
  git('add', '.');
  git('commit', '-m', 'base');
  git('checkout', '-b', 'w');
  put('a.txt', 'worker\n');
  put('new.txt', 'worker\n');
  git('add', '.');
  git('commit', '-m', 'work');
  git('checkout', 'main');
  return { dir, git, put, merger: gitMerger(dir) };
}

const isClean = ({ dir, git }) => git('status', '--porcelain', '--untracked-files=no') === '' && !existsSync(join(dir, '.git', 'MERGE_HEAD'));

test('깨끗한 시험 병합은 base 를 그대로 둔다', (t) => {
  const r = repo(t);
  const head = r.git('rev-parse', 'HEAD');
  assert.deepEqual(r.merger.trial('w'), { ok: true });
  assert.equal(r.git('rev-parse', 'HEAD'), head);
  assert.ok(isClean(r));
});

test('🚨 충돌은 파일 이름과 git 원문을 내고 base 를 되돌린다', (t) => {
  const r = repo(t);
  r.put('a.txt', 'base\n');
  r.git('commit', '-am', 'base2');
  const failure = mergeFailureOf(r.merger.trial('w'), where);
  assert.equal(failure.cause, 'conflict');
  assert.deepEqual(failure.files, ['a.txt']);
  assert.match(failure.git, /CONFLICT \(content\): Merge conflict in a\.txt/);
  assert.match(failure.next, /git -C "C:\/w\/wave-t-1" merge --no-ff main/);
  assert.ok(isClean(r));
});

test('🚨 안내한 명령으로 충돌을 풀면 다음 시험 병합은 깨끗하다 — merge.ff=only 인 설정에서도', (t) => {
  const r = repo(t);
  r.git('config', 'merge.ff', 'only');
  r.put('a.txt', 'base\n');
  r.git('commit', '-am', 'base2');
  const { next } = mergeFailureOf(r.merger.trial('w'), where);
  const args = next.match(/`git -C "[^"]+" (merge [^`]+)`/)[1].split(' ');
  r.git('checkout', 'w');
  assert.throws(() => r.git(...args), /git merge/);
  r.put('a.txt', 'base\nworker\n');
  r.git('commit', '-am', 'resolve');
  r.git('checkout', 'main');
  assert.deepEqual(r.merger.trial('w'), { ok: true });
});

test('🚨 추적 안 된 파일을 덮어쓰게 되는 실패를 충돌로 부르지 않고, 그 파일을 지우지 않는다', (t) => {
  const r = repo(t);
  r.put('new.txt', 'mine\n');
  const failure = mergeFailureOf(r.merger.trial('w'), where);
  assert.equal(failure.cause, 'untracked-files');
  assert.deepEqual(failure.files, ['new.txt']);
  assert.equal(readFileSync(join(r.dir, 'new.txt'), 'utf8'), 'mine\n');
});

test('훅이 병합 커밋을 거부하면 훅의 말을 싣고 base 를 되돌린다', (t) => {
  const r = repo(t);
  const hook = join(r.dir, '.git', 'hooks', 'commit-msg');
  writeFileSync(hook, '#!/bin/sh\necho "glorp says no" >&2\nexit 1\n');
  chmodSync(hook, 0o755);
  const failure = mergeFailureOf(r.merger.commit('w', { text: 'm' }), where);
  assert.equal(failure.cause, 'commit-rejected');
  assert.match(failure.git, /glorp says no/);
  assert.ok(isClean(r));
});

test('🚨 이미 열려 있던 병합은 건드리지 않는다', (t) => {
  const r = repo(t);
  r.git('merge', '--no-ff', '--no-commit', 'w');
  assert.equal(mergeFailureOf(r.merger.trial('w'), where).cause, 'merge-in-progress');
  assert.ok(existsSync(join(r.dir, '.git', 'MERGE_HEAD')));
});

test('병합 메시지는 글로도 파일로도 준다', (t) => {
  const r = repo(t);
  const file = join(r.dir, '.git', 'msg.txt');
  writeFileSync(file, 'merge: 파일 메시지\n\n본문 "따옴표"\n');
  assert.deepEqual(r.merger.commit('w', { file }), { ok: true });
  assert.equal(r.git('log', '-1', '--pretty=%B'), 'merge: 파일 메시지\n\n본문 "따옴표"');
});

test('모르는 실패도 원문을 싣는다', () => {
  const failure = mergeFailureOf({ stderr: 'fatal: glorp' }, where);
  assert.equal(failure.cause, 'unknown');
  assert.equal(failure.git, 'fatal: glorp');
});

test('정리 실패는 단계·원인·다음 행동으로 낸다', () => {
  const cause = (message) => cleanupFailureOf('worktree rm', message, 'C:/w/x').cause;
  assert.equal(cause('Worktree has uncommitted changes'), 'worktree-dirty');
  assert.equal(cause("fatal: 'x' contains modified or untracked files, use --force to delete it"), 'worktree-dirty');
  assert.equal(cause('x is open in another process'), 'worktree-locked');
  assert.equal(cause("error: cannot delete branch 'w' used by worktree at 'C:/w/x'"), 'branch-in-use');
  assert.equal(cause('glorp'), 'unknown');
  assert.match(cleanupFailureOf('worktree rm', 'uncommitted', 'C:/w/x').next, /git -C "C:\/w\/x" status/);
});
