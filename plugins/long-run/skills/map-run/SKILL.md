---
name: map-run
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/resolve-skill.mjs" *)
description: "여러 세션에 걸쳐야 끝나는 목표 하나를 실행 맵(bd epic)으로 세우고, 세션을 갈아끼우며(티켓이 여럿이면 병렬 웨이브로) 완료 조건을 검증해 닫을 때까지 민다. 트리거: '이거 오래 걸릴 것 같은데 맵으로 세워줘', '목표 잡고 끝까지 밀어줘', '이 맵 이어서 밀어줘', '/map-run', 닫힌 wayfinder 맵을 실행으로 옮길 때. 완료 조건을 아직 못 쓰면 먼저 /wayfinder, 한 번 넘기기만 하면 long-run:session-handoff 다. 티켓 하나로 끝나는 작업은 맵이 아니다."
---

# Map Run — 목표 하나를 세션 여러 개로 민다

한 세션에 안 들어가는 목표는 **세션을 갈아끼우며** 민다. 스킬은 세션 경계를 못 넘으므로, 세션 밖에 남는 셋이 사슬을 굴린다:

| 층 | 무엇 |
|---|---|
| **계약** | bd epic 본문 (맵 헌장). 세션이 죽어도 DB 에 남는다 |
| **강제** | `long-run` 플러그인의 Stop·PreToolUse hook. 맵이 열린 채 멈추면 되민다 |
| **운반** | `long-run:session-handoff`. 인계 문서 하나로 소유권을 넘긴다 |

이 스킬은 그 셋을 세우고 거둔다.

## 전제

`bd`(beads) 와 `orca` 가 PATH 에 있어야 한다. 없으면 그 사실을 보고하고 멈춘다 — 폴백은 없다.

이 플러그인의 루트는 `${CLAUDE_PLUGIN_ROOT}` 다. 참조 파일의 명령은 `{루트}/scripts/…` 로 적혀 있으니 이 경로를 넣어
부른다 — Bash 환경에는 이 변수가 없다.

## 어디로 가나

지금 상황에 맞는 줄의 파일을 읽고 시작한다. 파일은 `${CLAUDE_PLUGIN_ROOT}/skills/map-run/references/` 에 있고, 그 자리에 닿았을 때만 읽는다.

| 지금 | 읽을 것 |
|---|---|
| **맵 계획** — 맵이 아직 없다. 또는 닫힌 `/wayfinder` 맵을 물려받는다 | `plan.md` → 아래 «선언한다» |
| **이어받기** — 맵이 있고 새 세션이 이어받았다 | 아래 «선언한다» 부터 |
| **웨이브** — 서로 다른 파일을 건드리는 티켓이 둘 이상이다. 또는 도는 웨이브를 이어받았다 | `wave.md` |
| **인계** — 이 세션이 티켓 2건을 닫았거나 컨텍스트가 50% 를 넘었다. 또는 가드가 인계를 지시했다 | `handoff.md` |
| 사람이 주차한 질문에 답했거나, 묻지 말고 진행하라고 맡겼다 | `question.md` |
| 프론티어가 비어 가드가 닫기 전 검증을 지시했다 | `close.md` |
| `status` 가 이상하거나, 가드가 안 되밀거나, `claim` 이 거부된다 | `troubleshooting.md` |

### 완료 조건을 못 쓰면 이 스킬이 아니다

판정은 하나다: **완료 조건을 관측 가능한 문장으로 지금 쓸 수 있는가.** 못 쓰면 남은 것은 작업이 아니라 결정이고, `wayfinder` 가 먼저다.
설치 위치는 이 스킬이 로드될 때 스크립트가 찾아 싣는다:

<wayfinder-skill>
!`node "${CLAUDE_PLUGIN_ROOT}/scripts/resolve-skill.mjs" wayfinder --from mattpocock-skills --install "claude plugin marketplace add mattpocock/skills 후 claude plugin install mattpocock-skills@mattpocock"`
</wayfinder-skill>

위 블록의 `use:` 줄대로 한다 — `use: Read` 면 `path:` 의 파일을 읽어 그 지시를 따르고(모델이 호출할 수 없는 스킬이라 Skill 도구로
부르지 않는다), `MISSING` 이면 `install:` 줄을 알리고 완료 조건을 사용자와 직접 합의한다. 그 맵이 닫히면 `plan.md` 에서 물려받는다.
블록에 결과 대신 명령이 그대로 보이면 그 명령을 먼저 실행해 출력을 쓴다.

🚨 **두 맵을 한 맵으로 합치지 않는다.** `/wayfinder` 는 「세션당 티켓 하나」, 「차팅이 끝나면 정지」가 규약이고 이 플러그인의 Stop hook 은
바로 그 정지를 되민다. 라벨도 갈라 둔다(`long-run:map` ↔ `wayfinder:map`).

## 선언한다

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/frontier-guard.mjs" claim {맵id}
```

가드는 선언한 맵에만 붙는다. claim 을 부른 세션이 그 맵의 **주인**이 되고 앞 주인은 풀린다. 같은 worktree 의 다른 세션은 판정되지
않는다. 선언 직후 `status` 로 판정이 서는지 본다 — 마커와 `frontier` 가 보여야 한다. `frontier` 가 `null` 이거나
`measured: false` 면 `troubleshooting.md` 를 읽는다:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/frontier-guard.mjs" status
```

**웨이브를 매번 돌려 한 세션이 티켓을 여러 건 닫는 맵**은 `claim {맵id} --no-ticket-limit` 으로 선언한다. 코디네이터는 판정만 하므로
「티켓 하나 = 세션의 40~50%」 산수가 성립하지 않는다. 티켓 수 축이 꺼지고 컨텍스트 축만 남는다. 같은 맵을 다시 `claim` 하면
물려받고, `--ticket-limit` 으로만 다시 켠다. 🚨 계측까지 죽으면 남은 축이 없다 — 헌장에 대체 인계 규칙(예: 웨이브 N개마다)을 적어 둔다.

## 민다

`bd ready --parent {맵id} --exclude-label human --exclude-type epic` → `bd update {id} --claim --actor {worktree}` → 작업 → `bd close {id} --actor {worktree} --reason "{관측}"` → **곧장 다음 티켓.**
사이에서 멈추지 않는다. 멈춰도 되는 자리 넷은 헌장에 있다.

**서로 다른 파일을 건드리는 티켓이 둘 이상이면 하나를 잡기 전에 웨이브 계획부터 낸다**(`wave.md`). 파일이 겹치거나 나눌 만큼 크지 않으면
이유를 한 줄 남기고 위 순서대로 한 티켓씩 민다. 🚨 웨이브는 동시 실행 수·티켓 목록·순서를 사용자에게 보이고 승인받은 뒤에 띄운다.

**담당자는 worktree 이름이다.** `{worktree}` 는 `claim` 이 출력한 이름이다. 🚨 닫을 때의 `--actor` 가 담당자와 다르면 bd 가 닫기를
거부한다. 티켓을 놓을 때는 담당자까지 비운다 — `bd update {id} --status open --assignee ""`.

**승인을 물을 때는 표지를 먼저 남긴다.** 바깥 쓰기 승인처럼 사람의 답이 있어야 다음으로 갈 수 있으면, 묻는 응답을 내기 전에 부른다.
가드는 멈춤의 이유를 문장에서 읽지 못해, 표지가 없으면 사람이 답을 치는 동안 세션을 되민다. 표지는 사람이 다음에 말할 때 지워진다:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/frontier-guard.mjs" wait "{무엇을 기다리는지 한 줄}"
```

**백그라운드 작업을 기다릴 때는 감시 도구 없이 그대로 멈춘다.** 끝나면 완료 알림이 세션을 깨운다. 서버처럼 끝나지 않는 작업이면 다음 티켓을 민다.

입력창 위 띠의 ⏸ 는 사람의 것이다. 세션이 `pause` 를 부르면 게이트가 거부한다.

### 갈림길은 묻되, 서지 않는다

목적지·완료 조건을 고쳐 쓰게 되거나 되돌리기 비싼 것을 확정하는 선택(A/B)은 질문 티켓으로 주차하고, 그 답이 있어야 하는 티켓에
의존을 건 뒤 나머지를 민다:

```bash
bd create -t task --parent {맵id} --labels human --title "{A/B 와 각 선택이 완료 조건에 무엇을 바꾸는지}"
bd dep add {그 답을 기다리는 티켓} {질문id}
```

**무엇이 그 답을 기다리는지는 문장이 아니라 `bd dep` 으로 적는다.** 적힌 티켓만 서고 나머지가 앞으로 나온다. 🚨 **의존이 하나도 없는
질문은 맵 전체를 세운다.** 어느 티켓이 무관한지 판정이 안 서면 의존을 걸지 말고 맵을 세운다.

밀 수 있는 티켓이 하나도 안 남으면 가드가 되밀어 **기다리는 질문을 모아 보고하게** 한다. 게이트는 답을 건너뛰는 호출(막힌 티켓의
claim, 밀 것이 없을 때의 쓰기·commit·push, 질문을 직접 닫기)을 거부한다. 답이나 위임을 받으면 `question.md` 를 읽는다.

어느 쪽을 골라도 완료 조건의 참/거짓이 같은 국소 선택(A.1/A.2)은 **묻지 않고 고르고 이유를 `--reason` 에 남긴다.** 판정이 서지 않으면
그것이 갈림길이라는 신호다. 기준은 헌장이 소유한다.

### 새 미지수와 안개

작업 중 새 미지수가 나오면 현재 티켓을 넓히지 말고 형제를 만든다:

```bash
bd create -t task --parent {맵id} --deps discovered-from:{현재id} --title "{발견}"
```

티켓을 닫을 때 **그 답이 안개를 걷었는지** 본다. 「아직 규정 못 한 것」의 한 덩이를 이제 정확히 말할 수 있으면 그 자리에서 티켓으로
만들고 **헌장에서 그 줄을 지운다.** 목적지 밖이었다고 드러나면 티켓을 닫고 「범위 밖」에 한 줄 남긴다.

## 넘기고, 끝낸다

**이 세션이 티켓 2건을 닫았거나 컨텍스트 50% 를 넘기면** 가드가 인계를 지시한다. `handoff.md` 를 읽고 `long-run:session-handoff` 로 넘긴다.
넘길지 사용자에게 묻지 않는다 — 규약이다.

**프론티어가 비면** `close.md` 를 읽고 따른다. 완료 조건은 새 컨텍스트의 서브에이전트 하나가 돌려 판정한다. 일한 세션이 자기 일을
참이라고 읽고 닫지 않는다. 도착하지 않고 맵을 접을 때는 `frontier-guard.mjs clear` 로 선언을 직접 지운다.

## 함정

- **프론티어가 비는 자리를 의심한다.** 측정 티켓이 후속을 안 낳았거나, 안개를 티켓으로 졸업시키지 않았거나, 내가 만든 티켓을 내
  판단으로 보류했거나 — 셋 다 「다 했다」로 잘못 읽힌다. 가드는 검증을 지시할 뿐 검증이 실제로 돌았는지는 못 본다
- **게이트는 샌드박스가 아니다.** 셸 스크립트나 `sed -i` 로 고치는 것은 잡지 못한다. 막혔다고 그쪽으로 돌아가지 않는다
- **가드는 못 멈추게 하는 장치가 아니다.** 되민 뒤 도구를 썼을 때만 다시 민다 — 도구 없이 또 멈추면 놓아준다
- **맵 본문은 절차서가 아니다.** 어느 스킬을 부를지만 적고 절차는 스킬에 남긴다. 요약해 옮기면 새 세션이 스킬을 안 부르고 요약만 따라간다

## Improvement rule

맵을 밀며 발견한 마찰은 소유한 곳에 그 자리에서 반영한다 — 상황별 절차는 «어디로 가나» 의 파일, 헌장 형식은 `assets/map-charter.md`,
판정 축과 되미는 문구는 `scripts/lib/guard-core.mjs`, 게이트 규칙은 `scripts/lib/gate.mjs`, bd 출력 꼴은 `scripts/lib/bd-shape.mjs`,
위임 규칙은 `scripts/lib/delegation.mjs`, 인계 문서 형식은 `long-run:session-handoff` 의 `references/handoff-doc.md`.
절차 자체가 바뀌면 사용자와 합의한 뒤 이 SKILL.md 를 고친다.
