# code-map

코드 분석 스킬 하나 — tree-sitter 로 결정적으로 뽑은 import·선언·참조 그래프 위에 Claude 가 의미 단위 그룹을 붙이고, 질문에 맞는 렌즈 하나(구조도·변경 겹쳐 보기·영향 범위·상태 흐름 검사)를 Mermaid 로 그린다. 모든 렌즈가 같은 그래프 필터(경로·언어·제외·초점·폴더 접기)를 거치고, 재수출 전용 barrel 파일은 정의 파일까지 건너뛸 수 있다. 파일 사이의 통합 지점(HTTP 호출↔라우트, RPC·이벤트, ORM 테이블, 프론트 상태 키)은 import 와 따로 링크로 잇고, path·focus 가 그 링크를 건너가며 확인된 것과 추정한 것을 선 모양으로 가른다(환경 변수로 만든 URL 은 --env 로 값을 준다). 한 파일에서 시작한 흐름의 통합 지점으로 상태 모델 뼈대(영역·이벤트, 규칙은 비움)를 만든다. 결과는 text·json 으로도 내고, 어느 명령·커밋·그래프에서 나왔는지 출처 머리줄을 단다. 상태 흐름은 XState v5 머신(sendTo 로 메시지를 주고받는 여러 머신도 — 배달·유실은 따로 일어나는 단계, 순서 보장·유실은 옵션)을 Java 없이 node BFS 로 끝까지 돌려 규칙별 최단 반례(상태 라벨마다 하나)를 statechart 와 머신·병렬 영역별 레인의 sequenceDiagram 으로 내고, 병렬 영역 하나만 투영해 그리며, 교착의 원인(전이 없음·가드가 막음·오지 않는 메시지를 기다림)과 공허한 통과를 가려 말하고, 기록한 이벤트 열을 재생하거나 기대 판정 파일과 비교해 모델을 회귀 테스트로 쓴다. C# 은 파일이 타입 자리에 쓴 이름과 .csproj 참조 범위로 using 을 좁히고, partial 부분은 멤버 참조로 잇는다. 내용이 그대로인 파일은 다시 파싱하지 않는다. PR 변경은 git 또는 gh(REST, 최대 3000파일)로 읽는다. 캐시는 `~/.claude/code-map/cache` 에 두고 기본 2G(`CODE_MAP_CACHE_MAX`)를 넘으면 오래 안 쓴 저장소부터 지운다. 의존 패키지 3개(web-tree-sitter·tree-sitter-wasm·xstate)는 플러그인 설치 때 자동으로 깔리고, 문법이 없으면 정규식 추출로 내려간다.

## 설치

```bash
/plugin marketplace add aydenden/cc-plugins
/plugin install code-map@aydenden-plugins
```

전제는 `node` 다. 의존 패키지는 Claude Code 가 설치·업데이트 때 `--ignore-scripts` 로 깐다. `git` 이 있으면 `.gitignore` 를 따르고 변경을 읽는다. 아래 도구는 있으면 쓰고, 없으면 기본 경로로 돈다.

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
| focus | 파일의 의존자(역 import·통합 링크), 심볼의 선언·사용처, 두 파일 사이 가장 짧은 사슬(통합 링크를 건너감), 허브 파일 |
| states | XState v5 머신 설정으로 쓴 모델을 BFS 로 끝까지 돌려 규칙별 최단 반례와 stateDiagram 을 낸다. 머신 여러 개가 `sendTo` 로 주고받으면 `machines` 로 쓰고(배달·유실이 따로 일어나는 단계, `ordering`·`lossy`), 반례는 레인별 sequenceDiagram(`sequence-<규칙>.mmd`)으로도 나온다. `--region` 은 병렬 영역(또는 머신) 하나만 그린다. `skeleton --from` 으로 흐름의 통합 지점에서 뼈대를 만들고, `--replay` 로 이벤트 열을 재생하고 `--expect` 로 판정을 고정한다 |

### 통합 지점

import 가 잇지 않는 파일 사이의 연결 — 프론트 호출과 그 요청을 받는 서버 라우트, RPC·이벤트 발행과 구독, 같은 테이블을 쓰는 ORM 엔티티·쿼리, 같은 키를 쓰고 읽는 프론트 상태 — 를 `graph.json` 의 `links` 에 따로 둔다. 각 링크는 양 끝 파일·줄, 종류(`http`·`rpc`·`event`·`table`·`state`), 키, 신뢰도(`fact`: 키가 코드에 적혀 있음, `inferred`: 규약으로 채움)를 갖고, 받는 쪽이 둘 이상이면 `ambiguous` 다. 짝을 못 찾은 지점은 이유와 함께 `unresolved` 에, 문법이 못 읽어 지점을 놓쳤을 수 있는 파일은 종류별 `coverage` 의 gaps 에 남는다.

- `extract --env VITE_API=/api,…` 는 URL·키를 만드는 환경 변수 값을 준다. `.env` 파일은 읽지 않는다. 준 값은 `graph.json` 에 남아 다음 실행이 그대로 쓰고, 값이 바뀌면 그래프를 다시 만든다.
- path 와 focus --file 은 import 간선과 통합 링크를 함께 건너간다. Mermaid 에서 import 는 `-->`, 확인된 링크는 `==>`, 추정 링크는 `-.->` 이고 라벨은 `종류 키`(동점이면 끝에 `?`)다. `--kinds http,state` 는 그 종류만, `--kinds import` 는 import 간선만 따라간다. map·hubs 는 의존 간선만 본다.
- `skeleton --from <파일> --out flow.model.mjs` 는 그 파일에서 `--depth`(기본 3) 홉 안에 건너는 링크마다 `SEND_…`·`RECEIVE_…` 이벤트를 model.json 그룹별 병렬 영역에 넣은 states 모델을 쓴다. 규칙은 비워 둔다 — 쓰는 법은 `skills/code-map/references/states-model.md` "통합 지점에서 시작하기".

무엇과도 맞아 버리는 것은 잇지 않는다: 경로가 매개변수뿐인 라우트(prefix 를 못 찾은 `/:id`, 루트 `/`)는 `no-literal` 로 unresolved 에 남고, 런타임이 모든 객체에 주는 이벤트(`close`·`error`·`data`·`exit` 등)는 이름이 같아도 잇지 않으며, 클라이언트를 모르는 `x.get('key')` 는 문자열에 `/` 가 있을 때만 HTTP 호출로 본다. EF 가 마이그레이션마다 쓰는 스냅샷 파일의 테이블 매핑은 읽지 않는다.

지원하는 라이브러리·프레임워크 목록과 행 형식은 `scripts/lib/point-packs.mjs` 머리 주석이 정한다.

map·focus·path·hubs 는 `--format mermaid|text|json` 과 `--out FILE` 을 받는다. text 는 공통 폴더를 뗀 경로 목록, json 은 전체 경로다. 모든 결과에 출처 머리줄 `code-map@<판> <명령> <인자> | HEAD <커밋>(dirty) | graph <추출 시각> | at <실행 시각>` 이 붙는다 — Mermaid 는 선언 다음 줄 `%%` 주석, text·`report.txt` 는 첫 줄 `#`, json 은 `provenance`. 그림을 근거로 쓰는 후속 작업이 "지금 코드에서 실제로 돌린 결과인가"를 기계적으로 판정할 수 있게 한다.

map·focus·path·hubs·skeleton 은 같은 그래프 필터를 받는다: `--prefix`·`--lang`·`--exclude`·`--focus`(+`--focus-depth`)·`--reaches`·`--fold-barrels`, focus --file 과 hubs 는 `--collapse N|RE` 도. 뜻은 `scripts/lib/query.mjs` 한 곳에서 정해지므로 명령마다 다르지 않다.

CLI 는 직접 돌릴 수도 있다: `node scripts/code-map.mjs --help`, 명령별 옵션은 `node scripts/code-map.mjs <명령> --help`.

## 설계 판단

- **사실은 스크립트, 의미는 모델.** import 엣지·선언·변경 파일·상태 공간은 매번 같은 답이 나와야 하므로 스크립트가 뽑는다. 무엇을 한 상자로 묶을지와 이름은 Claude 가 `model.json` 에 쓴다. [atlas](https://github.com/papapitufo/atlas) 와 같은 분리다.
- **tree-sitter 하나, 언어별 쿼리 파일 없이.** 언어마다 `.scm` 쿼리를 관리하지 않는다. 노드 이름 관례(`import_statement`, `*_declaration` …)와 작은 예외 표로 읽고, 템플릿 속 스크립트는 문법에 동봉된 `injections.scm` 대로 다시 파싱한다. Angular·Vue·Svelte·Astro·Razor 도 공식 컴파일러가 아니라 같은 문법 패키지로 읽는다. 문법이 없으면 정규식으로 내려가고, 언어마다 어느 쪽이 읽었는지 `graph.json` 의 `extractors` 에 남긴다. 놓치는 것은 `references/model-schema.md` 의 표로 밝힌다.
- **의존은 자동 설치로, 버전은 고정.** 번들을 커밋하지 않는다. `package.json` + lockfile v3 로 세 패키지를 정확한 버전에 묶고, 테스트가 그 규칙을 지킨다. tree-sitter-wasm 은 `index.js` 를 import 하지 않고 `.wasm`·`.scm` 만 경로로 읽는다. 판을 올릴 때는 `npm audit signatures` 와 `gh attestation verify` 를 돌린다.
- **한 번에 렌즈 하나.** 코드 그래프를 에이전트에 줬을 때의 이득은 위치 찾기와 토큰 절감에 몰려 있고, 그래프를 통째로 붙이거나 그림만 주면 오히려 나빠졌다(RepoGraph 2-hop 평탄화, SeeRepo 이미지 단독). 그래서 그림을 작게(화살표 25개 이하 경고) 질문 하나에 맞춘다. 넘치면 여러 장을 자동으로 그리지 않고, 가장 바쁜 상자마다 그 상자와 이웃만 그리는 다음 장 명령을 제안한다.
- **필터는 dependency-cruiser 이름으로, barrel 은 이름 단위로.** `--focus`·`--reaches`·`--collapse` 는 dependency-cruiser CLI 의 뜻을 따른다(단 `--focus` 는 가장 바깥 고리끼리의 화살표를 뺀다 — 초점이 어떻게 이어지는지를 보이는 장이어야 화살표가 준다). barrel 은 eslint-plugin-barrel-files 규칙(export 수 > 선언 수 && > 3)으로 판정하고, 접을 때는 knip 처럼 들여온 이름마다 재수출 사슬을 정의 파일까지 따라간다. 파일 단위로만 접으면 barrel 이 내보내는 모든 파일로 화살표가 부풀기 때문이다. 이름을 따라가지 못하면 그때만 파일 전부로 본다.
- **TLC 대신 node BFS, 의미론은 XState.** `/pstack:statechart` 는 TLA+ 를 TLC(Java)로 검사한다. 여기서는 이벤트 하나가 하는 일(중첩·병렬·`always`·`raise`·가드)을 XState v5 의 순수 전이 함수에 맡기고, 상태 `{value, context}` 를 canonical JSON 해시와 부모 맵으로 BFS 탐색해 같은 보장(규칙별 최단 반례)을 낸다. `xstate/graph` 는 불변식 검사가 없어 쓰지 않는다. 기본 50,000 상태에서 멈추고, 그보다 큰 모델은 FizzBee(Go, Java 불필요)로 옮긴다.
- **보내기와 도착은 다른 단계.** 머신끼리의 `sendTo` 는 XState v5 의 순수 전이에서 action 으로만 나온다(대상 자식이 없으면 던지므로 상대 이름마다 자리표시 자식을 넣는다). 검사기가 그것을 꺼내 네트워크에 올리고, 배달·유실을 별도 단계로 탐색한다 — Stateright `Network` 의 방식이다. 그래서 요청과 응답 사이에 끼어드는 일을 모델 작성자가 손으로 쪼개지 않아도 된다. 시간은 세지 않는다: 타이머는 머신의 `after` 로, 유실은 `lossy` 로, 배달 기한은 가드로 쓴다(별도 timeout 옵션을 두지 않는 이유).
- **다시 읽지 않는다.** 파일별 사실을 git blob id 로 캐시하고, 수정되지 않은 tracked 파일은 읽지도 않는다. 파싱은 파일 100개당 worker thread 하나로 나눈다. 측정한 10개 저장소에서 콜드 추출이 0.1.0 의 17~35%, 내용이 그대로일 때 3~16% 시간에 끝났다(작은 저장소 tauri 는 콜드 85%).
- **`gh pr view --json files` 를 쓰지 않는다.** GraphQL `files(first: 100)` 고정이라 100개에서 잘린다. REST `pulls/N/files` 를 페이지로 받는다(최대 3000). 로컬 clone 이면 `git diff` 가 한도가 없어 먼저 쓴다.
- **캐시는 대상 저장소 밖.** 저장소를 더럽히지 않도록 `~/.claude/code-map/cache/<repo-key>/` 에 둔다. `CLAUDE_PLUGIN_DATA` 는 스킬이 부르는 Bash 에도 주어진다는 보장이 없어서 쓰지 않는다. 상한(기본 2G)을 넘으면 LRU 로 저장소 폴더째 지우고, 지금 쓰는 저장소는 남긴다.

## 하지 않는 것

- 상자를 열고 닫는 대화형 뷰어. atlas 가 이미 한다.
- 완전한 호출 그래프. 필요하면 codegraph 에 맡긴다.
- FizzBee 출력(`error-graph.json`)을 Mermaid 로 바꾸는 변환. JSON 키 이름을 실측하지 못해 만들지 않았다.
- XState 의 history 상태, invoke·spawn 한 자식 액터, `sendParent`. 머신끼리의 메시지는 `machines` 모델의 `sendTo` 로 쓴다.

## 테스트

```bash
cd plugins/code-map && npm ci --ignore-scripts   # 로컬에서는 자동 설치가 돌지 않는다
node --test "plugins/code-map/scripts/test/*.test.mjs"
```

결정 로직(`scripts/lib/` 의 graph·syntax·facts·fact-cache·packs·resolve·points·point-packs·link·skeleton·model·render·emit·query·check·changes·focus·cache-policy)은 파일시스템을 만지지 않는다. I/O 는 `scripts/code-map.mjs` 와 어댑터(`cache.mjs`·`grammars.mjs`·`machine.mjs`·`channels.mjs`·`fact-pool.mjs`·`fact-worker.mjs`)가 맡는다. 라이브러리는 어댑터에서만 import 한다.
