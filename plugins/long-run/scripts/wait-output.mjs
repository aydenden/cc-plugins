#!/usr/bin/env node
/**
 * 앞 세션이 살려 둔 백그라운드 작업이 모두 끝날 때까지 기다렸다가 결과를 낸다.
 *
 *   node wait-output.mjs [--terminal <작업이 도는 탭>] <출력 파일>...
 *
 * 새 세션이 이것을 백그라운드로 띄우면, 끝날 때 자기 완료 알림으로 결과를 받는다. 다 끝나면 앞 탭을 닫는다 — 그 탭은 작업을
 * 살려 두려고만 남아 있다. 종료 코드: 0 모두 끝남(작업의 성패는 출력에 있다), 3 끊긴 작업이 있음, 2 인자 오류.
 */
import { execFileSync } from 'node:child_process';
import { closeSync, openSync, readSync, statSync } from 'node:fs';

import { outcomeOf, terminalWatch } from './lib/carry-output.mjs';
import { parseArgs } from './lib/cli.mjs';

const POLL_MS = Number(process.env.LONG_RUN_POLL_MS) || 5000;
/** 탭이 살아 있는지는 이보다 드물게 묻는다. */
const TERMINAL_CHECK_MS = 60_000;
const TAIL_BYTES = 4096;

const { flags, positional: files } = parseArgs(process.argv.slice(2));
const terminal = typeof flags.terminal === 'string' ? flags.terminal : null;
if (!files.length) {
  console.error('사용법: node wait-output.mjs [--terminal <handle>] <출력 파일>...');
  process.exit(2);
}

/** 출력의 끝부분. 파일이 없으면 `null`. */
function tailOf(file) {
  let handle;
  try {
    const { size } = statSync(file);
    const buffer = Buffer.alloc(Math.min(size, TAIL_BYTES));
    handle = openSync(file, 'r');
    readSync(handle, buffer, 0, buffer.length, size - buffer.length);
    return buffer.toString('utf8');
  } catch {
    return null;
  } finally {
    if (handle !== undefined) closeSync(handle);
  }
}

/** `orca terminal` 의 출력. 실패도 까닭이 실린 출력으로 돌려준다. */
function orca(args) {
  try {
    return execFileSync('orca', ['terminal', ...args, '--json'], { encoding: 'utf8', timeout: 30_000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  } catch (error) {
    return error.stdout;
  }
}

const watch = terminal ? terminalWatch(terminal, orca) : null;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const results = new Map();
let checkedAt = Date.now();
while (results.size < files.length) {
  // 탭을 먼저 묻고 파일을 나중에 읽는다 — 그 사이에 끝난 작업을 끊겼다고 읽지 않는다.
  const due = Date.now() - checkedAt >= TERMINAL_CHECK_MS;
  const gone = due && Boolean(watch?.gone());
  if (due) checkedAt = Date.now();
  for (const file of files.filter((f) => !results.has(f))) {
    const tail = tailOf(file);
    const outcome = tail === null ? null : outcomeOf(tail);
    if (outcome) results.set(file, { ...outcome, tail });
    else if (tail === null || gone) results.set(file, { ended: 'lost', tail: tail ?? '' });
  }
  if (results.size < files.length) await wait(POLL_MS);
}

const saidOf = ({ ended, code }) =>
  ended === 'exit' ? `끝났다(종료 코드 ${code})` : `끊겼다(${ended === 'killed' ? '중간에 멈춤' : '탭이나 출력 파일이 사라짐'}) — 결과가 없다. 필요하면 다시 돌린다`;
for (const [file, result] of results) {
  console.log(`## ${file} — ${saidOf(result)}\n${result.tail.trimEnd().split('\n').slice(-15).join('\n')}\n`);
}

if (watch?.gone()) {
  console.log(`앞 세션의 탭(${watch.handle})은 이미 닫혀 있다.`);
} else if (watch) {
  try {
    // 앞 세션이 완료 알림에 깨어 아직 말하는 중이면 끝나기를 기다린다.
    const { result } = JSON.parse(orca(['wait', '--terminal', watch.handle, '--for', 'tui-idle', '--timeout-ms', '20000']));
    if (!result?.wait?.satisfied) throw new Error('쓰이고 있다');
    if (JSON.parse(orca(['close', '--terminal', watch.handle, '--tab'])).ok !== true) throw new Error('닫지 못했다');
    console.log(`앞 세션의 탭(${watch.handle})을 닫았다.`);
  } catch {
    console.log(`앞 세션의 탭(${watch.handle})을 닫지 못했다. 남아 있으면 사용자에게 알린다.`);
  }
}
process.exit([...results.values()].some((r) => r.ended !== 'exit') ? 3 : 0);
