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

## 어떤 플러그인이 있나요

모든 플러그인은 `node`로 돕니다. Claude Code를 npm으로 설치했다면 node가 이미 있습니다. 네이티브 설치판은 node 없이 돌기 때문에 [Node.js](https://nodejs.org)를 따로 설치해야 합니다. 그 밖에 필요한 것은 표의 마지막 칸에 적었습니다.

| 플러그인 | 하는 일 | 이럴 때 쓰세요 | 더 필요한 것 |
|---|---|---|---|
| [statusline](./plugins/statusline) | 프롬프트 아래에 모델·git·컨텍스트·사용량을 띄웁니다 | 남은 컨텍스트와 사용량을 늘 보고 싶을 때 | Claude Code v2.1.287 이상 · **바로 사용** |
| [memory-guard](./plugins/memory-guard) | 세션마다 읽히는 메모리가 커지고 낡는 것을 막습니다 | 메모리가 잘려서 기억한 내용이 사라질 때 | 없음 · **바로 사용** |
| [llm-wiki](./plugins/llm-wiki) | 조사한 내용을 [Obsidian](https://obsidian.md) 노트 폴더(볼트)에 쌓고 다시 찾습니다 | 조사한 것을 다음 작업에서 다시 쓰고 싶을 때 | Obsidian 볼트와 루트의 `SCHEMA.md` |
| [long-run](./plugins/long-run) | 며칠 걸리는 작업을 세션이 바뀌어도, 여러 워커로 나눠서도 끝까지 밉니다 | 세션이 «다음으로 갈까요?»에서 자꾸 멈출 때 | [bd](https://github.com/steveyegge/beads)(CLI 이슈 트래커), [orca](https://www.onorca.dev/)(Claude 세션을 worktree·터미널 탭으로 띄우는 도구) |
| [wf](./plugins/wf) | 작업 흐름을 설명하면 그에 맞는 워크플로우 플러그인을 설계합니다 | 같은 진행 방식을 매번 처음부터 설명할 때 | `bd`, 플러그인 [long-run](./plugins/long-run)·[plugin-dev](https://github.com/anthropics/claude-plugins-official/tree/main/plugins/plugin-dev)·[beads](https://github.com/steveyegge/beads) |
| [code-map](./plugins/code-map) | 저장소 구조, 변경 범위, 영향 범위, 순환 의존, 상태 흐름을 Mermaid 그림 한 장으로 보여 줍니다 | 처음 보는 코드, 큰 PR, 상태 버그를 그림으로 보고 싶을 때 | 없음 · **바로 사용** |

설치한 뒤 처음 할 일과 설정은 표에 링크한 각 플러그인의 README에 있습니다.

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

## 라이선스

MIT
