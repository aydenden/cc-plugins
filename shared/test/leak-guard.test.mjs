import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// 실제 git 저장소를 임시 폴더에 세워 CLI 를 끝에서 끝까지 돌린다. 이름은 전부 가상이다.
const CLI = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'leak-guard', 'leak-guard.mjs');
const PERSONAL = 'me@personal.example';
const WORK = 'pat@wumpusworks.example';

function sandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'leak-guard-'));
  const globalConfig = path.join(root, 'gitconfig');
  fs.writeFileSync(globalConfig, `[user]\n\tname = someone\n\temail = ${WORK}\n[init]\n\tdefaultBranch = main\n`);
  const policy = path.join(root, 'policy.json');
  fs.writeFileSync(policy, JSON.stringify({
    allowedIdentities: [PERSONAL],
    allowedCommitters: ['noreply@github.com'],
    genericSegments: ['app', 'com', 'example'],
    ignoredTicketPrefixes: [],
  }));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: globalConfig, GIT_CONFIG_NOSYSTEM: '1', LEAK_GUARD_POLICY: policy };
  for (const key of ['GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_EMAIL', 'GIT_DIR', 'GIT_INDEX_FILE']) delete env[key];
  const git = (cwd, ...args) => {
    const r = spawnSync('git', args, { cwd, env, encoding: 'utf8' });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };

  const work = path.join(root, 'wumpus-app');
  fs.mkdirSync(work);
  git(work, 'init', '-q');

  const repo = path.join(root, 'mine');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q');
  git(repo, 'config', 'user.email', PERSONAL);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'hello\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');

  const run = (args, { input = '', cwd = repo, extraEnv = {} } = {}) =>
    spawnSync(process.execPath, [CLI, ...args], { cwd, env: { ...env, ...extraEnv }, input, encoding: 'utf8' });
  return { root, repo, git, run };
}

test('pre-commit 은 형제 회사 저장소에서 도출한 이름이 staged 되면 막는다', () => {
  const s = sandbox();
  fs.writeFileSync(path.join(s.repo, 'b.txt'), 'measured on wumpus repo\n');
  s.git(s.repo, 'add', 'b.txt');
  const r = s.run(['pre-commit']);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /wumpus/);
  assert.match(r.stderr, /형제 저장소 wumpus-app/);
});

test('pre-commit 은 깨끗한 변경을 통과시킨다', () => {
  const s = sandbox();
  fs.writeFileSync(path.join(s.repo, 'b.txt'), 'nothing to see\n');
  s.git(s.repo, 'add', 'b.txt');
  const r = s.run(['pre-commit']);
  assert.equal(r.status, 0, r.stderr);
});

test('경고만 있으면 커밋을 통과시키고 막았다고 말하지 않는다', () => {
  const s = sandbox();
  fs.writeFileSync(path.join(s.repo, 'b.txt'), 'see PROJ-1234\n');
  s.git(s.repo, 'add', 'b.txt');
  const r = s.run(['pre-commit']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /PROJ-1234/);
  assert.doesNotMatch(r.stderr, /막았다/);
});

test('🚨 pre-commit 은 회사 신원으로 하는 커밋을 막는다', () => {
  const s = sandbox();
  s.git(s.repo, 'config', 'user.email', WORK);
  fs.writeFileSync(path.join(s.repo, 'b.txt'), 'fine\n');
  s.git(s.repo, 'add', 'b.txt');
  const r = s.run(['pre-commit']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /author/);
});

test('commit-msg 는 메시지의 금지어를 막고 주석 줄은 보지 않는다', () => {
  const s = sandbox();
  const msg = path.join(s.root, 'MSG');
  fs.writeFileSync(msg, 'fix: thing\n# wumpus in a comment is ignored\n');
  assert.equal(s.run(['commit-msg', msg]).status, 0);
  fs.writeFileSync(msg, 'fix: reproduced on wumpusworks data\n');
  const r = s.run(['commit-msg', msg]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /wumpusworks/);
});

test('pre-push 는 올릴 범위의 작성자·메시지·diff 를 본다', () => {
  const s = sandbox();
  s.git(s.repo, 'config', 'user.email', WORK);
  fs.writeFileSync(path.join(s.repo, 'c.txt'), 'plain\n');
  s.git(s.repo, 'add', 'c.txt');
  s.git(s.repo, 'commit', '-q', '--no-verify', '-m', 'add c');
  const sha = s.git(s.repo, 'rev-parse', 'HEAD');
  const base = s.git(s.repo, 'rev-parse', 'HEAD~1');
  const r = s.run(['pre-push', 'origin', 'url'], { input: `refs/heads/main ${sha} refs/heads/main ${base}\n` });
  assert.equal(r.status, 1);
  assert.match(r.stderr, new RegExp(sha.slice(0, 7)));
  assert.match(r.stderr, /author/);
});

test('pre-push 는 지우는 push 를 검사하지 않는다', () => {
  const s = sandbox();
  const zero = '0'.repeat(40);
  const r = s.run(['pre-push', 'origin', 'url'], { input: `(delete) ${zero} refs/heads/x ${'1'.repeat(40)}\n` });
  assert.equal(r.status, 0, r.stderr);
});

const hookInput = (command, cwd) => JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd });
const decision = (r) => (r.stdout.trim() ? JSON.parse(r.stdout) : null);

test('claude 모드는 금지어가 staged 된 git commit 을 거부한다', () => {
  const s = sandbox();
  fs.writeFileSync(path.join(s.repo, 'b.txt'), 'wumpus-app fixture\n');
  s.git(s.repo, 'add', 'b.txt');
  const r = s.run(['claude'], { input: hookInput('git commit -m "add fixture"', s.repo) });
  assert.equal(r.status, 0, r.stderr);
  const out = decision(r);
  assert.equal(out?.hookSpecificOutput?.permissionDecision, 'deny');
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /wumpus-app/);
});

test('claude 모드는 -F 메시지 파일과 명령 문자열도 본다', () => {
  const s = sandbox();
  const msg = path.join(s.root, 'msg.txt');
  fs.writeFileSync(msg, 'chore: tidy\n\nmeasured on wumpus\n');
  const r = s.run(['claude'], { input: hookInput(`git commit -F ${msg}`, s.repo) });
  assert.equal(decision(r)?.hookSpecificOutput?.permissionDecision, 'deny');
});

test('claude 모드는 원격에 없는 커밋을 push 전에 본다', () => {
  const s = sandbox();
  s.git(s.repo, 'config', 'user.email', WORK);
  fs.writeFileSync(path.join(s.repo, 'c.txt'), 'plain\n');
  s.git(s.repo, 'add', 'c.txt');
  s.git(s.repo, 'commit', '-q', '--no-verify', '-m', 'add c');
  const r = s.run(['claude'], { input: hookInput('git push origin main', s.repo) });
  assert.equal(decision(r)?.hookSpecificOutput?.permissionDecision, 'deny');
});

/** main 은 깨끗하고, 원격에 없는 회사 신원 커밋이 other 브랜치에만 있는 저장소. */
function sandboxWithOtherBranch() {
  const s = sandbox();
  const bare = path.join(s.root, 'remote.git');
  s.git(s.root, 'init', '-q', '--bare', bare);
  s.git(s.repo, 'remote', 'add', 'github', bare);
  s.git(s.repo, 'push', '-q', 'github', 'main');
  s.git(s.repo, 'switch', '-q', '-c', 'other');
  s.git(s.repo, '-c', `user.email=${WORK}`, 'commit', '-q', '--allow-empty', '-m', 'work');
  s.git(s.repo, 'switch', '-q', 'main');
  s.git(s.repo, 'commit', '-q', '--allow-empty', '-m', 'mine');
  const verdict = (command) => decision(s.run(['claude'], { input: hookInput(command, s.repo) }))?.hookSpecificOutput?.permissionDecision ?? 'pass';
  return { ...s, verdict };
}

test('🚨 claude 모드는 올리지 않는 브랜치의 커밋 때문에 push 를 막지 않는다', () => {
  const { verdict } = sandboxWithOtherBranch();
  for (const c of ['git push github main', 'git push', 'git push -u github HEAD', 'git push github main:refs/heads/x 2>&1 | tail -3', 'git push github --delete other', 'git push github :other']) {
    assert.equal(verdict(c), 'pass', c);
  }
});

test('🚨 claude 모드는 회사 신원 커밋이 있는 브랜치의 push 를 막는다', () => {
  const { verdict } = sandboxWithOtherBranch();
  for (const c of ['git push github other', 'git push github main other', 'git push github +other:main', 'git push --all github']) {
    assert.equal(verdict(c), 'deny', c);
  }
});

test('claude 모드는 무엇을 올리는지 알 수 없으면 모든 브랜치를 본다', () => {
  const s = sandboxWithOtherBranch();
  for (const c of ['git push github "$BRANCH"', 'git push github $(git branch --show-current)', 'git push github no-such-branch', 'git switch other && git push github HEAD']) {
    assert.equal(s.verdict(c), 'deny', c);
  }
  s.git(s.repo, 'config', 'push.default', 'matching');
  assert.equal(s.verdict('git push github'), 'deny');
});

test('🚨 claude 모드는 다른 명령에 이어 붙인 push 도 본다', () => {
  const { verdict, repo } = sandboxWithOtherBranch();
  for (const c of ['cd . && git push github other', 'echo hi; git push github other', 'FOO=1 git push github other', 'echo hi\ngit push github other', `cd / && cd "${repo}" && git push github other`]) {
    assert.equal(verdict(c), 'deny', c);
  }
});

test('🚨 claude 모드는 같은 명령에서 add 할 내용까지 commit 전에 본다', () => {
  const s = sandbox();
  fs.writeFileSync(path.join(s.repo, 'bad.txt'), 'measured on wumpus\n');
  fs.writeFileSync(path.join(s.repo, 'good.txt'), 'plain\n');
  const verdict = (c) => decision(s.run(['claude'], { input: hookInput(c, s.repo) }))?.hookSpecificOutput?.permissionDecision ?? 'pass';
  assert.equal(verdict('git add bad.txt && git commit -m "x"'), 'deny');
  assert.equal(verdict('git add -A && git commit -m "x"'), 'deny');
  assert.equal(verdict('git add "$FILES" && git commit -m "x"'), 'deny');
  assert.equal(verdict('git add good.txt && git commit -m "x"'), 'pass');
  assert.equal(s.git(s.repo, 'diff', '--cached', '--name-only'), '', '검사가 실제 인덱스를 바꾸지 않는다');
});

test('claude 모드는 commit·push 가 아닌 명령과 다른 도구에 아무것도 내지 않는다', () => {
  const s = sandbox();
  assert.equal(s.run(['claude'], { input: hookInput('git status', s.repo) }).stdout, '');
  const other = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: 'x' }, cwd: s.repo });
  assert.equal(s.run(['claude'], { input: other }).stdout, '');
});

test('claude 모드는 경고만 있으면 막지 않고 사용자에게 알린다', () => {
  const s = sandbox();
  fs.writeFileSync(path.join(s.repo, 'b.txt'), 'see PROJ-1234\n');
  s.git(s.repo, 'add', 'b.txt');
  const out = decision(s.run(['claude'], { input: hookInput('git commit -m "x"', s.repo) }));
  assert.equal(out?.hookSpecificOutput, undefined);
  assert.match(out?.systemMessage ?? '', /PROJ-1234/);
});

test('explain 은 도출한 금지어와 출처를 보여 준다', () => {
  const s = sandbox();
  const r = s.run(['explain']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /wumpus-app\s+형제 저장소 wumpus-app/);
  assert.match(r.stdout, /wumpusworks\s+/);
});

test('저장소 밖 로컬 목록의 단어도 막는다', () => {
  const s = sandbox();
  const words = path.join(s.repo, '.git', 'info', 'leak-words');
  fs.mkdirSync(path.dirname(words), { recursive: true });
  fs.writeFileSync(words, '# 주석\n뽀로롱\n');
  fs.writeFileSync(path.join(s.repo, 'b.txt'), '뽀로롱의 화면\n');
  s.git(s.repo, 'add', 'b.txt');
  const r = s.run(['pre-commit']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /로컬 목록/);
});
