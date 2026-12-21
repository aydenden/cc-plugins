# cc-plugins

[Claude Code](https://code.claude.com/docs)(Anthropic의 AI 코딩 CLI)에 붙이는 플러그인 6종을 모은 마켓플레이스입니다.

## 설치

마켓플레이스를 한 번 등록하고, 쓰고 싶은 플러그인을 골라 설치합니다.

```bash
/plugin marketplace add aydenden/cc-plugins
/plugin install statusline@aydenden-plugins    # 이름만 바꿔 원하는 플러그인을 설치합니다
```

`aydenden-plugins`는 저장소 이름이 아니라 이 마켓플레이스의 이름입니다. `/plugin`을 입력하면 목록에서 골라 설치할 수도 있습니다.

훅을 쓰는 memory-guard·llm-wiki·long-run은 설치한 뒤 `/reload-plugins`를 실행하면 훅까지 적용됩니다. Claude Code를 다시 시작할 필요는 없습니다.

등록하지 않고 하나만 시험해 보려면 저장소를 받아 폴더를 지정합니다.

```bash
git clone https://github.com/aydenden/cc-plugins.git
claude --plugin-dir ./cc-plugins/plugins/statusline
```

## 어떤 플러그인이 있나요

모든 플러그인은 `node`로 돕니다. Claude Code가 node로 돌기 때문에 node는 이미 있습니다. 그 밖에 필요한 것은 표의 마지막 칸에 적었습니다.

| 플러그인 | 하는 일 | 이럴 때 쓰세요 | 더 필요한 것 |
|---|---|---|---|
| [statusline](./plugins/statusline) | 프롬프트 아래에 모델·git·컨텍스트·사용량을 띄웁니다 | 남은 컨텍스트와 사용량을 늘 보고 싶을 때 | Claude Code v2.1.287 이상 · **바로 사용** |
| [memory-guard](./plugins/memory-guard) | 세션마다 읽히는 메모리가 커지고 낡는 것을 막습니다 | 메모리가 잘려서 기억한 내용이 사라질 때 | 없음 · **바로 사용** |
| [llm-wiki](./plugins/llm-wiki) | 조사한 내용을 [Obsidian](https://obsidian.md) 노트 폴더(볼트)에 쌓고 다시 찾습니다 | 조사한 것을 다음 작업에서 다시 쓰고 싶을 때 | Obsidian 볼트 |
| [long-run](./plugins/long-run) | 며칠 걸리는 작업을 세션이 바뀌어도, 여러 워커로 나눠서도 끝까지 밉니다 | 세션이 «다음으로 갈까요?»에서 자꾸 멈출 때 | [bd](https://github.com/steveyegge/beads)(CLI 이슈 트래커), [orca](https://www.onorca.dev/)(Claude 세션을 worktree·터미널 탭으로 띄우는 도구) |
| [wf](./plugins/wf) | 작업 흐름을 설명하면 그에 맞는 워크플로우 플러그인을 설계합니다 | 같은 진행 방식을 매번 처음부터 설명할 때 | `bd`, 플러그인 [long-run](./plugins/long-run)·[plugin-dev](https://github.com/anthropics/claude-plugins-official/tree/main/plugins/plugin-dev)·[beads](https://github.com/steveyegge/beads) |
| [code-map](./plugins/code-map) | 저장소 구조, 변경 범위, 영향 범위, 상태 흐름을 Mermaid 그림 한 장으로 보여 줍니다 | 처음 보는 코드, 큰 PR, 상태 버그를 그림으로 보고 싶을 때 | 없음 · **바로 사용** (npm 패키지 3개는 설치 때 자동으로 깔리고, 없어도 돕니다. `git`·`gh`가 있으면 변경도 읽습니다) |

![statusline이 그린 상태줄 3줄](./docs/images/statusline.png)

statusline이 그린 상태줄입니다. 1줄은 모델·노력 수준·버전, 2줄은 레포·브랜치, 3줄은 컨텍스트와 사용량입니다.

## 플러그인별 안내

각 플러그인의 옵션과 설정은 링크한 README에 있습니다.

### [statusline](./plugins/statusline) · v0.2.0
**프롬프트 아래에 모델·git·컨텍스트·사용량을 띄웁니다.**

설치하면 기본 배치로 바로 그립니다. 쓰던 `statusLine` 설정이 있다면 직접 지워 주세요. 줄과 항목을 바꾸려면 `/sl init`으로 설정 파일을 만듭니다.

- 다시 그릴 때마다 프로세스를 띄우지 않고 이벤트로 값을 받아서, 네트워크 호출이 없습니다
- [ccstatusline](https://github.com/sirmalloc/ccstatusline)을 쓰고 있었다면 `/sl import` 한 번으로 설정을 옮깁니다

### [memory-guard](./plugins/memory-guard) · v0.6.1
**세션 메모리가 커지고 낡는 것을 막습니다.**

설치한 뒤 `/reload-plugins`를 실행하면 그다음부터 알아서 돕니다. 따로 부를 명령은 없습니다.

- Claude Code는 메모리 인덱스를 세션마다 통째로 읽고, 상한(하드캡)을 넘은 뒷부분은 잘라 버립니다. 그래서 인덱스를 상한 가까이 키우는 쓰기는 막습니다
- 메모리를 쓴 직후에는 구조를 경고하고, 하루 한 번 오래된 항목을 점검합니다
- 한도는 바이트로 잽니다. 한글은 UTF-8로 한 글자에 3바이트입니다

### [llm-wiki](./plugins/llm-wiki) · v0.35.0
**[Obsidian](https://obsidian.md) 볼트를 지식 베이스로 씁니다.** 조사한 것을 쌓아 두고, 다음 작업에서 다시 찾고, 쌓인 것끼리 잇습니다.

먼저 환경변수 `WIKI_PATH`(또는 `OBSIDIAN_VAULT_PATH`)에 볼트 경로를 넣고, 볼트 루트에 `SCHEMA.md`를 둡니다. 그다음 `/llm-wiki:capture <url>`로 페이지 하나를 넣어 보세요.

- 볼트의 규칙(frontmatter, 태그, 폴더)은 플러그인이 아니라 볼트의 `SCHEMA.md`가 정합니다. 최소 예시는 플러그인 README에 있습니다
- 검색 인덱스를 만들지 않고 볼트 전체를 Grep으로 찾습니다([이유](#검색-인덱스는-왜-없나요))

### [long-run](./plugins/long-run) · v0.15.1
**여러 세션에 걸치는 작업을 끝까지 밉니다.** 목표를 맵([bd](https://github.com/steveyegge/beads) epic으로 만든 작업 목록)으로 세우고, 맵이 열린 채 멈추려는 세션을 되밀고, 사람의 답이 필요한 질문은 건너뛰지 못하게 막습니다.

`bd`와 `orca`를 먼저 설치합니다. 그다음 "이거 맵으로 세워줘"라고 하거나 `/long-run:map-run`을 부르세요.

![long-run이 상태줄에 띄운 맵 상태](./docs/images/long-run.png)

- 목표는 `bd`에, 인계 내용은 문서에 남아서 세션이 바뀌어도 이어집니다
- 남은 티켓이 0개가 되어도 바로 닫지 않습니다. 맥락이 없는 새 서브에이전트가 완료 조건을 확인한 뒤에 닫습니다
- 티켓이 여럿이면 [orca](https://www.onorca.dev/) worktree 워커로 나눠 동시에 돌리고, 병합과 `bd` 갱신은 한 곳에서만 합니다

### [wf](./plugins/wf) · v0.10.2
**작업 흐름을 설명하면 그에 맞는 워크플로우 플러그인을 설계합니다.**

`/wf:design`을 부르고 평소 일하는 순서를 설명하세요. 시작할 때 필요한 도구가 있는지 먼저 점검합니다.

- 분석 → 화면 촬영 → TDD 구현 → 증거 게시 같은 흐름을 단계로 나누고, 단계 이름은 설명을 듣고 정합니다
- 정의 단계에는 축(그 단계에서 반드시 답해야 할 질문 목록)을 둡니다. 답하지 않은 축이 남아 있으면 `bd close`를 막습니다

### [code-map](./plugins/code-map) · v0.6.0
**코드를 Mermaid 그림 한 장으로 보여 줍니다.** 구조도, 변경 범위, 영향 범위, 상태 흐름 검사 중 질문에 맞는 그림 하나를 그립니다.

"이 저장소 구조 보여줘", "이 PR이 어디를 건드려?", "이 함수 누가 써?"처럼 물어보세요.

- 파일 사이 연결은 스크립트가 tree-sitter로 뽑고, Claude는 무엇을 한 상자로 묶을지만 정합니다. 그래서 그림 속 연결선은 모델이 지어낸 것이 아닙니다
- 30여 개 언어와 Angular·Vue·Svelte 템플릿을 읽습니다
- XState v5 상태 머신을 Java 없이 node로 끝까지 돌려, 규칙을 어기는 가장 짧은 경로를 보여 줍니다

## 세션 중 언제 도나요

플러그인은 세 가지 방식으로 붙습니다. 직접 부르는 커맨드와 스킬, 세션 이벤트에 맞춰 도는 훅, 그리고 Claude Code 안에서 화면을 직접 그리는 [mod](https://code.claude.com/docs/en/plugins/mods/overview)(v2.1.287 이상)입니다. 아래 그림은 세션 하나를 따라가며 각 플러그인이 끼어드는 시점을 표시한 것입니다.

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

wf는 세션 중에 끼어들지 않습니다. wf로 만든 플러그인이 파일을 쓴 직후와 `bd close` 직전에 끼어듭니다.

## 왜 이렇게 만들었나요

### 검색 인덱스는 왜 없나요?

어느 기기에서나 검색 서버나 패키지를 따로 설치하지 않고 돌아야 해서입니다. 키워드 검색(BM25), 벡터 검색, 재순위(rerank)를 합친 검색 엔진을 설계까지 마쳤지만, 구현 직전에 접고 볼트 전체를 Grep으로 찾는 방식을 택했습니다.

나중에 118개 질문으로 다시 평가했습니다. 정답이 검색 결과 몇 번째에 나오는지를 점수로 매기는 MRR(1이면 늘 첫 번째)로 0.955가 나왔습니다. 접은 설계의 0.868, 보정판 0.934보다 높게 나왔습니다. 다만 평가에 쓴 질문 세트가 서로 달라서 소수점까지 비교하지는 않습니다.
→ [평가 기록](./docs/research/2026-08-17-recall-grep-eval.md) · [접은 설계](./docs/plans/archived/2026-07-25-llm-wiki-search-design.md)

### memory-guard는 왜 어떤 것은 막고 어떤 것은 알리기만 하나요?

잘못 울린 알림은 무시하면 되지만, 잘못 막으면 세션이 갇혀 나오지 못합니다. 그래서 크기처럼 상한에 바로 걸리는 것만 막고, 판단이 들어가는 검사는 알림으로 끝냅니다.

### statusline은 왜 `statusLine` 설정이 아니라 mod로 그리나요?

`statusLine` 설정은 다시 그릴 때마다 프로세스를 띄우고, mod는 같은 값을 이벤트로 받습니다. 처음에는 상태줄용으로 보이는 `$.ui.status`를 쓰려 했지만, 직접 띄워 보니 색도 줄바꿈도 안 되는 알림 한 줄이었습니다. 그릴 자리와 각 항목의 값은 작은 mod로 하나씩 실제로 띄워 보고 정했습니다.

접은 설계는 지우지 않고 [`docs/plans/archived/`](./docs/plans/archived/)에 이유와 함께 남겨 둡니다.

## 라이선스

MIT
