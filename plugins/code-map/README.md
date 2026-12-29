# code-map

**코드를 Mermaid 그림 한 장으로 보여 줍니다.** 저장소 구조, 변경 범위, 영향 범위, 순환 의존, 상태 흐름 가운데 질문에 맞는 그림 하나를 그립니다.

그림 속 연결선은 스크립트가 코드 파서 [tree-sitter](https://tree-sitter.github.io/)로 코드에서 직접 뽑고, Claude는 파일을 어떤 상자로 묶고 상자 이름을 무엇으로 할지만 정합니다. 화살표를 모델이 지어내는 일은 없습니다.

상태 흐름은 [XState](https://stately.ai/docs/xstate) v5 상태 머신을 Java 없이 node로 끝까지 돌려, 규칙을 어기는 가장 짧은 경로를 찾습니다.

```mermaid
flowchart LR
  repo["저장소"] -->|tree-sitter로 읽기| facts["파일 사이 연결<br/>(스크립트 · 매번 같은 결과)"]
  facts --> groups["상자로 묶기<br/>(Claude · model.json)"]
  groups --> map["질문에 맞는 그림 한 장"]
```

## 설치

```bash
/plugin marketplace add aydenden/cc-plugins
/plugin install code-map@aydenden-plugins
```

필요한 npm 패키지 3개(web-tree-sitter·tree-sitter-wasm·xstate)는 Claude Code가 설치할 때 자동으로 깝니다. tree-sitter 설치가 빠지면 정규식으로 대신 읽습니다. 멈추지는 않지만 정확도가 떨어집니다. 상태 흐름 검사는 xstate가 있어야 돌고, 없으면 플러그인을 다시 설치하라고 알립니다.

`git`이 있으면 `.gitignore`를 따르고 변경 파일을 읽습니다. 아래 도구는 있을 때만 씁니다.

| 도구 | 있으면 |
|---|---|
| `gh` | 로컬에 없는 PR을 번호로 읽습니다. 로컬 브랜치끼리 비교는 `git`만으로 됩니다 |
| `codegraph` | 함수 호출 수준의 답(누가 이 함수를 부르나)을 거기서 받으라고 안내합니다 |
| `fizz` (FizzBee) | 상태 검사가 너무 커지면 FizzBee로 옮기자고 제안합니다 |

## 처음 해 볼 것

분석할 저장소에서 Claude에게 이렇게 물어보세요.

> 이 저장소 구조 보여줘

`/code-map`으로 불러도 됩니다. 첫 실행에서는 Claude가 저장소를 훑어보고 파일을 어떤 상자로 묶을지 먼저 정합니다. 이 묶음은 캐시 폴더의 `model.json`에 저장되어 다음 실행부터 다시 쓰이므로, 오래 걸리는 것은 첫 실행뿐입니다.

아래는 [excalidraw](https://github.com/excalidraw/excalidraw) 저장소에 실제로 돌린 결과입니다. 상자 안 숫자는 파일 수입니다. 회색 상자(Common)는 모두가 가져다 쓰는 공용 코드라 화살표를 생략했습니다.

```mermaid
flowchart LR
%% code-map@0.6.0 map | HEAD 9743fa5 | graph 2026-12-21T17:07:58.001Z | at 2026-12-21T17:08:21.124Z
  subgraph sys_root["Excalidraw"]
    g_app["Web app (48)"]
    g_editor["Editor (415)"]
    g_element["Elements (73)"]
    g_draw["Drawing (28)"]
    g_math["Geometry (20)"]
    g_utils["Export utils (3)"]
    g_common["Common (21)"]
  end
  x_user(["User"])
  x_react{{"React"}}
  g_app --> g_editor
  g_app --> g_element
  g_app --> g_math
  g_element --> g_math
  g_element --> g_draw
  g_editor --> g_element
  g_editor --> g_math
  g_editor --> g_draw
  g_draw --> g_math
  g_utils --> g_editor
  g_utils --> g_element
  g_app --> x_react
  g_editor --> x_react
  x_user -->|browser| g_app
  classDef changed fill:#fff3bf,stroke:#f08c00,stroke-width:2px
  classDef added fill:#d3f9d8,stroke:#2f9e44,stroke-width:2px
  classDef quiet fill:#f1f3f5,stroke:#adb5bd,color:#868e96
  class g_common quiet
```

터미널은 Mermaid를 그림으로 그리지 못해서, Claude Code 세션 안에서는 같은 내용을 폴더별 글 목록으로 답합니다. 그림으로 보고 싶으면 아티팩트로 띄워 달라고 하거나, 출력을 PR 본문이나 GitHub 문서처럼 Mermaid가 그려지는 곳에 붙이세요.

## 이런 질문에 씁니다

| 이렇게 물으면 | 이런 그림이 나옵니다 |
|---|---|
| "이 저장소 구조 보여줘" | 위와 같은 상자 그림. "Editor 안을 보여줘"처럼 상자 하나를 골라 그 안만 다시 그리게 할 수 있습니다 |
| "이 PR이 어디를 건드려?" | 같은 상자 그림에서 바뀐 상자를 색칠하고 늘어난 줄·지운 줄 수를 적습니다. 이 변경으로 새로 생긴 화살표는 굵은 초록 선(`new`), 사라진 화살표는 빨간 점선(`gone`)입니다. PR 번호, 커밋 범위, 아직 커밋하지 않은 변경 모두 됩니다 |
| "이 파일 바꾸면 어디가 영향받아?", "이 함수 누가 써?" | 그 파일을 쓰는 파일들, 함수를 선언한 곳과 쓰는 곳, 두 파일을 잇는 가장 짧은 경로, 가장 많이 쓰이는 파일 |
| "이 파일 고치려면 또 뭘 봐야 해?" | import로 가깝게 이어진 파일을 가까운 순서대로 10개 뽑고, 각각 어떤 import로 이어지는지 함께 적습니다. 같은 파일을 함께 쓰는 이웃처럼 영향 범위 그림에는 없는 파일도 나옵니다 |
| "순환 의존 있어?", "어디를 끊어야 해?" | 서로 물고 물리는 파일이나 상자의 묶음을 큰 것부터 보여 줍니다. 묶음마다 끊을 만한 import를 최대 5개 고르고, 그 import가 어떤 길로 되돌아오는지 함께 적습니다 |
| "결제 흐름에 막다른 상태 있어?", "언제든 취소할 수 있어?" | Claude가 코드를 읽어 흐름을 상태 머신으로 옮기고, 지켜야 할 규칙은 사용자에게 묻습니다. 끝까지 돌려 본 뒤 규칙을 어기는 가장 짧은 경로를 상태도로 보여 줍니다(머신이 여럿이면 주고받는 순서도도 함께) |

## 알아 둘 점

- **상자 묶음은 Claude가 정합니다.** 화살표는 같은 코드라면 매번 같지만, 상자를 어떻게 나누고 무엇이라 부를지는 Claude의 판단입니다. 묶음이 마음에 들지 않으면 고쳐 달라고 하면 됩니다.
- **화살표는 "가져다 쓴다"는 관계입니다.** 미들웨어 실행 순서 등은 그림에 드러나지 않아서, 그런 질문에는 코드를 직접 읽어 답합니다. 프런트 호출과 서버 라우트, 이벤트 발행과 구독처럼 import 없이 이어지는 연결은 스크립트가 따로 찾아 잇습니다. 영향 범위 그림에서 코드에 주소나 이벤트 이름이 그대로 적혀 있어 확인된 연결은 굵은 선, 프레임워크 규약으로 추정한 연결은 점선으로 구분합니다. 주소나 키가 다른 파일의 상수나 함수에 있어도 따라가 잇고, 끝내 풀지 못한 곳은 이유와 함께 남깁니다.
- **모르는 상태 라이브러리는 Claude가 규칙을 써서 읽습니다.** 상태를 쓰는 곳과 읽는 곳을 키로 잇는 연결은 TanStack Query, SWR, Redux·NgRx, Apollo·urql을 기본으로 읽습니다. 질문이 다른 라이브러리에 걸리면 Claude가 그 문서를 읽고 규칙을 JSON으로 적습니다. 형식과 예제를 검사하고 실제 코드에서 생긴 연결의 표본까지 확인한 뒤에 씁니다. 이렇게 찾은 연결은 라벨 끝에 `*`가 붙습니다. Jotai의 atom이나 Zustand의 store처럼 글자 키가 없는 상태는 잇지 않고, 그 선언을 import하는 파일로 보여 줍니다.
- **Spring, ASP.NET, NestJS는 주입받는 쪽까지 영향 범위에 나옵니다.** 인터페이스 뒤의 구현을 바꾸면 그 구현을 주입받는 파일이 함께 보입니다. 구현이 여럿이면 모두 후보로 표시하고, 찾지 못하면 "없음"이 아니라 "찾지 못함"으로 알립니다. Spring과 ASP.NET은 인터페이스가 외부 패키지에 있어도 저장소에서 등록한 구현이면 잇습니다. NestJS는 `useClass`, `useExisting`, `useFactory`로 등록한 구현까지 따라갑니다. Kotlin으로 쓴 Spring은 아직 읽지 못합니다.
- **파일을 옮기기만 한 변경에는 `new`도 `gone`도 붙지 않습니다.** 이름이 바뀐 파일은 같은 파일로 보고, 두 상자를 잇는 import가 처음 생기거나 모두 없어졌을 때만 표시합니다. PR의 커밋이 로컬에 없으면 의존은 비교하지 못하고, 받아 올 `git fetch` 명령을 알려 줍니다.
- **다음에 볼 파일도 추천입니다.** 공개 저장소 다섯 곳과 이 저장소의 과거 커밋으로 재 보니, 함께 고친 파일의 절반쯤(52%)이 앞 10개 안에 있었습니다. import로 이어지지 않은 파일은 나오지 않습니다.
- **끊을 후보는 추천이지 정답이 아닙니다.** 묶음 안에서 흐름을 거스르는 import를 어림해 고르므로 가장 적은 수라는 보장은 없습니다. 큰 순환은 5개로 다 풀리지 않아서 후보가 모두 몇 개인지, 끊은 뒤에도 몇 개가 순환에 남는지 같이 알려 줍니다. 타입으로만 쓰는 import도 의존으로 세기 때문에 실행할 때는 문제가 없는 순환도 나옵니다.
- **상태 검사에서 통과는 증명이 아닙니다.** "이 모델과 이 조건에서는 규칙을 어기는 경로가 없었다"는 보고일 뿐입니다. 검사 범위의 상한에 닿아 끝까지 보지 못하면 결과에 그렇게 적습니다.
- **"언제든 끝낼 수 있다"도 검사합니다.** 목표 상태를 정해 두면 거기로 갈 길이 끊긴 상태를 찾습니다. 다른 부분이 계속 움직여서 막다른 상태로 보이지 않는 경우도 잡습니다. 길이 남아 있는지만 보므로, 실제로 꼭 그 길로 간다는 보장은 아닙니다.

분석 결과는 `~/.claude/code-map/cache/`에 쌓이고, 분석하는 저장소에는 아무것도 쓰지 않습니다. 합계가 2GB(`CODE_MAP_CACHE_MAX`로 변경)를 넘으면 오래 쓰지 않은 저장소부터 지웁니다. Claude가 쓴 라이브러리 규칙은 `~/.claude/code-map/packs/`에 따로 두어 지워지지 않고, 이 컴퓨터의 모든 저장소에 쓰입니다. 저장소 안에 든 규칙 파일은 읽지 않습니다. 모든 결과의 첫 줄에는 어느 명령과 커밋에서 나온 결과인지 적힙니다. 위 그림 코드의 `%%` 줄인데, 그림으로 그리면 보이지 않습니다.

## 옵션

옵션과 기본값은 이 문서에 옮겨 적지 않습니다. Claude에게 "code-map 옵션 보여줘"라고 하면 도움말을 꺼내 줍니다. 직접 보려면 플러그인 폴더에서 `node scripts/code-map.mjs --help`(명령 하나는 `<명령> --help`)를 실행합니다. 도움말에 없는 옵션은 오류로 멈춥니다.

## 하지 않는 것

- 클릭으로 상자를 열고 닫는 대화형 뷰어는 만들지 않습니다. [atlas](https://github.com/papapitufo/atlas)가 이미 합니다.
- 완전한 함수 호출 그래프는 그리지 않습니다. 필요하면 codegraph에 맡깁니다.
- XState의 history 상태, invoke·spawn으로 띄운 자식 액터, `sendParent`는 다루지 않습니다. 머신끼리 주고받는 메시지는 `sendTo`로 씁니다.
- FizzBee 출력을 Mermaid로 바꾸지 않습니다. 출력 JSON의 키 이름을 실제로 확인하지 못했습니다.

## 왜 이렇게 만들었나요

**그림을 한 번에 한 장만 그리는 이유는 무엇인가요?**
코드 그래프를 AI 에이전트에게 줬을 때 효과는 "어디를 봐야 하나"를 좁혀 주는 데서 나왔습니다. 그래프를 통째로 붙이거나 그림만 주면 오히려 결과가 나빠졌다는 연구가 있습니다(RepoGraph, SeeRepo). 질문 하나에 맞춘 작은 그림만 그리는 것은 이 때문입니다. 화살표가 너무 많으면 여러 장을 한꺼번에 그리지 않고, 가장 붐비는 상자부터 따로 그리는 명령을 제안합니다.

**언어마다 파서를 따로 두지 않나요?**
tree-sitter 문법 하나로 30여 개 언어를 읽습니다. 언어별 쿼리 파일을 관리하지 않고, 노드 이름 관례와 작은 예외 표로 import와 선언을 찾습니다. Angular·Vue·Svelte·Astro·Razor 템플릿도 같은 방식으로 읽습니다. 무엇을 놓치는지는 `skills/code-map/references/model-schema.md`의 표에 언어별로 적었습니다.

**상태 검사는 왜 TLA+가 아니라 XState인가요?**
TLA+ 검사기(TLC)를 쓰려면 Java가 필요합니다. 여기서는 이벤트 하나가 상태를 어떻게 바꾸는지를 XState v5에 맡기고, 가능한 상태를 node로 한 단계씩 넓혀 가며 전부 확인해, 규칙마다 가장 짧은 반례를 Java 없이 얻습니다. 상태가 상한을 넘을 만큼 큰 모델은 FizzBee로 옮기라고 안내합니다.

**라이브러리 규칙을 왜 코드가 아니라 JSON으로 쓰나요?**
모델이 추출 코드를 쓰면 저장소마다 결과가 달라지고, 생성된 코드를 실행해야 합니다. 규칙을 데이터로 두면 형식을 검사할 수 있고, 같은 규칙에서는 늘 같은 연결이 나옵니다. 키를 상수나 함수까지 따라가는 일은 스크립트가 그대로 맡습니다.

**PR 파일 목록을 왜 `gh pr view`로 읽지 않나요?**
`gh pr view --json files`는 100개에서 잘립니다. REST API를 페이지로 나눠 받아 3,000개까지 읽고, 로컬에 저장소가 있으면 한도가 없는 `git diff`를 먼저 씁니다.

**두 번째 실행은 왜 빠른가요?**
파일마다 뽑은 결과를 git의 파일 해시로 저장해 두고, 내용이 그대로인 파일은 다시 읽지 않습니다. 측정한 10개 저장소에서 처음 분석하는 시간은 0.1.0 버전의 17~35%, 내용이 그대로일 때는 3~16%였습니다.

## 개발

저장소 루트에서 실행합니다.

```bash
(cd plugins/code-map && npm ci --ignore-scripts)   # 로컬에서는 자동 설치가 돌지 않습니다
node --test "plugins/code-map/scripts/test/*.test.mjs"
```

판단하는 코드(`scripts/lib/`)는 파일시스템을 만지지 않습니다. 파일 읽기·쓰기는 `scripts/code-map.mjs`와 어댑터(`cache.mjs`·`grammars.mjs`·`machine.mjs`·`channels.mjs`·`fact-pool.mjs`·`fact-worker.mjs`·`library-packs.mjs`)가 맡고, npm 패키지는 어댑터에서만 가져다 씁니다. 패키지 버전은 lockfile로 정확히 고정하고, 판을 올릴 때는 `npm audit signatures`와 `gh attestation verify`를 돌립니다. import 말고 다른 연결을 찾는 규칙은 `skills/code-map/references/integration-links.md`에 있습니다.
