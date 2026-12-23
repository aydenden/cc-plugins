#!/usr/bin/env node
/**
 * 병렬 웨이브 — 진입점. 실제 bd·git·orca·가드를 꽂기만 하고 순서는 `lib/wave-start.mjs` 가 정한다.
 *
 *   node wave.mjs start <티켓>... [--width <동시 실행 수>] [--run <runId>] [--base-branch <ref>] [--agent <id>] [--model <id>] [--dry-run]
 *   node wave.mjs fill [--dry-run]
 *   node wave.mjs attention
 *   node wave.mjs drop <티켓>...
 *   node wave.mjs settle <티켓> [--apply] [--park] [--message <병합 메시지> | --message-file <경로>]
 *
 * start: 티켓마다 base 안에 하위 worktree(`wave-<티켓>`)를 orca 로 만들어 워커를 띄우고, 티켓을 그
 * worktree 이름으로 claim 하고, 이 worktree 의 가드 마커에 웨이브를 적는다. `long-run:code-mode` 라벨이 붙은 티켓의 워커는 Code Mode claude 로 뜬다.
 * 준 순서가 띄우는 순서다. `--width` 만큼만 뜨고 나머지는 대기열에 남는다. 이미 도는 웨이브가 있으면 그 대기열 뒤에 붙는다.
 * 동시 실행 수·티켓 목록·순서는 부르기 전에 사용자 승인을 받는다 — `--dry-run` 이 그 승인에 보일 계획(JSON: 선행 티켓·
 * 예상 파일·추천 순서·경고)을 orca 를 부르지 않고 낸다.
 *
 * fill: 빈자리를 대기열의 다음 티켓으로 채운다. 선행 티켓이 안 닫혔거나 도는 티켓과 파일이 겹치는 것은 건너뛰고
 * 사유를 `waiting` 에 낸다. 정산한 티켓을 닫은 뒤에 부른다. drop: 대기열에서 뺀다.
 *
 * settle: 워커 하나의 판정(merge·update·conflict·park·wait·refuse)을 낸다. update 는 그사이 base 가 바뀐 것이다. 코디네이터는 판정이 merge 면 그 `worktreePath`
 * 에서 검증을 돌리고 `--apply` 로 다시 부른다(검증에서 떨어뜨리면 `--apply --park`). merge 는 base 병합 →
 * release → worktree rm → 남은 브랜치 삭제 → wave-settle, park 는 release → wave-settle(worktree·브랜치는
 * 남긴다). 합치지 못하면 base 를 되돌리고 `cause`·`files`·`git`(원문)·`next`(다음 행동)를 낸다. 우편함 ack 와
 * bd close(결과의 `close` 명령)·주차 질문은 코디네이터가 한다.
 *
 * start·fill·settle 의 결과에는 손대지 않은 것(답 없는 질문·보고 없이 멈춘 워커)이 `attention` 으로 붙는다. 우편함은 소비하지 않는다.
 * attention: 그것만 낸다. 보고를 기다리다 시한이 지났을 때 부른다.
 *
 * 종료코드: 0 정상(fill 이 띄울 것이 없는 것도) / 1 실패·거부·충돌·base 갱신 필요(start 에서 워커 일부만 떴으면 결과 JSON 의 `started`·`failed` 를, settle 이
 * 병합 뒤 정리에 실패했으면 `cleanupFailed` 를 본다 — 그 티켓은 이미 웨이브에서 빠졌다) / 2 사용법
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseArgs, waitTuiIdle } from './lib/cli.mjs';
import { createOrcaAdapter } from './lib/orca-adapter.mjs';
import { gitMerger } from './lib/git-merge.mjs';
import { normalizeBdOutput, shapeMessage } from './lib/bd-shape.mjs';
import { bdEnvFor, readMap } from './lib/read-map.mjs';
import { assigneeOf } from './lib/ticket.mjs';
import { withAttention } from './lib/wave-attention.mjs';
import { excludeAddition } from './lib/wave-plan.mjs';
import { settleTicket } from './lib/wave-settle.mjs';
import { dropFromQueue, fillWave, startWave } from './lib/wave-start.mjs';

const GUARD = path.join(path.dirname(fileURLToPath(import.meta.url)), 'frontier-guard.mjs');

const run = (bin, args) => execFileSync(bin, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const guard = (...args) => run(process.execPath, [GUARD, ...args]).trim();

/** bd 는 이 worktree 의 DB 로 부른다(`bdEnvFor`) — 워커가 아니라 코디네이터만 bd 를 쓴다. */
function bd(args) {
  const env = bdEnvFor(process.env, existsSync(path.join(process.cwd(), '.beads')));
  return execFileSync('bd', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env });
}

/** bd 의 JSON 을 내부 꼴로. `bd show` 와 `bd list` 의 의존 꼴이 달라 맞추지 않으면 «선행 없음» 으로 읽힌다. */
function bdRows(args) {
  const { rows, gaps } = normalizeBdOutput(args, JSON.parse(bd([...args, '--json'])));
  if (gaps) throw new Error(shapeMessage({ version: null, gaps, schema: null }));
  return rows;
}

const basePath = () => run('git', ['rev-parse', '--show-toplevel']).trim();

/** 워커 worktree 에서 base 를 가리킬 이름. detached 면 커밋이다. */
function baseRef() {
  const branch = run('git', ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  return branch === 'HEAD' ? run('git', ['rev-parse', 'HEAD']).trim() : branch;
}

function readTicket(id) {
  const [ticket] = bdRows(['show', id]);
  if (!ticket?.id) throw new Error(`bd 에 ${id} 가 없다`);
  return ticket;
}

/** worktree 가 base 디렉터리 안에 생기므로 base 의 git 이 그 폴더를 보지 않게 가린다(`excludeAddition`). */
function excludeWorktree(name) {
  const commonDir = path.resolve(run('git', ['rev-parse', '--git-common-dir']).trim());
  const file = path.join(commonDir, 'info', 'exclude');
  const addition = excludeAddition(existsSync(file) ? readFileSync(file, 'utf8') : '', name);
  if (!addition) return;
  mkdirSync(path.dirname(file), { recursive: true });
  appendFileSync(file, addition);
}

const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** `runtime_timeout` 뒤 런타임이 늦게 끝내는 worktree 를 이름으로 기다린다. 시한 안에 안 나타나면 null. */
function awaitWorktree(orca, name, { timeoutMs = 300_000, intervalMs = 5_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const hit = orca(['worktree', 'list'])?.worktrees?.find((w) => String(w.path ?? '').replace(/\\/g, '/').endsWith(`/${name}`));
      if (hit?.id) return hit.id;
    } catch {
      // 런타임이 생성으로 바빠 목록도 시한을 넘긴다 — 다음 간격에 다시 본다.
    }
    sleepSync(intervalMs);
  }
  return null;
}

const waveState = () => JSON.parse(guard('wave', '--json') || 'null');

/** `--message`·`--message-file`. 파일은 정산을 시작하기 전에 확인한다. */
function mergeMessage() {
  const { message, 'message-file': file } = flags;
  if (message !== undefined && file !== undefined) throw new Error('--message 와 --message-file 은 하나만 준다.');
  if (message === true || file === true) throw new Error('--message·--message-file 에 값이 없다.');
  if (file === undefined) return message ? { text: message } : undefined;
  const full = path.resolve(file);
  if (!existsSync(full)) throw new Error(`병합 메시지 파일이 없다: ${full}`);
  return { file: full };
}

function settle(ticketId) {
  const message = mergeMessage();
  const merger = gitMerger(process.cwd());
  const orca = createOrcaAdapter().orca;
  // 정산하면 마지막 워커의 Run 이 마커에서 빠질 수 있어 먼저 읽어 둔다.
  const wave = waveState();
  const out = settleTicket({
    ticketId,
    apply: !!flags.apply,
    park: !!flags.park,
    message,
    deps: {
      waveEntry: (id) => waveState()?.tickets.find((t) => t.id === id) ?? null,
      basePath,
      baseRef,
      readTicket,
      now: () => new Date().toISOString(),
      orca,
      porcelain: () => run('git', ['status', '--porcelain', '--untracked-files=no']),
      ahead: (branch) => Number(run('git', ['rev-list', '--count', `HEAD..${branch}`]).trim()),
      behind: (branch) => Number(run('git', ['rev-list', '--count', `${branch}..HEAD`]).trim()),
      queued: () => waveState()?.queue?.tickets.length ?? 0,
      trialMerge: merger.trial,
      merge: merger.commit,
      branchExists: (branch) => run('git', ['branch', '--list', branch]).trim() !== '',
      // 병합된 브랜치만 지운다(-d) — 병합 안 된 것을 지우면 워커의 일이 사라진다.
      deleteBranch: (branch) => run('git', ['branch', '-d', branch]),
      guardSettle: (id) => guard('wave-settle', id),
    },
  });
  return attended(out, out.applied ? { ...wave, tickets: wave.tickets.filter((t) => t.id !== ticketId) } : wave, orca);
}

const attended = (out, wave, orca) => withAttention(out, { wave, orca, now: new Date().toISOString() });

const { flags, positional } = parseArgs(process.argv.slice(2), { booleans: ['dry-run', 'apply', 'park'] });
const [sub, ...ticketIds] = positional;

if (sub === 'settle') {
  if (ticketIds.length !== 1) {
    console.error('usage: node wave.mjs settle <티켓> [--apply] [--park] [--message <병합 메시지> | --message-file <경로>]');
    process.exit(2);
  }
  try {
    const out = settle(ticketIds[0]);
    console.log(JSON.stringify(out, null, 2));
    process.exit(['refuse', 'conflict', 'update'].includes(out.action) || out.cleanupFailed?.length ? 1 : 0);
  } catch (error) {
    console.error(`[wave] ${error.message}`);
    process.exit(1);
  }
}

if (sub === 'attention' && ticketIds.length === 0) {
  const wave = waveState();
  if (!wave) {
    console.error('[wave] 이 worktree 에 도는 웨이브가 없다.');
    process.exit(1);
  }
  const out = attended({ attention: [] }, wave, createOrcaAdapter().orca);
  console.log(JSON.stringify(out, null, 2));
  process.exit(out.attentionUnread ? 1 : 0);
}

if (!['start', 'fill', 'drop'].includes(sub) || (sub === 'fill') !== (ticketIds.length === 0)) {
  console.error('usage: node wave.mjs <start <티켓>... [--width <동시 실행 수>] [--run <runId>] [--base-branch <ref>] [--agent <id>] [--model <id>] [--dry-run] | fill [--dry-run] | attention | drop <티켓>... | settle <티켓> [--apply] [--park] [--message <m> | --message-file <경로>]>');
  process.exit(2);
}

const epic = () => guard('epic') || null;
const saveQueue = (queue) => guard('wave-queue', JSON.stringify(queue));

try {
  if (sub === 'drop') {
    console.log(JSON.stringify(dropFromQueue({ ticketIds, deps: { wave: waveState, saveQueue } }), null, 2));
    process.exit(0);
  }
  const map = epic();
  const { frontier } = map ? await readMap(map, async (args) => bdRows(args)) : { frontier: null };
  const adapter = createOrcaAdapter();
  const deps = {
    readTicket,
    ownName: () => assigneeOf(basePath()),
    claimTicket: (args) => bd(args),
    gitHead: () => run('git', ['rev-parse', '--abbrev-ref', 'HEAD']),
    epic: () => map,
    wave: waveState,
    frontier: () => frontier,
    context: () => JSON.parse(guard('context')),
    saveQueue,
    ...adapter,
    waitTuiIdle: (handle) => waitTuiIdle(handle, 180_000),
    awaitWorktree: (name) => awaitWorktree(adapter.orca, name),
    excludeWorktree,
    beginWave: (runId, tickets) =>
      guard('wave-begin', runId, ...tickets.map((t) => [t.id, t.dispatchId, t.worktreeId].filter(Boolean).join('='))),
  };
  const result = sub === 'fill' ? fillWave({ flags, deps }) : startWave({ ticketIds, flags, deps });
  const out = result.dryRun ? result : attended(result, waveState(), adapter.orca);
  console.log(JSON.stringify(out, null, 2));
  process.exit(out.dryRun || out.ok ? 0 : 1);
} catch (error) {
  console.error(`[wave] ${error.message}`);
  process.exit(1);
}
