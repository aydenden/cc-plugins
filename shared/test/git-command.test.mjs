import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import { parseGitCommands } from '../leak-guard/lib/git-command.mjs';

const only = (command) => {
  const found = parseGitCommands(command);
  assert.equal(found.length, 1, command);
  return found[0];
};
const actions = (command) => parseGitCommands(command).map((c) => c.action);

test('commit 명령에서 메시지 파일과 -a 를 읽는다', () => {
  assert.deepEqual(only('git commit -F /tmp/msg.txt'), { action: 'commit', dir: null, messageFile: '/tmp/msg.txt', all: false, adds: [] });
  assert.deepEqual(only('git commit --file=m.txt -a'), { action: 'commit', dir: null, messageFile: 'm.txt', all: true, adds: [] });
  assert.equal(only('git commit -am "x"').all, true);
});

test('push 명령에서 원격과 올릴 ref 를 읽는다', () => {
  assert.deepEqual(only('git push'), { action: 'push', dir: null, remote: null, refs: null, wide: false });
  assert.deepEqual(only('git push -u -o ci.skip github +a:b HEAD'), { action: 'push', dir: null, remote: 'github', refs: ['a', 'HEAD'], wide: false });
  assert.deepEqual(only('git push github :old').refs, []);
  assert.equal(only('git push github $B').wide, true);
});

test('-C 와 앞선 cd 로 저장소 폴더를 정한다', () => {
  assert.equal(only('git -C "C:/a b/repo" push origin main').dir, 'C:/a b/repo');
  assert.equal(only('cd /x && git -C y push').dir, path.join('/x', 'y'));
});

test('이어 붙인 명령마다 commit·push 를 찾는다', () => {
  assert.deepEqual(actions('git add -A && git commit -m "a; b" && git push'), ['commit', 'push']);
  assert.deepEqual(only('git add a.txt "b c" && git commit -m x').adds, [{ dir: null, args: ['a.txt', 'b c'] }]);
  assert.deepEqual(actions('if true; then git push; fi'), ['push']);
  assert.deepEqual(actions('git push \\\n  github main'), ['push']);
});

test('문자열·주석·heredoc 속의 글자는 명령이 아니다', () => {
  for (const c of ['git status', 'git log --grep commit', 'echo git commit', 'npm test', 'echo "x && git push"', "echo 'a\ngit push'", 'ls # ; git push', "cat > f <<'EOF'\ngit push\nEOF"]) {
    assert.deepEqual(parseGitCommands(c), [], c);
  }
  assert.deepEqual(actions('git commit -m "$(cat <<\'EOF\'\nfix: "quoted"\n\ngit push github main\nEOF\n)"'), ['commit']);
});
