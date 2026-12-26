/**
 * Bash 명령 문자열에서 git commit·push 를 찾아 검사에 필요한 인자를 뽑는다. 순수 함수만 둔다.
 *
 * 셸을 흉내 내지 않는다. 변수·명령 치환처럼 읽을 수 없는 값은 추측하지 않고 `wide` 로 알려
 * 호출하는 쪽이 넓게 검사하게 한다. 스크립트 파일 속의 git 은 볼 수 없다 — 그쪽은 git 훅이 맡는다.
 */

import path from 'node:path';

/**
 * @typedef {{dir: string | null, args: string[]}} AddCommand
 * @typedef {{action: 'commit', dir: string | null, messageFile: string | null, all: boolean, adds: AddCommand[]}} CommitCommand
 * @typedef {{action: 'push', dir: string | null, remote: string | null, refs: string[] | null, wide: boolean}} PushCommand
 *   refs 가 null 이면 명령에 ref 가 없다(git 설정이 정한다). 빈 배열이면 지우기만 한다.
 */

// --- 셸 문자열 나누기 ---

const HEREDOC = /(?<!<)<<-?[ \t]*(['"]?)([A-Za-z_]\w*)\1([^\n]*)\n(?:[\s\S]*?\n)?[ \t]*\2(?=[ \t]*(?:\n|\)|$))/g;
const REDIRECT = /^(?:\d*|&)[<>]/;
const REDIRECT_ALONE = /^(?:\d*|&)[<>]+&?$/;

/** 명령 문자열을 단순 명령마다의 토큰 목록으로 나눈다. 리다이렉션은 버린다. */
function splitCommands(command) {
  const text = String(command ?? '').replace(HEREDOC, '$3');
  const commands = [];
  let tokens = [];
  let word = null;
  let quoted = false;
  let skipNext = false;

  const endWord = () => {
    if (word === null) return;
    if (skipNext) skipNext = false;
    else if (!quoted && REDIRECT.test(word)) skipNext = REDIRECT_ALONE.test(word);
    else tokens.push(word);
    word = null;
    quoted = false;
  };
  const endCommand = () => {
    endWord();
    if (tokens.length) commands.push(tokens);
    tokens = [];
    skipNext = false;
  };

  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    const next = text[i + 1] ?? '';
    if (c === "'" || c === '"') {
      word ??= '';
      quoted = true;
      for (i += 1; i < text.length && text[i] !== c; i += 1) {
        if (c === '"' && text[i] === '\\' && /["\\$`]/.test(text[i + 1] ?? '')) i += 1;
        word += text[i];
      }
    } else if (c === '\\' && next === '\n') {
      i += 1;
    } else if (c === '\\' && /[\s"'\\;&|()<>#$]/.test(next)) {
      word = (word ?? '') + next;
      i += 1;
    } else if (c === '#' && word === null) {
      while (i + 1 < text.length && text[i + 1] !== '\n') i += 1;
    } else if (c === '&' && (next === '>' || /[<>]$/.test(word ?? ''))) {
      word = (word ?? '') + c;
    } else if (/[\n;|&()]/.test(c)) {
      endCommand();
    } else if (/\s/.test(c)) {
      endWord();
    } else {
      word = (word ?? '') + c;
    }
  }
  endCommand();
  return commands;
}

// --- 명령 하나 읽기 ---

const PREFIX = /^(?:[A-Za-z_]\w*=.*|if|then|elif|else|while|until|do|!|\{|env|command|exec|time|nohup|rtk)$/s;
const unreadable = (value) => /[$`*?[]/.test(value);
const joinDir = (base, next) => (base === null || path.isAbsolute(next) || next.startsWith('~') ? next : path.join(base, next));

function readGit(tokens, cwd) {
  if (!/(^|[\\/])git(\.exe)?$/.test(tokens[0] ?? '')) return null;
  let dir = cwd;
  let i = 1;
  while (i < tokens.length && tokens[i].startsWith('-')) {
    if (tokens[i] === '-C') dir = joinDir(dir, tokens[++i] ?? '.');
    else if (tokens[i] === '-c') i += 1;
    i += 1;
  }
  return { sub: tokens[i], args: tokens.slice(i + 1), dir };
}

function readCommit(args) {
  let messageFile = null;
  let all = false;
  for (let i = 0; i < args.length; i += 1) {
    const t = args[i];
    if (t === '-F' || t === '--file') messageFile = args[++i] ?? null;
    else if (t.startsWith('--file=')) messageFile = t.slice('--file='.length);
    else if (/^-F./.test(t)) messageFile = t.slice(2);
    else if (t === '--all' || (/^-[A-Za-z]+$/.test(t) && t.includes('a'))) all = true;
    else if (t === '-m' || t === '--message') i += 1;
  }
  return { messageFile, all };
}

const PUSH_VALUE_OPTIONS = new Set(['-o', '--push-option', '--receive-pack', '--exec']);
const PUSH_WIDE_OPTIONS = new Set(['--all', '--branches', '--mirror', '--tags']);

function readPush(args) {
  const names = [];
  let remote = null;
  let wide = false;
  let deleting = false;
  for (let i = 0; i < args.length; i += 1) {
    const t = args[i];
    if (PUSH_VALUE_OPTIONS.has(t)) i += 1;
    else if (t === '--repo') remote = args[++i] ?? null;
    else if (t.startsWith('--repo=')) remote = t.slice('--repo='.length);
    else if (PUSH_WIDE_OPTIONS.has(t)) wide = true;
    else if (t === '-d' || t === '--delete') deleting = true;
    else if (unreadable(t)) wide = true;
    else if (!t.startsWith('-')) names.push(t);
  }
  if (names.length) remote = names.shift();
  const specs = names.filter((n) => n !== 'tag').map((n) => n.replace(/^\+/, ''));
  if (specs.includes(':')) wide = true; // `:` 는 양쪽에 다 있는 브랜치를 전부 올린다
  const sources = deleting ? [] : specs.map((n) => n.split(':')[0]).filter(Boolean);
  return { remote, refs: specs.length ? sources : null, wide };
}

// 이 뒤의 push 는 훅이 도는 지금과 다른 HEAD·브랜치를 올린다.
const MOVES_REFS = new Set(['switch', 'checkout', 'merge', 'rebase', 'reset', 'cherry-pick', 'pull', 'am', 'branch']);

/**
 * Bash 명령 안의 git commit·push 를 나온 순서대로 낸다.
 * @param {string} command
 * @returns {Array<CommitCommand | PushCommand>}
 */
export function parseGitCommands(command) {
  const found = [];
  const adds = [];
  let cwd = null;
  let moved = false;
  for (const all of splitCommands(command)) {
    const start = all.findIndex((t) => !PREFIX.test(t));
    const tokens = start < 0 ? [] : all.slice(start);
    if (tokens[0] === 'cd' && tokens[1] && tokens[1] !== '-' && !unreadable(tokens[1])) cwd = joinDir(cwd, tokens[1]);
    const git = readGit(tokens, cwd);
    if (!git) continue;
    const { sub, args, dir } = git;
    if (sub === 'add') adds.push({ dir, args });
    else if (sub === 'commit') found.push({ action: 'commit', dir, ...readCommit(args), adds: [...adds] });
    else if (sub === 'push') {
      const push = readPush(args);
      found.push({ action: 'push', dir, ...push, wide: push.wide || moved });
    } else if (MOVES_REFS.has(sub)) moved = true;
  }
  return found;
}
