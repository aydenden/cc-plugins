/**
 * leak-guard 의 어댑터 — 이 기기의 git·파일시스템에서 판정에 넘길 재료를 읽는다.
 *
 * 금지어의 실제 값은 여기서만 만들어지고 저장소에는 남지 않는다. 형제 폴더는 언제나 저장소
 * 바로 위 폴더의 자식이다 — 기기·OS 마다 경로가 달라도 같은 규칙으로 찾는다.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// git 훅 안에서는 GIT_DIR·GIT_INDEX_FILE 이 이 저장소를 가리킨 채 물려 내려온다. 형제 저장소에
// 묻는 호출이 그것을 받으면 형제가 아니라 이 저장소의 설정을 읽는다.
const REPO_BOUND_ENV = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_PREFIX'];
const isolatedEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !REPO_BOUND_ENV.includes(k)));

/**
 * git 을 돌려 stdout 을 낸다. 실패하면 null.
 * @param {string} cwd
 * @param {string[]} args
 * @param {{isolated?: boolean}} [opts] isolated 면 물려받은 저장소 지정 환경변수를 지운다
 */
export function git(cwd, args, { isolated = false } = {}) {
  try {
    return execFileSync('git', ['-c', 'core.quotepath=false', ...args], {
      cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024,
      env: isolated ? isolatedEnv() : process.env,
    });
  } catch {
    return null;
  }
}

/** @returns {import('./leak-rules.mjs').Policy} 테스트는 LEAK_GUARD_POLICY 로 바꿔 끼운다 */
export function loadPolicy() {
  const file = process.env.LEAK_GUARD_POLICY || path.join(HERE, '..', 'policy.json');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** 그 폴더가 속한 저장소의 루트. 저장소가 아니면 null. */
export function repoRoot(dir) {
  return git(dir, ['rev-parse', '--show-toplevel'])?.trim() || null;
}

function bdPrefixOf(dir) {
  const read = (file) => {
    try {
      return fs.readFileSync(path.join(dir, '.beads', file), 'utf8');
    } catch {
      return '';
    }
  };
  const configured = read('config.yaml').match(/^\s*issue-prefix:\s*["']?([^"'\s#]+)/m)?.[1];
  if (configured) return configured;
  // prefix 를 설정하지 않으면 bd 는 데이터베이스 이름을 prefix 로 쓴다.
  try {
    return JSON.parse(read('metadata.json') || '{}').dolt_database ?? '';
  } catch {
    return '';
  }
}

/**
 * 저장소 바로 위 폴더의 다른 자식들. git 저장소면 그 안에서 실제로 쓰일 커밋 이메일을 단다.
 * @param {string} root 저장소 루트
 * @returns {import('./leak-rules.mjs').Sibling[]}
 */
export function readSiblings(root) {
  const parent = path.dirname(root);
  const self = path.basename(root);
  let entries = [];
  try {
    entries = fs.readdirSync(parent, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((e) => e.isDirectory() && e.name !== self)
    .map((e) => {
      const dir = path.join(parent, e.name);
      const isRepo = fs.existsSync(path.join(dir, '.git'));
      const email = isRepo ? (git(dir, ['config', 'user.email'], { isolated: true })?.trim() ?? '') : '';
      return { name: e.name, email, bdPrefix: isRepo ? bdPrefixOf(dir) : '' };
    });
}

/** 전역 git 설정의 이메일들(include 를 따라간다). */
export function readGlobalEmails(cwd) {
  return (git(cwd, ['config', '--global', '--includes', '--get-all', 'user.email'], { isolated: true }) ?? '').split(/\r?\n/).filter(Boolean);
}

/** 저장소 밖(.git/info/leak-words)에 둔 로컬 금지어. `#` 줄과 빈 줄은 버린다. */
export function readLocalWords(root) {
  const rel = git(root, ['rev-parse', '--git-path', 'info/leak-words'])?.trim();
  if (!rel) return [];
  try {
    return fs.readFileSync(path.resolve(root, rel), 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  } catch {
    return [];
  }
}

/** 다음 커밋이 쓸 작성자·커미터 이메일. */
export function readIdentity(root) {
  const configured = git(root, ['config', 'user.email'])?.trim() ?? '';
  return {
    author: process.env.GIT_AUTHOR_EMAIL || configured,
    committer: process.env.GIT_COMMITTER_EMAIL || configured,
  };
}

/** 커밋될 변경의 diff. all 이면 `commit -a` 처럼 작업 트리의 추적 파일 변경까지. */
export function readPendingDiff(root, { all = false } = {}) {
  const base = ['diff', '--no-color', '--no-ext-diff', '-U0'];
  return git(root, all ? [...base, 'HEAD'] : [...base, '--cached']) ?? '';
}

/**
 * 범위 안의 커밋마다 신원·메시지·diff.
 * @param {string} root
 * @param {string[]} range `git log` 에 넘길 범위 인자
 * @returns {Array<{sha: string, author: string, committer: string, message: string, diff: string}>}
 */
export function readCommits(root, range) {
  const out = git(root, ['log', '-p', '--no-color', '--no-ext-diff', '-U0', '--format=%x1e%H%x1f%ae%x1f%ce%x1f%B%x1f', ...range]) ?? '';
  return out.split('\x1e').filter((chunk) => chunk.includes('\x1f')).map((chunk) => {
    const [sha, author, committer, message, diff = ''] = chunk.split('\x1f');
    return { sha, author, committer, message, diff };
  });
}
