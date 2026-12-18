import assert from 'node:assert/strict';
import test from 'node:test';

import { addedText, checkIdentity, deriveTerms, parseGitCommand, scanText } from '../leak-guard/lib/leak-rules.mjs';

// 실제 회사 이름은 테스트에도 적지 않는다 — 전부 가상의 이름이다.
const policy = {
  allowedIdentities: ['me@personal.example'],
  allowedCommitters: ['noreply@github.com'],
  genericSegments: ['plugin', 'local', 'com', 'tools'],
  ignoredTicketPrefixes: ['UTF', 'SHA'],
};

const env = {
  siblings: [
    { name: 'wumpus-local', email: 'pat@wumpusworks.example', bdPrefix: 'wumpus' },
    { name: 'glorp_plugin', email: 'pat@wumpusworks.example', bdPrefix: '' },
    { name: 'my-notes', email: 'me@personal.example', bdPrefix: 'notes' },
    { name: 'tools', email: '', bdPrefix: '' },
  ],
  globalEmails: ['pat@wumpusworks.example'],
  localWords: ['뽀로롱'],
};

const termsOf = (e = env) => deriveTerms(e, policy).map((t) => t.term);

// --- deriveTerms ---

test('회사 신원으로 커밋하는 형제 저장소의 이름과 조각이 금지어가 된다', () => {
  const terms = termsOf();
  for (const t of ['wumpus-local', 'wumpus', 'glorp_plugin', 'glorp']) assert.ok(terms.includes(t), t);
});

test('일반 단어 조각, 개인 저장소, git 이 아닌 폴더는 금지어가 아니다', () => {
  const terms = termsOf();
  for (const t of ['local', 'plugin', 'my-notes', 'notes', 'tools']) assert.ok(!terms.includes(t), t);
});

test('전역 git 이메일이 개인 신원이 아니면 그 도메인과 이름 부분이 금지어가 된다', () => {
  const terms = termsOf({ siblings: [], globalEmails: ['pat@wumpusworks.example'], localWords: [] });
  assert.ok(terms.includes('wumpusworks.example'));
  assert.ok(terms.includes('wumpusworks'));
  assert.ok(!terms.includes('com'));
});

test('개인 신원의 전역 이메일은 아무것도 만들지 않는다', () => {
  assert.deepEqual(termsOf({ siblings: [], globalEmails: ['me@personal.example'], localWords: [] }), []);
});

test('로컬 목록의 단어는 그대로 들어가고, 3글자 미만·숫자 조각은 버린다', () => {
  const terms = termsOf({ siblings: [{ name: 'ab-12-cdef', email: 'x@wumpusworks.example', bdPrefix: '' }], globalEmails: [], localWords: ['뽀로롱', ''] });
  assert.ok(terms.includes('뽀로롱'));
  assert.ok(terms.includes('cdef'));
  assert.ok(!terms.includes('ab'));
  assert.ok(!terms.includes('12'));
});

test('같은 금지어는 한 번만 나오고 어디서 왔는지 남는다', () => {
  const derived = deriveTerms(env, policy).filter((t) => t.term === 'wumpus');
  assert.equal(derived.length, 1);
  assert.match(derived[0].source, /wumpus-local/);
});

// --- scanText ---

const scan = (text) => scanText(text, { terms: termsOf(), policy });
const rules = (findings, severity) => findings.filter((f) => f.severity === severity).map((f) => f.rule);

test('금지어는 단어 경계에서만 잡고 대소문자를 가리지 않는다', () => {
  assert.deepEqual(rules(scan('see WUMPUS-x1y2.16 for details'), 'block'), ['term']);
  assert.deepEqual(scan('wumpusish and mwumpus are fine'), []);
});

test('🚨 티켓 ID 처럼 붙은 금지어 prefix 도 잡는다 — 이번에 새어 나간 모양이다', () => {
  assert.ok(rules(scan("worktreeNameOf('wumpus-q7r3.14')"), 'block').includes('term'));
});

test('비ASCII 금지어는 조사가 붙어도 잡는다', () => {
  assert.deepEqual(rules(scan('뽀로롱의 화면'), 'block'), ['term']);
});

// 입력은 실행 중에 조립한다 — 소스에 그 모양을 그대로 적으면 이 파일의 커밋을 leak-guard 가 막는다.
const dotted = (...parts) => parts.join('.');

test('사내 호스트 URL 과 사설 IP 는 막는다', () => {
  assert.deepEqual(rules(scan(`https://${dotted('team', 'atlassian', 'net')}/browse/X`), 'block'), ['internal-host']);
  assert.deepEqual(rules(scan(`http://${dotted(10, 2, 3, 4)}:8080/api`), 'block'), ['internal-host']);
  assert.deepEqual(rules(scan(`http://${dotted(192, 168, 0, 7)}/`), 'block'), ['internal-host']);
  assert.deepEqual(rules(scan(`http://${dotted('build', 'corp')}/`), 'block'), ['internal-host']);
  assert.deepEqual(scan('http://127.0.0.1:3000 and https://github.com/x'), []);
});

test('모양만 티켓인 ID 는 막지 않고 경고한다', () => {
  assert.deepEqual(rules(scan('closes foo-a1b2'), 'warn'), ['ticket']);
  assert.deepEqual(rules(scan('fixes PROJ-1234'), 'warn'), ['ticket']);
  assert.deepEqual(rules(scan('fixes PROJ-1234'), 'block'), []);
});

test('흔한 표기와 테스트용 짧은 ID 는 티켓으로 보지 않는다', () => {
  assert.deepEqual(scan('UTF-8 and SHA-256, map-x.14, wave-map-x-14, es-2022, sha-256'), []);
});

test('지적은 몇 번째 줄인지와 잡힌 문자열을 남긴다', () => {
  const [f] = scan('ok\nthen wumpus here');
  assert.equal(f.line, 2);
  assert.equal(f.match.toLowerCase(), 'wumpus');
});

// --- addedText ---

test('diff 에서는 추가된 줄과 새 파일 경로만 검사 대상이다', () => {
  const diff = [
    'diff --git a/x/wumpus-a.txt b/x/wumpus-b.txt',
    '--- a/x/wumpus-a.txt',
    '+++ b/x/wumpus-b.txt',
    '@@ -1 +1 @@',
    '-removed wumpus',
    '+added line',
    ' context wumpus',
  ].join('\n');
  assert.equal(addedText(diff), 'x/wumpus-b.txt\nadded line');
});

test('삭제된 파일의 /dev/null 은 경로가 아니다', () => {
  assert.equal(addedText('--- a/x\n+++ /dev/null\n-gone'), '');
});

// --- checkIdentity ---

test('작성자·커미터는 개인 신원이어야 한다', () => {
  assert.deepEqual(checkIdentity({ author: 'me@personal.example', committer: 'me@personal.example' }, policy), []);
  assert.deepEqual(checkIdentity({ author: 'Me@Personal.example', committer: 'noreply@github.com' }, policy), []);
  const found = checkIdentity({ author: 'pat@wumpusworks.example', committer: 'pat@wumpusworks.example' }, policy);
  assert.deepEqual(found.map((f) => [f.severity, f.rule]), [['block', 'author'], ['block', 'committer']]);
});

test('github noreply 는 커미터로만 허용된다', () => {
  assert.deepEqual(checkIdentity({ author: 'noreply@github.com', committer: 'noreply@github.com' }, policy).map((f) => f.rule), ['author']);
});

// --- parseGitCommand ---

test('commit 명령에서 메시지 파일과 -a 를 읽는다', () => {
  assert.deepEqual(parseGitCommand('git commit -F /tmp/msg.txt'), { action: 'commit', messageFile: '/tmp/msg.txt', all: false, dir: null });
  assert.deepEqual(parseGitCommand('git commit --file=m.txt -a'), { action: 'commit', messageFile: 'm.txt', all: true, dir: null });
  assert.equal(parseGitCommand('git commit -am "x"').all, true);
});

test('-C 로 다른 저장소를 가리키면 그 경로를 낸다', () => {
  assert.deepEqual(parseGitCommand('git -C "C:/a b/repo" push origin main'), { action: 'push', messageFile: null, all: false, dir: 'C:/a b/repo' });
});

test('commit·push 가 아닌 git 명령과 다른 명령은 무시한다', () => {
  assert.equal(parseGitCommand('git status'), null);
  assert.equal(parseGitCommand('git log --grep commit'), null);
  assert.equal(parseGitCommand('echo git commit'), null);
  assert.equal(parseGitCommand('npm test'), null);
});
