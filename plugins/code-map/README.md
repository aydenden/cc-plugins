# code-map

코드 분석 스킬 하나. 결정적으로 뽑은 import 그래프 위에 Claude 가 의미 단위 그룹을 붙이고, 질문에 맞는 렌즈 하나(구조도·변경 겹쳐 보기·영향 범위·상태 흐름 검사)를 Mermaid 로 그린다. 상태 흐름은 Java 없이 node 내장 BFS 로 불변식을 검사해 최단 반례와 statechart 를 낸다. PR 변경은 git 또는 gh(REST, 최대 3000파일)로 읽는다. 캐시는 `~/.claude/code-map/cache` 에 두고 기본 2G(`CODE_MAP_CACHE_MAX`)를 넘으면 오래 안 쓴 저장소부터 지운다. 런타임 의존성 0.

## 설치

```bash
/plugin marketplace add aydenden/cc-plugins
/plugin install code-map@aydenden-plugins
```

전제는 `node` 다. `git` 이 있으면 `.gitignore` 를 따르고 변경을 읽는다. 아래 도구는 있으면 쓰고, 없으면 기본 경로로 돈다.

| 도구 | 있을 때 |
|---|---|
| `gh` | `--pr N` 으로 PR 변경을 읽는다 |
| `codegraph` | focus 렌즈에서 호출 수준 답(`callers`·`impact`)을 안내한다 |
| `fizz` (FizzBee) | 상태가 상한을 넘으면 옮겨 가는 쪽으로 제안한다 |

## 쓰기

`/code-map` 또는 "이 저장소 구조 보여줘", "이 PR 이 어디를 건드려?", "이 함수 누가 써?", "결제 흐름에 막다른 상태 있어?".

| 렌즈 | 하는 일 |
|---|---|
| structure | 시스템 → 컨테이너 → 의미 그룹. 그룹 하나를 열어 그 안만 다시 그린다 |
| change | `--range`·`--working`·`--pr` 의 변경 파일을 그룹 위에 +추가 −삭제로 겹친다 |
| focus | 파일의 의존자(역 import), 심볼의 선언·사용처(텍스트 일치, 근사) |
| states | XState v5 머신 설정으로 쓴 모델을 BFS 로 끝까지 돌려 규칙별 최단 반례와 stateDiagram 을 낸다 |

CLI 는 직접 돌릴 수도 있다: `node scripts/code-map.mjs detect|extract|map|changes|focus|check|cache` (사용법은 파일 머리말).

## 설계 판단

- **사실은 스크립트, 의미는 모델.** import 엣지·변경 파일·상태 공간은 매번 같은 답이 나와야 하므로 스크립트가 뽑는다. 무엇을 한 상자로 묶을지와 이름은 Claude 가 `model.json` 에 쓴다. [atlas](https://github.com/papapitufo/atlas) 와 같은 분리다.
- **파서 없이 정규식.** tree-sitter 같은 파서를 설치하지 않는다. 모듈 수준 화살표는 대부분 맞고, 동적 import·경로 별칭·매크로 모듈은 놓친다. 놓친 것은 추측하지 않고 `references/model-schema.md` 의 표로 밝힌다.
- **한 번에 렌즈 하나.** 코드 그래프를 에이전트에 줬을 때의 이득은 위치 찾기와 토큰 절감에 몰려 있고, 그래프를 통째로 붙이거나 그림만 주면 오히려 나빠졌다(RepoGraph 2-hop 평탄화, SeeRepo 이미지 단독). 그래서 그림을 작게(화살표 25개 이하 경고) 질문 하나에 맞춘다.
- **TLC 대신 node BFS, 의미론은 XState.** `/pstack:statechart` 는 TLA+ 를 TLC(Java)로 검사한다. 여기서는 이벤트 하나가 하는 일(중첩·병렬·`always`·`raise`·가드)을 XState v5 의 순수 전이 함수에 맡기고, 상태 `{value, context}` 를 canonical JSON 해시와 부모 맵으로 BFS 탐색해 같은 보장(규칙별 최단 반례)을 낸다. `xstate/graph` 는 불변식 검사가 없어 쓰지 않는다. 표현력(집합·시간 논리)은 TLA+ 보다 좁고, 기본 50,000 상태에서 멈춘다. 그보다 큰 모델은 FizzBee(Go, Java 불필요)로 옮긴다.
- **`gh pr view --json files` 를 쓰지 않는다.** GraphQL `files(first: 100)` 고정이라 100개에서 잘린다. REST `pulls/N/files` 를 페이지로 받는다(최대 3000). 로컬 clone 이면 `git diff` 가 한도가 없어 먼저 쓴다.
- **캐시는 대상 저장소 밖.** 저장소를 더럽히지 않도록 `~/.claude/code-map/cache/<repo-key>/` 에 둔다. `CLAUDE_PLUGIN_DATA` 는 스킬이 부르는 Bash 에도 주어진다는 보장이 없어서 쓰지 않는다. 상한(기본 2G)을 넘으면 LRU 로 저장소 폴더째 지우고, 지금 쓰는 저장소는 남긴다.

## 하지 않는 것

- 상자를 열고 닫는 대화형 뷰어. atlas 가 이미 한다.
- 완전한 호출 그래프. 필요하면 codegraph 에 맡긴다.
- FizzBee 출력(`error-graph.json`)을 Mermaid 로 바꾸는 변환. JSON 키 이름을 실측하지 못해 만들지 않았다.

## 테스트

```bash
node --test "plugins/code-map/scripts/test/*.test.mjs"
```

결정 로직(`scripts/lib/` 의 graph·model·render·check·changes·focus·cache-policy)은 파일시스템을 만지지 않는다. I/O 는 `scripts/code-map.mjs` 와 `scripts/lib/cache.mjs` 가 맡는다.
