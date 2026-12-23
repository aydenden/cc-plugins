# cc-plugins

[Claude Code](https://code.claude.com/docs)(Anthropic의 AI 코딩 CLI)에 붙이는 플러그인 6종을 모은 개인 마켓플레이스.
실행에는 `node`면 된다. 서드파티 패키지는 code-map 만 받는데(npm 3개, 플러그인 설치 때 자동), 그것도 없으면 정규식 추출로 돈다. long-run과 wf만 별도 CLI가 더 필요하다.

## 한눈에

| 플러그인 | 하는 일 | 이럴 때 쓴다 | 필요한 것 |
|---|---|---|---|
| [statusline](./plugins/statusline) | 프롬프트 아래에 모델·git·컨텍스트·사용량을 띄운다 | 남은 컨텍스트와 사용량을 늘 보고 싶을 때 | Claude Code v2.1.287+ |
| [memory-guard](./plugins/memory-guard) | 세션마다 로드되는 메모리가 비대해지고 낡는 것을 막는다 | 메모리가 잘려서 지식이 사라질 때 | 없음 |
| [llm-wiki](./plugins/llm-wiki) | 조사한 내용을 [Obsidian](https://obsidian.md) 노트 폴더(볼트)에 쌓고 다시 찾는다 | 조사한 것을 다음 작업에서 다시 쓰고 싶을 때 | Obsidian 볼트 |
| [long-run](./plugins/long-run) | 며칠 걸리는 작업을 세션이 바뀌어도, 여러 워커로 나눠서도 끝까지 민다 | 세션이 «다음으로 갈까요?»에서 멈출 때 | [bd](https://github.com/steveyegge/beads)(CLI 이슈 트래커), [orca](https://www.onorca.dev/)(Claude 세션을 worktree·터미널 탭으로 띄우는 도구) |
| [wf](./plugins/wf) | 작업 흐름을 설명하면 그에 맞는 워크플로우 플러그인을 설계한다 | 같은 진행 방식을 매번 처음부터 설명할 때 | `bd`, 플러그인 [long-run](./plugins/long-run)·[plugin-dev](https://github.com/anthropics/claude-plugins-official/tree/main/plugins/plugin-dev)·[beads](https://github.com/steveyegge/beads) |
| [code-map](./plugins/code-map) | 저장소 구조·변경·영향 범위·모듈 사이 통합 지점·상태 흐름을 Mermaid 그림 한 장으로 보여 준다 | 처음 보는 코드, 큰 PR, 상태 버그를 글이 아니라 그림으로 보고 싶을 때 | 없음(`git`·`gh` 있으면 변경도 읽음) |

설정 없이 바로 붙는 것은 위의 둘(statusline, memory-guard)이다.

![statusline이 그린 상태줄 3줄](./docs/images/statusline.png)

statusline이 그린 상태줄. 1줄은 모델·노력 수준·버전, 2줄은 레포·브랜치, 3줄은 컨텍스트와 사용량이다.

## 주요 설계 결정

- **설계를 끝낸 검색 엔진을 구현 직전에 버렸다.** 설치 없이 어느 기기에서나 돌아야 해서, BM25 + 벡터 + rerank
  하이브리드 대신 내장 Grep 전수검색으로 갔다. 나중에 118문항으로 다시 평가해 보니 MRR 0.955로, 버린 스택(0.868,
  보정판 0.934)보다 낮지 않았다. 평가셋이 달라 소수점 비교는 하지 않는다.
  → [평가 기록](./docs/research/2026-08-17-recall-grep-eval.md) · [버린 설계](./docs/plans/archived/2026-07-25-llm-wiki-search-design.md)
- **막는 검사와 알리는 검사를 갈랐다.** 크기처럼 하드캡에 직결된 것만 막고, 추론이 들어가는 판정은 알림에 그친다.
  잘못 울린 알림은 무시하면 되지만, 잘못 막으면 세션이 풀 수 없게 갇힌다. → [memory-guard](./plugins/memory-guard)
- **상태줄 자리를 실측으로 정했다.** 상태줄용으로 보이는 `$.ui.status`는 실제로는 색도 줄바꿈도 안 되는
  알림 한 줄이었다. 그릴 자리도, 대응 값이 없어 보이던 위젯도 작은 mod로 하나씩 찍어 보고 정했다. → [statusline](./plugins/statusline)

접은 설계는 지우지 않고 [`docs/plans/archived/`](./docs/plans/archived/)에 이유와 함께 남긴다.

## Claude Code 확장점

플러그인은 Claude Code의 확장점 네 가지에 붙는다.

| 확장점 | 무엇인가 | 쓰는 플러그인 |
|---|---|---|
| 커맨드 | 사용자가 `/이름`으로 부른다 | llm-wiki |
| 스킬 | 작업 맥락이 맞으면 Claude가 읽는 지시문(`SKILL.md`) | llm-wiki · long-run · wf · code-map |
| 설정 훅 | 세션 이벤트(시작, 도구 호출 전후, 멈춤 등)에 셸 명령을 실행한다 | llm-wiki · memory-guard · long-run |
| [mod](https://code.claude.com/docs/en/plugins/mods/overview) | Claude Code 프로세스 안에서 도는 JavaScript 이벤트 핸들러. 화면에 직접 그리고 이벤트를 바꿀 수 있다 | statusline · long-run |

세션 하나가 흐르는 동안 각 플러그인은 서로 다른 시점에 끼어든다.

```mermaid
flowchart LR
  S(["세션 시작"]) --> W(["작업"]) --> F(["메모리·볼트에 쓰기"]) --> P(["멈추려 함"])
  P -- "long-run: 인계 문서" --> N(["다음 세션"])

  S -.- S1["<b>memory-guard</b><br/>하루 한 번 메모리 점검"]
  S -.- S2["<b>llm-wiki</b><br/>볼트 경로 확인"]
  W -.- W1["<b>statusline</b><br/>턴마다 상태줄을 다시 그림"]
  F -.- F1["<b>memory-guard</b><br/>메모리 인덱스에 쓰기 직전<br/>한도를 넘기면 막음<br/>쓴 직후 구조를 경고"]
  F -.- F2["<b>llm-wiki</b><br/>볼트 log.md에 쓴 직후<br/>정비·커밋"]
  P -.- P1["<b>long-run</b><br/>맵이 열려 있으면 되밂"]
```

wf는 세션 안에 끼어들지 않는다. wf가 설계해 만든 플러그인이 같은 방식으로 파일 쓰기 직후와 `bd close` 직전에 끼어든다.

## 플러그인

### [statusline](./plugins/statusline) · v0.2.0
**mod로 그리는 상태줄.** 외부 도구 없이 프롬프트 아래에 모델·git·컨텍스트·사용량을 띄운다.

`statusLine` 설정으로 도는 상태줄은 다시 그릴 때마다 프로세스를 띄운다. mod는 컨텍스트와 사용량을 이벤트로 받아
네트워크 호출이 없다.

- [ccstatusline](https://github.com/sirmalloc/ccstatusline) 설정을 `/sl import` 한 번에 옮긴다

### [memory-guard](./plugins/memory-guard) · v0.6.1
**세션 메모리가 비대해지고 낡는 것을 막는다.** 인덱스를 키우는 쓰기를 막고, 메모리를 쓴 직후 구조를 경고하고, 하루 한 번 점검한다.

메모리는 세션마다 통째로 로드되고, 상한을 넘은 뒷부분은 잘려 그 세션에는 없는 지식이 된다.

- 한도는 Claude Code 의 상한(하드캡)에서 유도하고, 바이트로 잰다(한글은 UTF-8 3바이트)

### [llm-wiki](./plugins/llm-wiki) · v0.35.0
**[Obsidian](https://obsidian.md) 볼트를 지식 베이스로 운영한다.** 조사한 것을 쌓아 두고, 다음 작업에서 다시 찾고, 쌓인 것끼리 잇는다.

검색은 인덱스 없이 Grep 전수검색으로 한다(위 [주요 설계 결정](#주요-설계-결정)).

- 볼트의 규칙은 플러그인이 아니라 볼트 루트의 `SCHEMA.md`가 갖는다

### [long-run](./plugins/long-run) · v0.18.1
**여러 세션에 걸치는 작업을 끝까지 민다.** 목표를 맵([bd](https://github.com/steveyegge/beads)의 epic)으로 세우고, 맵이 열린 채 멈추려는 세션을 되밀고, 사람의 답을 기다리는 질문을 건너뛰지 못하게 막는다.

![long-run이 상태줄에 띄운 맵 상태](./docs/images/long-run.png)

막으려는 멈춤은 «다음으로 갈까요?»로 돌아오기, 컨텍스트가 차서 흐지부지되기, 다음 세션이 어디까지 됐는지 모르기다.
스킬은 한 세션 안에서만 살아서 이것을 못 푼다.

- 목표는 `bd` epic 에, 멈춤 막기는 mod 에, 넘기기는 인계 문서에 둔다 — 모두 세션 밖에 남는다
- 남은 티켓이 0개여도 바로 닫지 않고, 새 컨텍스트의 서브에이전트가 완료 조건을 검증한 뒤에 닫는다
- 티켓이 여럿이면 [orca](https://www.onorca.dev/) worktree 워커로 나눠 돌리고 끝나는 자리마다 다음 티켓을 채우며, 멈추거나 답을 기다리는 워커를 알리고, 병합과 bd 갱신은 코디네이터 한 곳에서만 한다

### [wf](./plugins/wf) · v0.10.2
**작업 흐름을 설명하면 그에 맞는 워크플로우 플러그인을 설계한다.**

분석 → 화면 촬영 → TDD 구현 → 증거 게시 같은 흐름에서 프로젝트에 묶인 부분을 걷어낸 뼈대다. 단계 이름은 `wf:design`이 설명을 듣고 정한다.

- 정의 단계에 「무엇을 정의해야 하는가」의 목록(축)을 두고, 답하지 않은 축이 있으면 `bd close` 를 훅으로 막는다

### [code-map](./plugins/code-map) · v0.6.0
**코드 분석 스킬 하나.** tree-sitter 로 결정적으로 뽑은 import 그래프 위에 Claude 가 의미 단위 그룹을 붙이고, 질문에 맞는 렌즈 하나(구조도·변경·영향 범위·상태 흐름 검사)를 Mermaid 로 그린다.

모델이 그림까지 지어내면 매번 다르게 나오고 맞는지도 모른다. 그래서 엣지·변경 파일·상태 공간은 스크립트가 뽑고,
무엇을 한 상자로 묶을지만 모델이 정한다.

- 언어별 쿼리 파일 없이 tree-sitter 문법 하나로 30여 개 언어와 Angular·Vue·Svelte 템플릿을 읽는다
- 상태 흐름은 XState v5 머신(메시지를 주고받는 여러 개도)을 Java 없이 node BFS 로 검사해 규칙별 최단 반례를 낸다
- 모듈 사이 통합 지점(HTTP·RPC·이벤트·테이블·상태 키)은 import 와 따로 잇고, 확인된 링크와 추정한 링크를 그림에서 가른다

## 설치

```bash
/plugin marketplace add aydenden/cc-plugins   # 등록 후 /plugin 에서 개별 선택
```

플러그인 하나만 바로 써보려면:

```bash
git clone https://github.com/aydenden/cc-plugins.git
claude --plugin-dir ./cc-plugins/plugins/statusline
```

전제 조건과 설정은 각 플러그인 README에 있다.

## 라이선스

MIT
