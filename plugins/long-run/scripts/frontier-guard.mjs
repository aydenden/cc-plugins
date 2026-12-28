#!/usr/bin/env node
/**
 * 프론티어 가드 — 진입점. 실측(파일·프로세스·stdin)만 여기 있고 판정은 `lib/guard-core.mjs` 가 한다.
 *
 *   node frontier-guard.mjs claim <epic>                    이 세션이 그 맵을 민다고 선언(주인이 된다)
 *   node frontier-guard.mjs wave-begin <runId> <티켓>=<dispatch>[=<worktreeId>]...
 *                                                           워커에게 넘긴 티켓을 적는다(정산 전까지 기다리라고 되민다).
 *                                                           같은 Run 이면 도는 웨이브에 더하고 대기열에서 뺀다
 *   node frontier-guard.mjs wave-queue <JSON>               승인받은 대기열(`{runId, width, tickets, baseBranch, agent, model?}`)을 바꾼다
 *   node frontier-guard.mjs context                         이 세션의 컨텍스트(JSON) — `wave.mjs` 가 더 띄울지 가른다
 *   node frontier-guard.mjs wave-settle <티켓>              정산한 티켓을 웨이브에서 뺀다(마지막이면 웨이브가 끝난다)
 *   node frontier-guard.mjs answer <질문> --quote <사람 원문> [--answer <뜻>]
 *                                                           사람의 답으로 질문을 닫는다. 원문은 그 질문 이후의 영수증에 있어야 한다
 *   node frontier-guard.mjs delegate --quote <사람 원문>     그 말을 근거로 이 맵을 위임한다(재claim 이 물려받는다)
 *   node frontier-guard.mjs delegate --off                  위임을 끈다
 *   node frontier-guard.mjs delegate-answer <질문> --choice <고른 것> --cite <헌장 원문> --why <이유>
 *                                                           헌장 목표를 근거로 대신 답하고 표시를 남긴다
 *   node frontier-guard.mjs delegation-report [맵]          위임 답변을 모아 보고서를 쓰고 경로를 낸다
 *   node frontier-guard.mjs hand-over                       인계를 보냈다고 적는다(보낸 세션을 더 밀지 않는다)
 *   node frontier-guard.mjs wait <요지>                     사람의 답을 기다리며 멈춘다고 적는다(사람이 말하면 지워진다)
 *   node frontier-guard.mjs pause [--session <id>]          사람이 Stop 되밀기를 잠시 끈다(세션의 pause 는 게이트가 막는다)
 *   node frontier-guard.mjs resume [--session <id>]         다시 켠다. 재claim 도 푼다
 *   node frontier-guard.mjs clear                           선언 해제(맵을 놓을 때. 인계할 때는 지우지 않는다)
 *   node frontier-guard.mjs times [맵]                      티켓별 예상·실제 시간과 중앙값(JSON) — 다음 예상의 기준
 *   node frontier-guard.mjs epic                            이 worktree 에 선언된 맵 id 한 줄(없으면 빈 출력)
 *   node frontier-guard.mjs wave [--json]                   정산 안 됐거나 대기열이 남은 웨이브의 Run id 한 줄, --json 이면 대기열까지 전체(없으면 빈 출력)
 *   node frontier-guard.mjs move <경로>                     선언을 다른 worktree 로 옮긴다(주인은 비운다)
 *   node frontier-guard.mjs status [--session <id>] [트랜스크립트]   지금 판정을 사람이 읽는 꼴로
 *   node frontier-guard.mjs judge --session <id> [--transcript <경로>] [--active] [--cwd <경로>] [--tokens <n> --window <n>]
 *                                                           Stop 판정 한 번(마커 기록 포함). mod 가 부른다
 *   node frontier-guard.mjs --hook                          Stop hook 모드(stdin JSON)
 *   node frontier-guard.mjs --gate                          PreToolUse 모드 — 답을 기다리는 동안 진행을 거부한다
 *   node frontier-guard.mjs --receipt                       UserPromptSubmit·PostToolUse(AskUserQuestion) 모드 — 사람의 말을 영수증으로 남긴다
 *   node frontier-guard.mjs --refresh                       PostToolUse 모드 — 맵을 움직인 명령 뒤 게이트 스냅샷을 고치고, 문턱을 넘은 웨이브 워커와 맵의 주인에게 넘기는 길을 알린다
 *
 * 마커는 **worktree 별로** 갈라 두고(`lib/state-root.mjs`), 그 안에서 판정되는 것은 **claim 한 주인
 * 세션 하나**다(`guard-core.mjs` 의 `ownership`). 플러그인은 아무 repo 에서나 열린 세션에 붙으므로
 * 머신에 파일 하나로 두면 무관한 저장소의 세션까지 이 맵으로 판정한다.
 *
 * 🚨 훅 모드는 **절대 실패로 죽지 않는다.** 가드가 터지면 막는 것이 아니라 조용히 통과시킨다 —
 * 세션을 못 끝내게 만드는 쪽이 훨씬 나쁜 고장이다.
 */
import { execFile } from 'node:child_process';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import os from 'node:os';
import { promisify } from 'node:util';

import { claimHashOf, claimTokenLine, newClaimToken, provesClaim } from './lib/claim.mjs';
import {
  addReceipt,
  charterGoalOf,
  citesGoal,
  closeProblemOf,
  delegatedAnswerText,
  delegationEndText,
  delegationSpansOf,
  delegationStartText,
  parseDelegatedAnswer,
  quoteProves,
  receiptTextsOf,
  renderDelegationReport,
  spokeSince,
} from './lib/delegation.mjs';
import { CHOOSER_DENIAL, closesEpic, denyCommand, denyWrite, needsGate, PAUSE_DENIAL, pausesGuard } from './lib/gate.mjs';
import { movesMap } from './lib/mod-view.mjs';
import {
  awaitMarker,
  beginWave,
  clearAwaiting,
  countToolUses,
  decide,
  DELEGATED_LABEL,
  delegationCarriedBy,
  HANDOFF_RATIO,
  isDelegatedToMod,
  isWaiting,
  ownership,
  parseWaveArgs,
  pauseMarker,
  pendingBackground,
  pendingWave,
  pickOwned,
  QUESTION_LABEL,
  readTranscriptTail,
  resumeMarker,
  settleWave,
  setWaveQueue,
  stalledSincePush,
  waveCarriedBy,
  waveStateOf,
  withAskHint,
} from './lib/guard-core.mjs';
import { normalizeBdOutput, schemaGaps, shapeMessage, versionOf } from './lib/bd-shape.mjs';
import { contextFileName, readingOf, resolveContext, transcriptCandidates } from './lib/context-reading.mjs';
import { assigneeHandleOf, createOrcaAdapter } from './lib/orca-adapter.mjs';
import { ownerHandoffNotice, ownerHandoffRatio } from './lib/owner-handoff.mjs';
import { BD_TIMEOUT_MS, bdEnvFor, bdReadLine, readMap } from './lib/read-map.mjs';
import { repoKeyOf, repoRootOf, stateRoot } from './lib/state-root.mjs';
import { assigneeOf, claimCommand, closeCommand, timingReport } from './lib/ticket.mjs';
import { looksLikeWorker, workerEntryOf, workerHandoffNotice, workerHandoffRatio } from './lib/worker-handoff.mjs';

const execFileAsync = promisify(execFile);

/** 그 위치가 속한 worktree 의 마커 경로. 훅은 세션의 `cwd` 로 부른다 — 이 프로세스의 cwd 가 아니다. */
const markerPathFor = (cwd) => join(stateRoot(), 'frontier-guard', `${repoKeyOf(repoRootOf(cwd))}.json`);

/** 사람의 말을 남기는 곳. worktree 당 하나고 마커와 따로 둔다 — claim 전에 한 말도, 앞 세션에 한 답도 증거여야 한다. */
const receiptsPathFor = (cwd) => join(stateRoot(), 'frontier-guard', 'receipts', `${repoKeyOf(repoRootOf(cwd))}.json`);

/** 세션이 잰 컨텍스트의 자리. 세션마다 하나 — 주인 세션의 값을 어느 길로 불려도 같이 읽는다(`lib/context-reading.mjs`). */
const contextDir = () => join(stateRoot(), 'frontier-guard', 'context');
const contextPathFor = (sessionId) => {
  const name = contextFileName(sessionId);
  return name ? join(contextDir(), name) : null;
};

/** 이보다 오래된 세션의 기록은 남길 때 치운다 — 끝난 세션의 파일이 쌓이지 않게. */
const CONTEXT_KEEP_MS = 7 * 24 * 60 * 60 * 1000;

/** 위임 보고서의 자리. worktree 가 사라져도 남고, 사람이 맵 id 로 찾을 수 있게 맵 id 를 이름으로 쓴다. */
const reportPathFor = (epic) => join(stateRoot(), 'delegation-reports', `${epic}.md`);

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

const readText = (file) => {
  try {
    return file ? readFileSync(file, 'utf8') : null;
  } catch {
    return null;
  }
};

const writeMarker = (path, body) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(body, null, 2)}\n`);
};

/** bd 조회 로그가 이보다 커지면 비우고 다시 쌓는다 — 지난 기록보다 지금의 실패가 필요하다. */
const BD_LOG_MAX_BYTES = 1024 * 1024;

/** bd 조회 로그를 남긴다. 🚨 판정을 돕는 기록이라 쓰기 실패가 판정을 막지 않는다. */
function logBdRead(read) {
  const line = bdReadLine({ at: new Date().toISOString(), ...read });
  if (!line) return;
  try {
    const file = join(stateRoot(), 'logs', 'bd-read.log');
    mkdirSync(dirname(file), { recursive: true });
    if (existsSync(file) && statSync(file).size > BD_LOG_MAX_BYTES) rmSync(file);
    appendFileSync(file, line);
  } catch {
    // 위 주석대로 삼킨다.
  }
}

/** bd 가 그 worktree 의 DB 를 읽도록 cwd 와 env 를 정한다(`bdEnvFor`). */
const bdPlace = (cwd) => ({ cwd, env: bdEnvFor(process.env, existsSync(join(cwd, '.beads'))) });

/**
 * bd 의 JSON 출력. 실패는 reject 하고, `readMap` 이 «모름» 으로 바꾼다. bd 는 그 worktree 에서 돌아야
 * 그 저장소의 DB 를 찾는다.
 *
 * 🚨 본문이 통째로 실려 오므로 기본 1MB 버퍼로는 맵이 자라면서 조용히 터진다 — 그 실패는 «모름» 으로
 * 떨어져 가드가 말없이 사라지는 꼴이 된다. 시한은 `BD_TIMEOUT_MS` 가 훅 예산에 맞춰 소유한다.
 */
const bdRunner = (cwd) => async (args) => {
  const started = Date.now();
  try {
    const { stdout } = await execFileAsync('bd', [...args, '--json'], {
      ...bdPlace(cwd),
      encoding: 'utf8',
      timeout: BD_TIMEOUT_MS,
      maxBuffer: 64 * 1024 * 1024,
    });
    // 꼴을 못 읽은 출력은 실패다 — 빈 칸을 «없음» 으로 읽으면 판정이 말없이 틀린다(`lib/bd-shape.mjs`).
    const shaped = normalizeBdOutput(args, JSON.parse(stdout));
    if (shaped.gaps) throw Object.assign(new Error(`빠진 칸: ${shaped.gaps.join(', ')}`), { shape: true });
    logBdRead({ args, ms: Date.now() - started });
    return shaped.rows;
  } catch (error) {
    logBdRead({ args, ms: Date.now() - started, error });
    throw error;
  }
};

/**
 * 이 bd 의 schema 를 이 플러그인이 읽는 칸과 대조한다. bd 둘을 부르는 데 0.1초 남짓이라 캐시하지 않는다.
 *
 * @returns {Promise<{version: string | null, gaps: string[] | null, schema: object | null}>} `gaps` 가 `null` 이면 대조 못 함
 */
async function bdShapeOf(cwd) {
  const text = async (args) => (await execFileAsync('bd', args, { ...bdPlace(cwd), encoding: 'utf8', timeout: BD_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 })).stdout;
  const version = versionOf(await text(['version']).catch(() => ''));
  const schema = await text(['schema'])
    .then(JSON.parse)
    .catch(() => null);
  return { version, gaps: schemaGaps(schema), schema };
}

const UNREAD_MAP = { frontier: null, epicOpen: true, epicTitle: null, claimed: null, children: null, delegated: null };

/**
 * 이 세션이 주인인 마커를 찾는다(`pickOwned`). 처음 증명됐으면 주인을 적는다.
 * 🚨 맵의 일은 마커의 worktree 에서 읽는다 — 세션의 cwd 는 맵 DB 가 없는 웨이브 worktree 일 수 있다.
 */
function locateOwned(cwd, sessionId, transcriptPath) {
  const here = markerPathFor(cwd);
  const dir = dirname(here);
  const others = existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => name.endsWith('.json') && join(dir, name) !== here)
        .map((name) => ({ path: join(dir, name), marker: readJson(join(dir, name)) }))
    : [];
  let text;
  const proves = (hash) => provesClaim((text ??= readText(transcriptPath)), hash);
  const found = pickOwned([{ path: here, marker: readJson(here) }, ...others], sessionId, new Date().toISOString(), proves);
  if (!found?.changed) return found;
  const marker = { ...found.marker, session: { id: sessionId, since: found.since } };
  writeMarker(found.path, marker);
  return { ...found, marker };
}

const mapCwdOf = (marker, cwd) => (marker.worktree && existsSync(marker.worktree) ? marker.worktree : cwd);

/** 게이트가 bd 없이 읽는 스냅샷. 대기가 아니라고 적혀 있으면 쓰기를 곧장 통과시키고, 대기라고 적혀 있으면 bd 로 확인한 뒤에 거부한다. */
const gateSnapshotOf = (frontier) => ({ waiting: isWaiting(frontier), questions: frontier.questions });

/**
 * Stop 판정 한 번. 주인 기록·되민 기록·선언 해제까지 여기서 한다 — mod 와 node 훅이 같은 길을 탄다.
 *
 * @param {{session_id?: string, cwd?: string, transcript_path?: string, stop_hook_active?: boolean, hook_event_name?: string, tool_name?: string}} input
 * @param {{tokens: number | null, window: number, at: string} | null} reading mod 가 잰 값. 남긴 뒤 `measure` 가 읽는다 — 없으면 남은 기록이나 트랜스크립트로 잰다
 */
async function judgeStop(input, reading) {
  const cwd = input.cwd || process.cwd();
  const found = locateOwned(cwd, input.session_id, input.transcript_path);
  if (!found) return { block: false };
  recordReading(input.session_id, reading);
  const { path } = found;
  const read = await readMap(found.marker.epic, bdRunner(mapCwdOf(found.marker, cwd)));
  // bd 를 읽는 동안(최대 시한까지) 사람이 일시정지할 수 있다 — 조회 전 마커로 판정하고 다시 쓰면 그 전환이 사라진다.
  const marker = readJson(path) ?? found.marker;
  const transcript = readText(input.transcript_path);
  const toolUses = countToolUses(transcript);
  const background = pendingBackground(transcript, Date.now());
  const verdict = withAskHint(
    decide({
      marker,
      ...measure(input.transcript_path, input.session_id),
      background,
      toolUses,
      ...read,
      stalled: stalledSincePush(input.stop_hook_active === true, marker.lastPushTools, toolUses),
      isStopEvent: isStopEvent(input),
    }),
    transcript
  );
  if (verdict.clear) {
    if (existsSync(path)) rmSync(path);
    return verdict;
  }
  const { reportedWaiting, backgroundNotice, ...rest } = marker;
  // 돌고 있는 묶음이 사라지면 안내 기록도 지운다 — 다음 작업은 다시 알려야 한다.
  const notice = verdict.backgroundNotice ?? (background.length ? backgroundNotice : undefined);
  // 대기가 풀리면 보고 기록을 지운다 — 같은 질문이 다시 대기가 되면 다시 보고해야 한다.
  const stillWaiting = !read.frontier || isWaiting(read.frontier);
  const reported = verdict.reported ?? (stillWaiting ? reportedWaiting : undefined);
  writeMarker(path, {
    ...rest,
    ...(read.frontier ? { gate: gateSnapshotOf(read.frontier) } : {}),
    ...(verdict.block && toolUses !== null ? { lastPushTools: toolUses } : {}),
    ...(reported ? { reportedWaiting: reported } : {}),
    ...(notice ? { backgroundNotice: notice } : {}),
    ...(verdict.waveConsidered ? { waveConsidered: verdict.waveConsidered } : {}),
  });
  return verdict;
}

/** `--name 값` 인자. */
const flagOf = (args, name) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};

/** bd 에 쓴다. 실패는 호출자에게 던진다 — 답이 안 닫혔는데 닫았다고 말하지 않는다. */
const bdWrite = (args) => execFileAsync('bd', args, { ...bdPlace(process.cwd()), encoding: 'utf8', timeout: BD_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 });

const showOf = async (id) => [await bdRunner(process.cwd())(['show', id])].flat()[0];

const refuse = (message) => {
  console.error(`[frontier-guard] ${message}`);
  process.exit(1);
};

/** 맵을 닫기 전 남은 일. 위임 답변이 없는 맵에는 아무것도 묻지 않는다. */
async function closeProblemFor(epic, command, run) {
  const rows = await run(['list', '--parent', epic, '--all', '--limit', '0', '--label', DELEGATED_LABEL]);
  const reportPath = reportPathFor(epic);
  return closeProblemOf({ ids: rows.map((r) => r.id), reportText: readText(reportPath), reportPath, command });
}

const printDenial = (reason) =>
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));

/** PreToolUse 판정. 판정 규칙은 `lib/gate.mjs` 가 소유한다. */
async function gate(input) {
  const cwd = input.cwd || process.cwd();
  const isShell = input.tool_name === 'Bash' || input.tool_name === 'PowerShell';
  const command = isShell ? String(input.tool_input?.command ?? '') : '';
  const pausing = isShell && pausesGuard(command);
  if (isShell && !pausing && !needsGate(command)) return;
  const found = locateOwned(cwd, input.session_id, input.transcript_path);
  if (!found) return;
  if (input.tool_name === 'AskUserQuestion') {
    if (pendingWave(found.marker).length) printDenial(CHOOSER_DENIAL);
    return;
  }
  if (pausing) {
    printDenial(PAUSE_DENIAL);
    return;
  }
  const { marker } = found;
  const inWave = pendingWave(marker).length > 0;
  const write = { filePath: input.tool_input?.file_path ?? input.tool_input?.notebook_path, worktree: marker.worktree, inWave };
  // 도구 호출마다 bd 를 부르지 않는다 — 스냅샷이 대기라고 할 때만 거부 전에 다시 읽는다.
  if (!isShell) {
    if (!marker.gate?.waiting) return;
    if (!denyWrite({ ...write, frontier: { pushable: [], questions: [], blocked: ['스냅샷'] } })) return;
  }
  const mapCwd = mapCwdOf(marker, cwd);
  const run = bdRunner(mapCwd);
  const { frontier, children } = await readMap(marker.epic, run);
  if (!frontier) return;
  if (!isShell) {
    const why = denyWrite({ ...write, frontier });
    if (why) printDenial(why);
    return;
  }
  const receipts = readJson(receiptsPathFor(mapCwd));
  const createdAt = (id) => children?.find((c) => c.id === id)?.created_at ?? null;
  const why = denyCommand({
    command,
    frontier,
    inWave,
    hasReceiptSince: (id) => spokeSince(receipts, createdAt(id)).length > 0,
    closeProblem: closesEpic(command, marker.epic) ? await closeProblemFor(marker.epic, command, run) : null,
  });
  if (why) printDenial(why);
}

/**
 * Stop 이벤트인가.
 *
 * 🚨 이벤트 이름 필드를 믿지 않는다 — 없을 수도 있다. **도구 이벤트에만 `tool_name` 이 실린다**는
 * 것이 더 단단한 표지라, 그것이 있으면 Stop 이 아니다. 배선이 `PostToolUse` 로 잘못 들어갔을 때
 * 파일마다 판정이 터지는 것을 이 한 줄이 막는다(실측).
 */
const isStopEvent = (input) => {
  const name = input?.hook_event_name;
  if (typeof name === 'string') return name === 'Stop';
  return input?.tool_name === undefined;
};

/**
 * 세션이 잰 값을 남긴다. 맵을 선언한 세션만 — mod 는 모든 세션에서 `status` 를 부르므로, 가리지 않으면
 * 맵과 무관한 세션의 파일이 쌓인다. 🚨 판정을 돕는 기록이라 쓰기 실패가 판정을 막지 않는다.
 */
function recordReading(sessionId, reading) {
  const file = contextPathFor(sessionId);
  if (!file || !reading) return;
  try {
    writeMarker(file, reading);
    const cutoff = Date.now() - CONTEXT_KEEP_MS;
    for (const name of readdirSync(contextDir())) {
      const other = join(contextDir(), name);
      if (other !== file && statSync(other).mtimeMs < cutoff) rmSync(other, { force: true });
    }
  } catch {
    // 남기지 못하면 다음 측정에서 다시 남긴다.
  }
}

/**
 * 세션 id 로 트랜스크립트를 찾는다. 모델은 자기 트랜스크립트 경로를 모르므로, `status` 를 인자 없이 불러도
 * 자기 세션을 재게 한다. 못 찾으면 `undefined`.
 */
function transcriptOf(sessionId) {
  const config = process.env.CLAUDE_CONFIG_DIR || join(os.homedir(), '.claude');
  let dirs = [];
  try {
    dirs = readdirSync(join(config, 'projects'));
  } catch {
    return undefined;
  }
  return transcriptCandidates(config, dirs, sessionId).find((file) => existsSync(file));
}

/**
 * 판정이 쓸 컨텍스트 — 세션이 잰 값, 없으면 트랜스크립트(`resolveContext`).
 *
 * 🚨 **못 쟀다는 것을 값이 아니라 `measured` 로 말한다.** 실패를 `{0, 200k}` 로만 돌려주면 판정이
 * 그것을 «0% — 여유» 로 읽는다(`guard-core.mjs` 머리말).
 */
function measure(transcriptPath, sessionId) {
  const file = contextPathFor(sessionId);
  const reading = file ? readJson(file) : null;
  const { usage, model } = readTranscriptTail(readText(transcriptPath));
  return resolveContext({ reading, usage, model });
}

/** 트랜스크립트의 끝에서 이만큼만 읽는다. 기록은 수십 MB 까지 자라고 이 훅은 도구 호출마다 돈다. */
const TAIL_BYTES = 512 * 1024;

function readTail(file) {
  const size = statSync(file).size;
  const length = Math.min(size, TAIL_BYTES);
  const buffer = Buffer.alloc(length);
  const handle = openSync(file, 'r');
  try {
    readSync(handle, buffer, 0, length, size - length);
  } finally {
    closeSync(handle);
  }
  return buffer.toString('utf8');
}

const tellAfterTool = (additionalContext) =>
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext } }));

/** 그 dispatch 를 처음 받은 터미널. 못 읽으면 `null` — 이 세션의 터미널로 때우면 넘겨받은 워커의 보고가 거부된다. */
function assigneeOfDispatch(dispatchId) {
  try {
    return assigneeHandleOf(createOrcaAdapter({ timeoutMs: 5000 }).orca(['orchestration', 'worker-show', '--dispatch', dispatchId]));
  } catch {
    return null;
  }
}

/** 웨이브의 워커 세션이 인계 문턱을 넘었으면 넘기는 길을 도구 결과에 덧붙인다. 알린 비율은 세션별로 남긴다. */
function tellWorker(input) {
  const cwd = input.cwd || process.cwd();
  if (!input.transcript_path || !looksLikeWorker(cwd)) return;
  const name = contextFileName(input.session_id);
  const dir = join(stateRoot(), 'frontier-guard');
  if (!name || !existsSync(dir)) return;
  const markers = readdirSync(dir).filter((file) => file.endsWith('.json')).map((file) => readJson(join(dir, file)));
  const entry = workerEntryOf(markers, cwd);
  if (!entry) return;
  const { usage, model } = readTranscriptTail(readTail(input.transcript_path));
  const file = join(dir, 'worker', name);
  const ratio = workerHandoffRatio(resolveContext({ usage, model }), readJson(file)?.ratio);
  if (ratio === null) return;
  writeMarker(file, { ticket: entry.id, ratio, at: new Date().toISOString() });
  tellAfterTool(workerHandoffNotice({ ticket: entry.id, dispatchId: entry.dispatchId, ratio, terminal: assigneeOfDispatch(entry.dispatchId) ?? undefined }));
}

/**
 * 맵의 주인 세션이 작업 도중 인계 문턱을 넘었으면 넘기라고 도구 결과에 덧붙인다. 알린 비율은 세션별로 남긴다.
 *
 * 🚨 토큰은 트랜스크립트에서 읽고 남은 측정에서는 창만 쓴다. 남은 토큰은 턴이 끝날 때 재는 값이라, 멈추지 않는 턴에서는 낡아 있다.
 */
function tellOwner(input) {
  const name = contextFileName(input.session_id);
  if (!input.transcript_path || !name || !existsSync(join(stateRoot(), 'frontier-guard'))) return;
  const window = readJson(contextPathFor(input.session_id))?.window;
  const reading = window > 0 ? { tokens: null, window } : null;
  let tail = readTranscriptTail(readTail(input.transcript_path));
  // 큰 도구 결과가 끝부분을 다 차지하면 usage 가 잘려 나간다.
  if (!tail.usage) tail = readTranscriptTail(readText(input.transcript_path));
  const file = join(stateRoot(), 'frontier-guard', 'owner', name);
  const ratio = ownerHandoffRatio(resolveContext({ reading, ...tail }), readJson(file)?.ratio);
  if (ratio === null) return;
  const marker = locateOwned(input.cwd || process.cwd(), input.session_id, input.transcript_path)?.marker;
  // 대기 표지는 멈춤을 놓아주는 것이지 일하는 세션을 조용히 두라는 것이 아니다 — 웨이브 알림에 깨어난 세션은 표지를 둔 채 일한다.
  if (!marker || marker.handedOffAt || marker.paused) return;
  writeMarker(file, { epic: marker.epic, ratio, at: new Date().toISOString() });
  const background = pendingBackground(readText(input.transcript_path), Date.now());
  tellAfterTool(ownerHandoffNotice({ epic: marker.epic, ratio, background, inWave: pendingWave(marker).length > 0, awaiting: Boolean(marker.awaiting) }));
}

const readStdin = async () => {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
};

const [command, argument] = process.argv.slice(2);
const MARKER = markerPathFor(process.cwd());

if (command === 'claim') {
  if (!argument) {
    console.error('usage: frontier-guard.mjs claim <epic>');
    process.exit(1);
  }
  // 가드를 걸기 전에 이 bd 를 읽을 수 있는지 본다 — 못 읽는 꼴로 걸면 가드가 말없이 틀리게 민다.
  const shape = await bdShapeOf(process.cwd());
  if (shape.gaps?.length) refuse(shapeMessage(shape));
  // 주인 칸을 비우고 새 토큰의 해시만 남긴다 — 앞 주인은 이 순간 풀리고, 토큰 줄이 이 세션의
  // 트랜스크립트에 남아 다음 Stop 에서 이 세션이 주인이 된다(`ownership`).
  const token = newClaimToken();
  const existing = readJson(MARKER);
  writeMarker(MARKER, {
    epic: argument,
    worktree: repoRootOf(),
    claimedAt: new Date().toISOString(),
    claimHash: claimHashOf(token),
    ...waveCarriedBy(existing, argument),
    ...delegationCarriedBy(existing, argument),
  });
  console.log(`[frontier-guard] ${argument} 를 미는 세션으로 선언했다. 맵이 닫힐 때까지 이 세션의 멈춤만 막는다 — 같은 worktree 의 다른 세션은 판정되지 않는다.`);
  const assignee = assigneeOf(repoRootOf());
  console.log(`[frontier-guard] 티켓 담당자는 이 worktree 이름(${assignee})이다 — 잡기 ${claimCommand('<id>', assignee)} / 닫기 ${closeCommand('<id>', assignee)}`);
  if (shape.gaps === null) console.log(`[frontier-guard] bd ${shape.version ?? '(버전 모름)'} 의 schema 를 못 읽어 출력 꼴을 미리 대조하지 못했다(bd schema 는 1.3.0~). 읽을 때마다 행 단위로 본다.`);
  console.log(`[frontier-guard] 마커: ${MARKER}`);
  console.log(claimTokenLine(token));
} else if (command === 'times') {
  const epic = argument ?? readJson(MARKER)?.epic;
  if (!epic) refuse('usage: times [맵] — 이 worktree 에 선언된 맵이 없다.');
  const rows = await bdRunner(process.cwd())(['list', '--parent', epic, '--all', '--limit', '0']);
  const work = rows.filter((r) => !r.labels?.includes(QUESTION_LABEL));
  console.log(JSON.stringify({ epic, ...timingReport(work, new Date().toISOString()) }, null, 2));
} else if (command === 'epic') {
  // 인계가 새 세션에게 claim 을 시키려고 읽는다. 선언이 없으면 빈 출력이다.
  const marker = readJson(MARKER);
  if (marker?.epic) console.log(marker.epic);
} else if (command === 'wave') {
  // 인계가 새 세션에게 run-use 를 시키려고 읽는다(`--json` 이면 정산이 티켓 행까지). 정산할 워커가 없으면 빈 출력이다.
  const wave = waveStateOf(readJson(MARKER));
  if (wave) console.log(argument === '--json' ? JSON.stringify(wave) : wave.runId);
} else if (command === 'context') {
  const sessionId = process.env.CLAUDE_CODE_SESSION_ID || undefined;
  console.log(JSON.stringify(measure(sessionId ? transcriptOf(sessionId) : undefined, sessionId)));
} else if (command === 'wave-queue') {
  const marker = readJson(MARKER);
  if (!marker?.epic) refuse('이 worktree 에 선언된 맵이 없다 — 대기열은 claim 한 맵 위에서만 둔다.');
  let queue = null;
  try {
    queue = JSON.parse(argument);
  } catch {
    // 아래에서 꼴로 거른다.
  }
  if (!queue?.runId || !Number.isInteger(queue.width) || queue.width < 1 || !Array.isArray(queue.tickets)) refuse('usage: wave-queue \'{"runId", "width", "tickets", "baseBranch", "agent", "model"}\'');
  writeMarker(MARKER, setWaveQueue(marker, queue));
} else if (command === 'move') {
  // 인계가 worktree 를 옮길 때 선언도 따라가야 한다 — 안 옮기면 새 세션이 가드 없이 출발하고 떠난
  // worktree 엔 아무도 안 미는 마커가 남는다.
  if (!argument) {
    console.error('usage: frontier-guard.mjs move <대상 worktree 경로>');
    process.exit(1);
  }
  const to = markerPathFor(argument);
  const marker = readJson(MARKER);
  if (!marker) {
    console.log('[frontier-guard] 이 worktree 에는 옮길 선언이 없다.');
  } else if (to === MARKER) {
    console.log('[frontier-guard] 같은 worktree 다 — 선언은 그대로 둔다. 새 세션이 claim 하면 주인이 된다.');
  } else {
    // 주인은 따라가지 않는다 — 옮긴 곳에서 새 세션이 claim 해야 주인이 선다(`ownership` 의 `claimHash: null`).
    const { session: _owner, ...rest } = marker;
    writeMarker(to, { ...rest, claimHash: null, worktree: repoRootOf(argument), movedAt: new Date().toISOString() });
    rmSync(MARKER);
    console.log(`[frontier-guard] ${marker.epic} 선언을 ${repoRootOf(argument)} 로 옮겼다. 그곳에서 claim 하는 세션이 주인이 된다.`);
  }
} else if (command === 'wave-begin') {
  const marker = readJson(MARKER);
  const wave = parseWaveArgs(process.argv.slice(3));
  if (!marker?.epic) {
    console.error('[frontier-guard] 이 worktree 에 선언된 맵이 없다 — 웨이브는 claim 한 맵 위에서만 연다.');
    process.exit(1);
  }
  if (wave.error) {
    console.error(`[frontier-guard] ${wave.error}`);
    process.exit(1);
  }
  const current = waveStateOf(marker);
  if (current && current.runId !== wave.runId) refuse(`웨이브 ${current.runId} 가 아직 돈다 — 워커는 그 Run 에 더한다.`);
  const twice = wave.tickets.find((t) => current?.tickets.some((r) => r.id === t.id));
  if (twice) refuse(`${twice.id} 는 이미 워커에게 나가 있다 — 정산하기 전에 다시 적지 않는다.`);
  writeMarker(MARKER, beginWave(marker, { ...wave, startedAt: new Date().toISOString() }));
  console.log(`[frontier-guard] 웨이브 ${wave.runId} 에 적었다 — ${wave.tickets.map((t) => t.id).join(', ')}. 정산 전까지 가드는 워커의 보고를 기다리라고 되민다.`);
} else if (command === 'wave-settle') {
  const marker = readJson(MARKER);
  if (!argument || !pendingWave(marker).some((t) => t.id === argument)) {
    console.error(`[frontier-guard] ${argument ?? '(티켓 없음)'} 는 진행 중 웨이브에 없다 — wave-settle <티켓>`);
    process.exit(1);
  }
  const next = settleWave(marker, argument);
  writeMarker(MARKER, next);
  const left = pendingWave(next);
  console.log(
    left.length
      ? `[frontier-guard] ${argument} 를 정산했다. 남은 워커 ${left.length}건(${left.map((t) => t.id).join(', ')}).`
      : `[frontier-guard] ${argument} 를 정산했다. ${waveStateOf(next) ? '도는 워커가 없다 — 남은 대기열을 `wave.mjs fill` 로 띄운다.' : '웨이브가 끝났다 — 평소처럼 다음 티켓을 민다.'}`
  );
} else if (command === 'answer') {
  const args = process.argv.slice(4);
  const quote = flagOf(args, '--quote');
  if (!argument || !quote) refuse('usage: answer <질문> --quote <사람이 친 원문> [--answer <뜻>]');
  const question = await showOf(argument);
  if (!question?.labels?.includes(QUESTION_LABEL)) refuse(`${argument} 는 질문 티켓(${QUESTION_LABEL} 라벨)이 아니다.`);
  if (!quoteProves(readJson(receiptsPathFor(process.cwd())), quote, question.created_at)) {
    refuse(`이 인용은 ${argument} 이후 사람이 친 말에 없다. 사람의 답을 받은 뒤 원문 그대로 인용한다. 부분 인용은 8자 이상이어야 한다 — 짧으면 그 프롬프트 전체를 인용한다.`);
  }
  const meaning = flagOf(args, '--answer');
  await bdWrite(['human', 'respond', argument, '-r', `사용자 원문: ${quote}${meaning ? `\n답: ${meaning}` : ''}`]);
  console.log(`[frontier-guard] ${argument} 를 사람의 답으로 닫았다. 답은 헌장의 「확정된 결정」에 근거까지 옮긴다.`);
} else if (command === 'delegate') {
  const args = process.argv.slice(3);
  const marker = readJson(MARKER);
  if (!marker?.epic) refuse('이 worktree 에 선언된 맵이 없다 — claim 한 맵 위에서만 위임한다.');
  if (args.includes('--off')) {
    const { delegation: _off, ...rest } = marker;
    writeMarker(MARKER, rest);
    await bdWrite(['comments', 'add', marker.epic, delegationEndText()]);
    console.log('[frontier-guard] 위임을 껐다. 이제 질문은 사람의 답을 기다린다.');
  } else {
    const quote = flagOf(args, '--quote');
    if (!quote) refuse('usage: delegate --quote <사람이 친 원문> | delegate --off');
    if (!quoteProves(readJson(receiptsPathFor(process.cwd())), quote, null)) {
      refuse('이 인용은 사람이 친 말에 없다 — 위임은 사람의 말로만 켠다. 부분 인용은 8자 이상이어야 한다.');
    }
    const goal = charterGoalOf((await showOf(marker.epic))?.description);
    if (!goal) refuse(`${marker.epic} 헌장에 Destination·완료 조건이 없다 — 위임이 따를 목표가 없다.`);
    writeMarker(MARKER, { ...marker, delegation: { since: new Date().toISOString(), quote, goalHash: claimHashOf(goal) } });
    await bdWrite(['comments', 'add', marker.epic, delegationStartText(quote)]);
    console.log('[frontier-guard] 위임을 켰다. 질문은 헌장의 Destination·완료 조건을 근거로 delegate-answer 로 답한다 — 근거를 못 대는 질문은 사람 몫으로 남는다. 답할 때마다 표시가 남고, 맵을 닫기 전 delegation-report 가 필요하다.');
  }
} else if (command === 'delegate-answer') {
  const args = process.argv.slice(4);
  const [choice, cite, why] = ['--choice', '--cite', '--why'].map((name) => flagOf(args, name));
  if (!argument || !choice || !cite || !why) refuse('usage: delegate-answer <질문> --choice <고른 것> --cite <헌장 원문> --why <이유>');
  const marker = readJson(MARKER);
  if (!marker?.delegation) refuse('이 맵은 위임 중이 아니다 — 사람의 답을 기다린다.');
  const question = await showOf(argument);
  if (!question?.labels?.includes(QUESTION_LABEL)) refuse(`${argument} 는 질문 티켓(${QUESTION_LABEL} 라벨)이 아니다.`);
  const goal = charterGoalOf((await showOf(marker.epic))?.description);
  if (claimHashOf(goal) !== marker.delegation.goalHash) {
    refuse('헌장의 Destination·완료 조건이 위임을 켠 뒤 바뀌었다 — 위임은 켤 때의 목표를 따른다. 사람에게 확인받아 위임을 다시 켠다.');
  }
  if (!citesGoal(goal, cite)) {
    refuse('--cite 가 헌장의 Destination·완료 조건 원문이 아니다(8자 이상 그대로 인용). 헌장으로 판정되지 않는 질문은 위임 대상이 아니다 — 사람 몫으로 남긴다.');
  }
  await bdWrite(['label', 'add', argument, DELEGATED_LABEL]);
  await bdWrite(['human', 'respond', argument, '-r', delegatedAnswerText({ choice, cite, why })]);
  console.log(`[frontier-guard] ${argument} 를 위임으로 답했다 — ${DELEGATED_LABEL} 표시를 남겼다. 맵을 닫기 전 delegation-report 에 실린다.`);
} else if (command === 'delegation-report') {
  const epic = argument ?? readJson(MARKER)?.epic;
  if (!epic) refuse('usage: delegation-report [맵] — 이 worktree 에 선언된 맵이 없다.');
  const run = bdRunner(process.cwd());
  const map = await showOf(epic);
  const rows = await run(['list', '--parent', epic, '--all', '--limit', '0']);
  const decisions = [];
  for (const q of rows.filter((r) => r.labels?.includes(DELEGATED_LABEL))) {
    const comments = await run(['comments', q.id]);
    const entry = comments.findLast((c) => parseDelegatedAnswer(c.text));
    const parsed = entry ? parseDelegatedAnswer(entry.text) : { choice: '(답 코멘트를 못 읽었다)', cite: '', why: '' };
    const dependents = rows
      .filter((r) => r.dependencies?.some((d) => d.type === 'blocks' && d.depends_on_id === q.id))
      .map((r) => ({ id: r.id, title: r.title, status: r.status, closeReason: r.close_reason }));
    decisions.push({ id: q.id, title: q.title, at: entry?.created_at ?? q.closed_at ?? '', ...parsed, dependents });
  }
  const reportPath = reportPathFor(epic);
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(
    reportPath,
    renderDelegationReport({
      epic,
      title: map?.title ?? epic,
      goal: charterGoalOf(map?.description),
      generatedAt: new Date().toISOString(),
      spans: delegationSpansOf(await run(['comments', epic])),
      decisions,
    })
  );
  console.log(reportPath);
} else if (command === 'hand-over') {
  const marker = readJson(MARKER);
  if (marker?.epic) writeMarker(MARKER, { ...marker, handedOffAt: new Date().toISOString() });
} else if (command === 'wait') {
  const marker = readJson(MARKER);
  if (!marker?.epic) refuse('이 worktree 에 선언된 맵이 없다.');
  const reason = String(argument ?? '').trim();
  if (!reason) refuse('무엇을 기다리는지 한 줄로 준다 — wait "<요지>"');
  writeMarker(MARKER, awaitMarker(marker, new Date().toISOString(), reason));
  console.log(`[frontier-guard] 사람의 답을 기다린다고 적었다(${reason}). 사람이 말하면 지워진다.`);
} else if (command === 'pause' || command === 'resume') {
  const sessionId = flagOf(process.argv.slice(3), '--session');
  // cwd 가 옮겨 간 세션도 자기 맵을 찾는다. 주인이 아직 안 적혔으면 이 worktree 의 마커다.
  const found = sessionId ? locateOwned(process.cwd(), sessionId) : null;
  const path = found?.path ?? MARKER;
  const marker = found?.marker ?? readJson(MARKER);
  if (!marker?.epic) refuse('이 worktree 에 선언된 맵이 없다.');
  if (sessionId && marker.session?.id && marker.session.id !== sessionId) refuse(`${marker.epic} 의 주인은 다른 세션이다 — 그 세션에서 부른다.`);
  writeMarker(path, command === 'pause' ? pauseMarker(marker, new Date().toISOString()) : resumeMarker(marker));
  console.log(`[frontier-guard] ${marker.epic} 의 Stop 되밀기를 ${command === 'pause' ? '일시정지했다. 질문 게이트는 그대로다' : '다시 켰다'}.`);
} else if (command === 'judge') {
  const args = process.argv.slice(3);
  const reading = readingOf(flagOf(args, '--tokens'), flagOf(args, '--window'), new Date().toISOString());
  const verdict = await judgeStop(
    { session_id: flagOf(args, '--session'), cwd: flagOf(args, '--cwd'), transcript_path: flagOf(args, '--transcript'), stop_hook_active: args.includes('--active'), hook_event_name: 'Stop' },
    reading
  );
  console.log(JSON.stringify(verdict));
} else if (command === 'clear') {
  if (existsSync(MARKER)) rmSync(MARKER);
  console.log('[frontier-guard] 선언을 지웠다.');
} else if (command === 'status') {
  // 세션 id 와 트랜스크립트를 주면 훅과 **같은 판정**을 돌려준다 — 훅 모드는 stdin 을 먹어 손으로 못 돌린다.
  const rest = process.argv.slice(3);
  // 🚨 인자 없이 불려도 자기 세션을 본다 — 모델이 SKILL 대로 `status` 만 치면 늘 «계측 불가» 였다.
  // Claude Code 가 Bash 에 싣는 세션 id 로 세션과 트랜스크립트를 찾는다.
  const sessionId = flagOf(rest, '--session') ?? (process.env.CLAUDE_CODE_SESSION_ID || undefined);
  const valued = new Set(['--session', '--tokens', '--window']);
  const transcript =
    rest.find((arg, i) => !arg.startsWith('--') && !valued.has(rest[i - 1])) ?? (sessionId ? transcriptOf(sessionId) : undefined);
  const reading = readingOf(flagOf(rest, '--tokens'), flagOf(rest, '--window'), new Date().toISOString());
  // cwd 가 옮겨 간 세션도 자기 맵을 본다 — 없으면 지금 위치의 마커다.
  const moved = sessionId ? locateOwned(process.cwd(), sessionId, transcript) : null;
  const markerPath = moved?.path ?? MARKER;
  const marker = moved?.marker ?? readJson(MARKER);
  // 자식 행은 출력하지 않는다 — 큰 맵에서 status 가 티켓 본문으로 덮인다.
  const { children: _rows, ...read } = marker?.epic ? await readMap(marker.epic, bdRunner(mapCwdOf(marker, process.cwd()))) : UNREAD_MAP;
  if (marker?.epic) recordReading(sessionId, reading);
  // 잴 근거가 없으면 «안 쟀다» 다 — 0 을 여유로 읽히게 두지 않는다.
  const measured = measure(transcript, sessionId);
  // 세션 id 가 없으면 주인 자리에서 본 판정이다. 있으면 참·거짓, 아무도 주인이 아니면 null(주인 미정).
  let owner;
  if (sessionId) {
    const own = ownership(marker, sessionId, new Date().toISOString(), (hash) => provesClaim(readText(transcript), hash));
    owner = own.owner ? true : marker?.session?.id ? false : null;
  }
  const verdict = decide({
    marker,
    ...measured,
    ...read,
    owner: owner !== false && owner !== null,
    stalled: false,
  });
  const handoff = { ratio: HANDOFF_RATIO };
  // `frontier` 가 null 일 때 bd 를 못 읽은 것인지, 읽었지만 꼴이 다른 것인지 여기서 가른다.
  const { schema, ...bdShape } = await bdShapeOf(mapCwdOf(marker ?? {}, process.cwd()));
  if (bdShape.gaps?.length) bdShape.message = shapeMessage({ ...bdShape, schema });
  console.log(
    JSON.stringify({ markerPath, worktree: marker?.worktree ?? repoRootOf(), marker, owner, ...read, ...measured, handoff, bdShape, verdict }, null, 2)
  );
} else if (command === '--hook') {
  try {
    const input = JSON.parse((await readStdin()) || '{}');
    // mod 가 이 Stop 을 판정했다 — 여기서 또 판정하면 같은 멈춤을 두 번 되민다.
    if (isDelegatedToMod(input)) process.exit(0);
    const verdict = await judgeStop(input, null);
    if (verdict.block) console.log(JSON.stringify({ decision: 'block', reason: verdict.reason }));
  } catch {
    // 가드가 터지면 통과시킨다 — 머리말.
  }
  process.exit(0);
} else if (command === '--gate') {
  try {
    await gate(JSON.parse((await readStdin()) || '{}'));
  } catch {
    // 게이트가 터지면 통과시킨다 — 머리말.
  }
  process.exit(0);
} else if (command === '--receipt') {
  try {
    const input = JSON.parse((await readStdin()) || '{}');
    const cwd = input.cwd || process.cwd();
    const found = locateOwned(cwd, input.session_id, input.transcript_path);
    const said = receiptTextsOf(input);
    if (said.length) {
      const path = receiptsPathFor(found ? mapCwdOf(found.marker, cwd) : cwd);
      const at = new Date().toISOString();
      writeMarker(path, said.reduce((list, text) => addReceipt(list, at, text), readJson(path)));
      if (found?.marker.awaiting) writeMarker(found.path, clearAwaiting(found.marker));
    }
    const questions = found?.marker.gate?.questions ?? [];
    if (questions.length && (said.length || input.tool_name !== 'AskUserQuestion')) {
      const route = found.marker.delegation
        ? '위임 중이다 — 헌장으로 판정되는 질문은 `frontier-guard.mjs delegate-answer` 로 답한다.'
        : '이 말이 그 답이면 원문을 인용해 `frontier-guard.mjs answer <질문> --quote "<원문>"` 로 닫고(선택지로 받은 답은 고른 답 그대로), 답이 아니면 추측으로 닫지 않는다.';
      const hookEventName = input.hook_event_name === 'PostToolUse' ? 'PostToolUse' : 'UserPromptSubmit';
      console.log(JSON.stringify({ hookSpecificOutput: { hookEventName, additionalContext: `맵 ${found.marker.epic} 에 답을 기다리는 질문이 있다(${questions.join(', ')}). ${route}` } }));
    }
  } catch {
    // 영수증을 못 남겼다고 사람의 입력을 막지 않는다.
  }
  process.exit(0);
} else if (command === '--refresh') {
  try {
    const input = JSON.parse((await readStdin()) || '{}');
    // 서브에이전트의 도구 호출도 부모의 세션 id 로 온다. 넘길 것은 부모다.
    if (!input.agent_id) {
      tellWorker(input);
      tellOwner(input);
    }
    if (movesMap(input.tool_input?.command)) {
      const cwd = input.cwd || process.cwd();
      const found = locateOwned(cwd, input.session_id, input.transcript_path);
      if (found) {
        const { frontier } = await readMap(found.marker.epic, bdRunner(mapCwdOf(found.marker, cwd)));
        if (frontier) writeMarker(found.path, { ...readJson(found.path), gate: gateSnapshotOf(frontier) });
      }
    }
  } catch {
    // 스냅샷을 못 고치면 다음 Stop 이 고친다.
  }
  process.exit(0);
} else {
  console.error('usage: node frontier-guard.mjs <claim <epic>|wave-begin <runId> <티켓>=<dispatch>[=<worktreeId>]...|wave-queue <JSON>|wave-settle <티켓>|context|answer <질문> --quote <원문>|delegate --quote <원문>|delegate --off|delegate-answer <질문> --choice <고른 것> --cite <헌장 원문> --why <이유>|delegation-report [맵]|hand-over|wait <요지>|pause|resume|clear|times [맵]|epic|wave|move <경로>|status [--session <id>] [트랜스크립트]|judge|--hook|--gate|--receipt|--refresh>');
  process.exit(1);
}
