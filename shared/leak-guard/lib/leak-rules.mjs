/**
 * leak-guard 의 판정 규칙 — 공개 저장소에 직장 쪽 식별자가 들어가는지 본다.
 *
 * 금지어를 단어 목록으로 저장소에 적으면 그 목록이 곧 유출이다. 그래서 여기에는 모양만 있다:
 * 실제 이름은 어댑터가 실행할 때 이 기기에서 읽어 `deriveTerms` 에 넘긴다(회사 신원으로 커밋하는
 * 형제 저장소의 이름·bd prefix, 개인 신원이 아닌 전역 git 이메일의 도메인, 저장소 밖 로컬 목록).
 *
 * 모든 함수는 순수하다. 파일·git·프로세스는 `leak-env.mjs` 가 맡는다.
 */

/**
 * @typedef {{allowedIdentities: string[], allowedCommitters: string[], genericSegments: string[], ignoredTicketPrefixes: string[]}} Policy
 * @typedef {{name: string, email: string, bdPrefix: string}} Sibling 형제 폴더. email 은 그 저장소가 실제로 커밋할 신원, git 저장소가 아니면 빈 문자열
 * @typedef {{severity: 'block' | 'warn', rule: string, match: string, line: number}} Finding
 */

const isAscii = (s) => /^[\x00-\x7f]*$/.test(s);
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const lower = (s) => String(s ?? '').trim().toLowerCase();

// --- 금지어 도출 ---

/**
 * 이 기기의 환경에서 금지어를 만든다.
 * @param {{siblings: Sibling[], globalEmails: string[], localWords: string[]}} env
 * @param {Policy} policy
 * @returns {Array<{term: string, source: string}>} 중복 없이, 처음 나온 출처를 단다
 */
export function deriveTerms({ siblings = [], globalEmails = [], localWords = [] }, policy) {
  const personal = new Set(policy.allowedIdentities.map(lower));
  const generic = new Set(policy.genericSegments.map(lower));
  const isWork = (email) => Boolean(lower(email)) && !personal.has(lower(email));
  const out = new Map();

  const put = (raw, source, { filter = true } = {}) => {
    const term = lower(raw);
    if (!term || out.has(term)) return;
    if (filter) {
      if (/^\d+$/.test(term) || generic.has(term)) return;
      // 짧은 ASCII 조각은 어디에나 있는 철자라 오탐만 낸다. 한글 이름은 두 글자도 고유하다.
      if (term.length < (isAscii(term) ? 3 : 2)) return;
    }
    out.set(term, source);
  };
  const putDomain = (email, source) => {
    const domain = lower(email).split('@')[1];
    if (!domain) return;
    put(domain, source);
    domain.split('.').forEach((label) => put(label, source));
  };

  for (const { name, email, bdPrefix } of siblings) {
    if (!isWork(email)) continue;
    const source = `형제 저장소 ${name}`;
    put(name, source);
    name.split(/[-_.\s]+/).forEach((part) => put(part, source));
    put(bdPrefix, `${source} 의 bd prefix`);
    putDomain(email, `${source} 의 커밋 이메일`);
  }
  for (const email of globalEmails) if (isWork(email)) putDomain(email, '전역 git 이메일');
  for (const word of localWords) put(word, '로컬 목록', { filter: false });

  return [...out].map(([term, source]) => ({ term, source }));
}

// --- 텍스트 검사 ---

const INTERNAL_HOST = [
  /[a-z0-9.-]*\.atlassian\.net\b/gi,
  /\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3})\.\d{1,3}\.\d{1,3}\b/g,
  /\bhttps?:\/\/[^\s/:'"`]+\.(?:corp|internal|intranet|lan|local)\b/gi,
];
const BD_TICKET = /(?<![A-Za-z0-9_-])([a-z][a-z0-9]*)-([a-z0-9]{4,8})(?:\.\d+)*(?![A-Za-z0-9_-])/g;
const JIRA_TICKET = /(?<![A-Za-z0-9_-])([A-Z][A-Z0-9]{1,9})-(\d{2,})(?![A-Za-z0-9])/g;

function termPattern(term) {
  const body = escapeRe(term);
  return new RegExp(isAscii(term) ? `(?<![a-z0-9])${body}(?![a-z0-9])` : body, 'gi');
}

/**
 * 텍스트에서 새어 나갈 식별자를 찾는다.
 * @param {string} text 검사할 텍스트(추가된 diff 줄이나 커밋 메시지)
 * @param {{terms: string[], policy: Policy}} ctx
 * @returns {Finding[]} 줄 순서
 */
export function scanText(text, { terms, policy }) {
  const termSet = new Set(terms.map(lower));
  const patterns = terms.map(termPattern);
  const ignored = new Set(policy.ignoredTicketPrefixes.map((p) => p.toUpperCase()));
  const findings = [];

  String(text ?? '').split(/\r?\n/).forEach((content, i) => {
    const line = i + 1;
    const push = (severity, rule, match) => findings.push({ severity, rule, match, line });

    for (const re of patterns) for (const m of content.matchAll(re)) push('block', 'term', m[0]);
    for (const re of INTERNAL_HOST) for (const m of content.matchAll(re)) push('block', 'internal-host', m[0]);
    for (const m of content.matchAll(BD_TICKET)) {
      const looksLikeId = /[a-z]/.test(m[2]) && /\d/.test(m[2]);
      if (looksLikeId && !termSet.has(m[1])) push('warn', 'ticket', m[0]);
    }
    for (const m of content.matchAll(JIRA_TICKET)) {
      if (!ignored.has(m[1]) && !termSet.has(lower(m[1]))) push('warn', 'ticket', m[0]);
    }
  });
  return findings;
}

/**
 * unified diff 에서 검사할 부분 — 추가된 줄과 새 쪽 파일 경로. 지운 줄과 문맥 줄은 이미 공개된 것이다.
 * @param {string} diff `git diff` 출력(core.quotepath=false 권장)
 * @returns {string}
 */
export function addedText(diff) {
  const out = [];
  let header = true;
  for (const raw of String(diff ?? '').split(/\r?\n/)) {
    if (raw.startsWith('diff --git ')) header = true;
    else if (raw.startsWith('@@')) header = false;
    else if (header && raw.startsWith('+++ ')) {
      const file = raw.slice(4);
      if (file !== '/dev/null') out.push(file.replace(/^b\//, ''));
    } else if (!header && raw.startsWith('+')) out.push(raw.slice(1));
  }
  return out.join('\n');
}

/**
 * 커밋 신원 검사. 커미터에는 GitHub 웹 편집의 신원이 더 허용된다.
 * @param {{author: string, committer: string}} who
 * @param {Policy} policy
 * @returns {Finding[]}
 */
export function checkIdentity({ author, committer }, policy) {
  const personal = new Set(policy.allowedIdentities.map(lower));
  const committers = new Set([...personal, ...policy.allowedCommitters.map(lower)]);
  const findings = [];
  if (!personal.has(lower(author))) findings.push({ severity: 'block', rule: 'author', match: author || '(없음)', line: 0 });
  if (!committers.has(lower(committer))) findings.push({ severity: 'block', rule: 'committer', match: committer || '(없음)', line: 0 });
  return findings;
}

// --- Claude 훅 입력 해석 ---

const tokenize = (cmd) => [...String(cmd ?? '').matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);

/**
 * Bash 명령이 git commit·push 인지 보고, 검사에 필요한 인자를 뽑는다.
 * @param {string} command
 * @returns {{action: 'commit' | 'push', messageFile: string | null, all: boolean, dir: string | null} | null}
 */
export function parseGitCommand(command) {
  const tokens = tokenize(command);
  if (!/(^|[\\/])git(\.exe)?$/.test(tokens[0] ?? '')) return null;

  let i = 1;
  let dir = null;
  while (i < tokens.length && tokens[i].startsWith('-')) {
    if (tokens[i] === '-C') dir = tokens[++i] ?? null;
    else if (tokens[i] === '-c') i += 1;
    i += 1;
  }
  const action = tokens[i];
  if (action !== 'commit' && action !== 'push') return null;

  let messageFile = null;
  let all = false;
  if (action === 'commit') {
    for (let j = i + 1; j < tokens.length; j += 1) {
      const t = tokens[j];
      if (t === '-F' || t === '--file') messageFile = tokens[++j] ?? null;
      else if (t.startsWith('--file=')) messageFile = t.slice('--file='.length);
      else if (/^-F./.test(t)) messageFile = t.slice(2);
      else if (t === '--all' || (/^-[A-Za-z]+$/.test(t) && t.includes('a'))) all = true;
      else if (t === '-m' || t === '--message') j += 1;
    }
  }
  return { action, messageFile, all, dir };
}
