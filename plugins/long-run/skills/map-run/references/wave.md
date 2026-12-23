# 병렬 웨이브 — 코디네이터 절차

SKILL.md 4a 에서 웨이브를 쓰기로 했을 때 읽는다. 명령의 `{루트}` 는 SKILL.md 가 알려 준 플러그인 루트다 —
Bash 환경에는 `CLAUDE_PLUGIN_ROOT` 가 없으므로 경로를 그대로 붙여 부른다.

워커가 받는 지시는 이 파일이 아니라 `scripts/lib/wave-plan.mjs` 의 `specOf` 가 만든다. 이 파일은 코디네이터 몫이다.

## 계획과 승인

`bd ready` 에 **서로 다른 파일을 건드리는 티켓이 둘 이상**일 때만 웨이브를 쓴다. 같은 파일을 건드리는 티켓은
병합에서 충돌하므로 같은 웨이브에 넣지 않는다.

🚨 **웨이브 폭·티켓 목록은 계획을 사용자에게 보이고 승인받은 뒤에 실행한다.** 팬아웃은 명시 승인 사항이다.
`--dry-run` 은 orca 를 부르지 않고 승인에 보일 계획(JSON)만 낸다:

```bash
node "{루트}/scripts/wave.mjs" start {티켓}... --dry-run
```

계획의 `estimatedMinutes` 는 티켓의 `--estimate` 다. 비어 있으면 승인을 묻기 전에 `frontier-guard.mjs times` 의 실측으로 채운다.
다른 담당자가 잡은 티켓이 섞이면 여기서 거부된다.

## 기동

승인받으면 같은 명령에서 `--dry-run` 만 뺀다. `start` 는 티켓마다 ① base 안에 하위 worktree
`wave-{티켓}` 를 orca 로 만들고(`.git/info/exclude` 에 그 폴더를 적어 base 의 git 이 가린다) ② 티켓을
`wave-{티켓}` 이름으로 claim 한 뒤 워커를 띄우며 ③ 이 worktree 의 가드 마커에 `wave-begin` 으로 웨이브를 적는다. 정산 안 된 웨이브가 있으면
가드가 보고를 기다리라고 되민다. 워커 일부만 떴으면 결과 JSON 의 `started`·`failed` 를 본다 — 재시도하지
않는다(같은 티켓에 워커 둘을 띄우면 안 된다). `failed.release` 가 있으면 그 티켓은 claim 된 채다 — 반쯤 뜬 워커를
정리한 뒤 그 명령으로 놓는다. **워커는 bd 를 쓰지 않는다** — 하위 worktree 에는 맵 DB 가
없어, 티켓 본문과 완료 조건이 spec 에 실려 간다. bd 는 코디네이터만 만진다.

**코드만 고치는 티켓은 Code Mode 워커로 띄울 수 있다.** 티켓에 `long-run:code-mode` 라벨을 달면
(`bd label add {티켓} long-run:code-mode`) `start` 가 그 워커만 orca `--agent` 기동 대신 worktree 와 Code
Mode claude 터미널을 직접 띄워 넘긴다. 같은 웨이브에 일반 워커와 섞어도 되고, 정산은 똑같다. 판단 기준:

- 단다 — 조사·수정·테스트를 같은 패턴으로 여러 파일에 되풀이하는 기계적인 티켓. 도구 왕복이 스크립트 하나로 묶여 빨라진다
- 달지 않는다 — 화면 대조·브라우저 검증·증거 촬영처럼 결과를 보고 판단해야 하는 티켓, 그리고 `--agent` 를
  claude 가 아닌 것으로 줄 웨이브(계획에서 거부된다)

Code Mode 는 실험 기능이고 세션이 뜰 때만 정해진다. 맵 세션 자신이 다음 티켓을 Code Mode 로 하고 싶으면
웨이브가 아니라 `long-run:session-handoff` 의 `--code-mode` 로 넘긴다.

## 대기

foreground sleep 이 아니라 우편함 대기다:

```bash
orca orchestration check --run {runId} --wait --types "worker_done,escalation,question" --timeout-ms 540000 --json
```

🚨 Bash 도구는 foreground 호출을 최대 600000ms 에 죽인다 — 이 호출의 Bash `timeout` 을 600000 으로 준다(기본
120000 이면 대기가 2분에 끊긴다). 워커의 `worker_done`·질문·에스컬레이션이 여기로 온다. `runId` 는 `start`
결과에 있다. 받아 간 배치는 그 자리에서 처리됨으로 표시되어 다음 대기는 새 메시지를 받는다(orca 1.4.261 `check --help` —
`--ack` 는 표시하지 않는 구 orca 용이다). 그래서 받은 배치는 버리지 말고 그 턴에 처리한다. `--types` 에 없는
이름(예: `ask`)은 `invalid_argument` 로 거부된다. 타임아웃이면 다시 부른다.

## 정산

티켓 하나씩이다. 먼저 판정만 받는다:

```bash
node "{루트}/scripts/wave.mjs" settle {티켓}
```

| 판정 | 뜻 | 다음 |
|---|---|---|
| `merge` | 워커 커밋이 base 에 깨끗이 합쳐진다 | 결과의 `worktreePath` 에서 테스트 등 검증을 돌린다. 통과면 `--apply`, 떨어지면 `--apply --park` |
| `conflict` | 시험 병합이 충돌한다. base 는 되돌려져 있다 | 아래 «충돌» 대로 푼다. `--apply` 해도 아무것도 안 바뀐다 |
| `park` | 워커 실패·커밋 없음·코디네이터가 떨어뜨림 | `--apply` 로 release 하고 마커에서 뺀다(worktree·브랜치는 남는다). 다시 시킬 티켓이면 결과의 `release` 명령으로 놓는다 |
| `wait` | 워커가 아직 `worker_done` 을 안 보냈다 | 대기로 돌아간다 |
| `refuse` | dispatch 불일치, 브랜치·worktree 를 못 읽음, base 쪽 문제로 병합 불가 | `next` 가 있으면 그대로 하고, 없으면 `reason` 을 보고 손으로 확인한다. `--apply` 해도 아무것도 안 바뀐다 |

`merge` 의 `--apply` 는 base 병합 → release → worktree rm → 병합된 브랜치 삭제 → `wave-settle` 까지 한다
(병합 메시지는 `--message` 나 `--message-file` 로 준다). 손으로 `git merge` 하지 않는다 — 정리와 마커가 빠진다.
병합 뒤 정리 단계가 실패해도 웨이브에서는 빼고, 실패한 단계마다 `{step, cause, message, next}` 를
결과의 `cleanupFailed` 에 적어 exit 1 로 끝난다 — 그 단계만 `next` 대로 마무리한다(정산을 다시 부르지 않는다).

**합치지 못하면** 결과에 네 칸이 실린다: `cause`(`conflict`·`untracked-files`·`local-changes`·`commit-rejected`·
`merge-in-progress`·`unknown`), `files`, `git`(git 원문), `next`(다음 행동). 판단은 `git` 원문으로 하고 `next` 를 따른다.

base 에 커밋 안 된 추적 파일 변경이 있으면 정산이 죽으므로 먼저 커밋하거나 치운다.

스크립트는 우편함을 소비하지 않는다 — **그 뒤는 코디네이터 몫이다**: 해당 워커의 우편함 메시지를 ack 하고,
결과의 `close` 명령(`bd close {티켓} --actor wave-{티켓} --reason "{검증 수치}"`)으로 닫는다. 🚨 담당자가 워커 worktree 라 `--actor` 를
빼면 bd 가 거부한다. reason 에는 워커의 보고가 아니라 코디네이터가 돌린 검증의 관측을 적는다. `time` 은 예상과 지금까지 걸린 분이다.

### 충돌

**어느 쪽을 살려도 완료 조건이 같으면 코디네이터가 푼다.** base 가 아니라 워커 worktree 에서 base 를 워커 브랜치로 합쳐
양쪽 의도를 살리고 커밋한 뒤, 그곳에서 검증하고 `settle` 을 다시 부른다. 명령은 결과의 `next` 에 있다.

**고르는 쪽에 따라 완료 조건이 바뀌면** 풀지 않고 SKILL.md 4단계의 갈림길처럼 주차한다 — `settle {티켓} --apply --park` 로
워커 브랜치를 남기고 질문을 티켓으로 세운 뒤, 그 답을 기다리는 티켓에 `bd dep` 을 건다:

```bash
bd create -t task --parent {맵id} --labels human --title "{티켓} 워커 브랜치가 base 와 충돌 — {어느 쪽을 살릴지와 각 선택이 완료 조건에 무엇을 바꾸는지}"
bd dep add {그 답을 기다리는 티켓} {질문id}
```

## 웨이브 도중 인계

컨텍스트가 차면 **웨이브를 정산하지 않고 넘긴다** — `long-run:session-handoff` 의 run-use 절
(정산 안 된 웨이브가 있을 때 새 세션의 첫 단계)을 따른다. 여기에 옮겨 적지 않는다.
