#!/usr/bin/env node
/**
 * leak-guard — 이 공개 저장소에 직장 쪽 식별자(회사 신원·저장소 이름·티켓 ID·사내 호스트)가
 * 커밋되거나 push 되기 전에 막는다. 규칙은 `lib/leak-rules.mjs`, Bash 명령의
 * 해석은 `lib/git-command.mjs`, 이 기기에서 읽는 재료는 `lib/leak-env.mjs` 가 맡는다.
 *
 * 사용법:
 *   node shared/leak-guard/leak-guard.mjs pre-commit            git pre-commit 훅
 *   node shared/leak-guard/leak-guard.mjs commit-msg <file>     git commit-msg 훅
 *   node shared/leak-guard/leak-guard.mjs pre-push <remote>     git pre-push 훅(stdin 으로 ref 줄)
 *   node shared/leak-guard/leak-guard.mjs claude                Claude Code PreToolUse(Bash) 훅
 *   node shared/leak-guard/leak-guard.mjs explain               이 기기에서 도출한 금지어와 출처
 *
 * 종료코드(git 훅 모드): 0 통과(경고만 있어도) / 1 차단. claude 모드는 언제나 0 이고 판정은 stdout JSON 이다.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { addedText, checkIdentity, deriveTerms, scanText } from './lib/leak-rules.mjs';
import { parseGitCommands } from './lib/git-command.mjs';
import {
  loadPolicy, readCommits, readGlobalEmails, readIdentity, readLocalWords, readPendingDiff, readPushRange,
  readSiblings, repoRoot,
} from './lib/leak-env.mjs';

const ZERO = /^0+$/;

function context(root) {
  const policy = loadPolicy();
  const derived = deriveTerms({
    siblings: readSiblings(root),
    globalEmails: readGlobalEmails(root),
    localWords: readLocalWords(root),
  }, policy);
  const sourceOf = new Map(derived.map((d) => [d.term, d.source]));
  return { policy, terms: derived.map((d) => d.term), derived, sourceOf };
}

/** 검사 결과를 어디서 나왔는지와 함께 묶는다. */
function inspect(ctx, where, text) {
  return scanText(text, ctx).map((f) => ({ ...f, where }));
}

function identityFindings(ctx, where, who) {
  return checkIdentity(who, ctx.policy).map((f) => ({ ...f, where }));
}

function render(ctx, findings) {
  return findings.map((f) => {
    const at = f.line ? `${f.where} ${f.line}행` : f.where;
    const from = f.rule === 'term' ? ` (${ctx.sourceOf.get(f.match.toLowerCase()) ?? '금지어'})` : '';
    return `  [${f.severity}] ${f.rule} "${f.match}"${from} — ${at}`;
  }).join('\n');
}

const HELP = {
  term: '이 기기의 회사 쪽 이름과 겹친다. 누가 봐도 지어낸 이름(wumpus·glorp 같은)으로 바꾼다',
  'internal-host': '사내 호스트·사설 IP 다',
  author: '작성자 이메일이 개인 신원이 아니다. `git config user.email` 을 확인한다',
  committer: '커미터 이메일이 개인 신원이 아니다',
};

function report(ctx, findings, title) {
  const blocks = findings.filter((f) => f.severity === 'block');
  const rules = [...new Set(blocks.map((f) => f.rule))];
  return [
    `leak-guard: ${title}`,
    render(ctx, findings),
    ...rules.map((r) => `  → ${r}: ${HELP[r] ?? ''}`),
  ].join('\n');
}

// --- 수집 ---

function pendingCommitFindings(ctx, root, { all = false, adds = [], messageText = '' } = {}) {
  return [
    ...identityFindings(ctx, '다음 커밋의 신원', readIdentity(root)),
    ...inspect(ctx, '추가되는 내용', addedText(readPendingDiff(root, { all, adds }))),
    ...(messageText ? inspect(ctx, '커밋 메시지', messageText) : []),
  ];
}

function rangeFindings(ctx, root, range) {
  return readCommits(root, range).flatMap((c) => {
    const id = c.sha.slice(0, 7);
    return [
      ...identityFindings(ctx, `커밋 ${id} 신원`, c),
      ...inspect(ctx, `커밋 ${id} 메시지`, c.message),
      ...inspect(ctx, `커밋 ${id} 내용`, addedText(c.diff)),
    ];
  });
}

const stripComments = (text) => text.split(/\r?\n/).filter((l) => !l.startsWith('#')).join('\n');

// --- git 훅 모드 ---

function gitHook(findings, ctx, what) {
  const blocked = findings.some((f) => f.severity === 'block');
  const title = blocked ? `${what} 를 막았다` : `${what} 경고 — 막지는 않았다`;
  if (findings.length) process.stderr.write(`${report(ctx, findings, title)}\n`);
  return blocked ? 1 : 0;
}

function prePush(root, remote, stdin) {
  const ctx = context(root);
  const findings = stdin.split(/\r?\n/).filter(Boolean).flatMap((line) => {
    const [, localSha, , remoteSha] = line.split(/\s+/);
    if (!localSha || ZERO.test(localSha)) return [];
    const range = remoteSha && !ZERO.test(remoteSha) ? [`${remoteSha}..${localSha}`] : [localSha, '--not', `--remotes=${remote}`];
    return rangeFindings(ctx, root, range);
  });
  return gitHook(findings, ctx, 'push');
}

// --- Claude Code 훅 모드 ---

/** 찾은 git 명령 하나를 검사한다. 저장소 밖이면 null. */
function commandFindings(parsed, base, command) {
  const at = (dir) => path.resolve(base, (dir ?? '.').replace(/^~(?=$|[\\/])/, os.homedir()));
  const cwd = at(parsed.dir);
  const root = repoRoot(cwd);
  if (!root) return null;
  const ctx = context(root);
  if (parsed.action === 'push') {
    const range = readPushRange(root, parsed);
    return { ctx, findings: range ? rangeFindings(ctx, root, range) : [] };
  }

  // -m 메시지는 명령 문자열 안에 있다. -F 면 파일만 본다 — 명령에 든 파일 경로까지 보면 홈 경로 경고가 매번 뜬다.
  let messageText = command;
  if (parsed.messageFile) {
    try {
      messageText = fs.readFileSync(path.resolve(cwd, parsed.messageFile), 'utf8');
    } catch { /* 메시지 파일을 못 읽으면 명령 문자열을 본다 — 같은 명령이 곧 만들 파일일 수 있다 */ }
  }
  const adds = parsed.adds.map(({ dir, args }) => ({ cwd: at(dir), args })).filter((a) => repoRoot(a.cwd) === root);
  return { ctx, findings: pendingCommitFindings(ctx, root, { all: parsed.all, adds, messageText }) };
}

function claudeHook(input) {
  let event;
  try {
    event = JSON.parse(input || '{}');
  } catch {
    return null;
  }
  if (event.tool_name !== 'Bash') return null;
  const command = event.tool_input?.command;
  const warnings = [];
  for (const parsed of parseGitCommands(command)) {
    const { ctx, findings } = commandFindings(parsed, event.cwd || process.cwd(), command) ?? { findings: [] };
    if (findings.some((f) => f.severity === 'block')) {
      return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: report(ctx, findings, `git ${parsed.action} 를 막았다`) } };
    }
    if (findings.length) warnings.push(report(ctx, findings, `git ${parsed.action} 경고 — 막지는 않았다`));
  }
  return warnings.length ? { systemMessage: warnings.join('\n') } : null;
}

// --- 진입점 ---

const readStdin = () => {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
};

function main([mode, arg]) {
  if (mode === 'claude') {
    try {
      const out = claudeHook(readStdin());
      if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
    } catch (err) {
      // 판정기 자체가 깨지면 Claude 의 git 을 전부 멈추지 않는다 — git 훅이 두 번째 관문이다.
      process.stdout.write(`${JSON.stringify({ systemMessage: `leak-guard 오류로 검사를 건너뛰었다: ${err.message}` })}\n`);
    }
    return 0;
  }

  const root = repoRoot(process.cwd());
  if (!root) {
    process.stderr.write('leak-guard: git 저장소 안에서 실행한다\n');
    return 1;
  }
  if (mode === 'explain') {
    const ctx = context(root);
    process.stdout.write(`개인 신원: ${ctx.policy.allowedIdentities.join(', ')}\n도출한 금지어 ${ctx.derived.length}개:\n`);
    for (const { term, source } of ctx.derived) process.stdout.write(`  ${term}\t${source}\n`);
    return 0;
  }
  if (mode === 'pre-commit') {
    const ctx = context(root);
    return gitHook(pendingCommitFindings(ctx, root), ctx, '커밋');
  }
  if (mode === 'commit-msg') {
    const ctx = context(root);
    const text = stripComments(fs.readFileSync(path.resolve(arg), 'utf8'));
    return gitHook(inspect(ctx, '커밋 메시지', text), ctx, '커밋 메시지');
  }
  if (mode === 'pre-push') return prePush(root, arg || 'origin', readStdin());

  process.stderr.write('사용법: leak-guard.mjs pre-commit | commit-msg <file> | pre-push <remote> | claude | explain\n');
  return 1;
}

process.exitCode = main(process.argv.slice(2));
