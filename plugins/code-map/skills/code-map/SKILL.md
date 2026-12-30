---
name: code-map
description: 코드 분석 — 저장소를 tree-sitter 로 결정적으로 뽑은 import 그래프 위에 의미 단위 그룹을 붙이고, 질문에 맞는 렌즈 하나로 Mermaid 그림을 낸다. 렌즈는 구조도(C4 식 축척, 그룹을 열어 들어감), 변경 겹쳐 보기(PR·커밋 범위·작업 트리, git 또는 gh), 영향 범위(파일 의존자·심볼 선언과 사용처·두 파일 사이 경로·허브·다음에 볼 파일), 순환 의존(파일·그룹 사이 순환과 끊을 후보), 상태 흐름 검사(XState 머신을 Java 없이 node BFS 로, 메시지를 주고받는 여러 머신도, 불변식·최단 반례·statechart·sequenceDiagram). "이 저장소 구조 보여줘", "아키텍처 그려줘", "이 PR 이 어디를 건드려?", "이 파일 바꾸면 어디가 영향받아?", "이 함수 누가 써?", "이 파일 고치려면 또 뭘 봐야 해?", "순환 의존 있어?", "어디를 끊어야 해?", "읽는 데 없는 무효화 있어?", "캐시 키 어긋난 데 찾아줘", "결제 흐름에 막다른 상태 있어?", "상태 머신 검사해줘", "statechart 그려줘", "/code-map" 에 사용한다.
argument-hint: "[경로] [--pr N | --range A..B | --working | --focus 파일·심볼 | --states 대상]"
---

# code-map

사람은 코드를 **보고** 싶어 한다. 그래서 이 스킬의 결과물은 설명 글이 아니라 그림 한 장이다(터미널에서는 같은 그림의 text 목록). 일은 두 층으로 나뉜다.

- **사실 층(스크립트):** import·템플릿 엣지, 선언·참조, 외부 패키지, 변경 파일, 상태 공간 탐색. 결정적이며, 매번 같은 답을 낸다. 추출은 tree-sitter 문법(언어 팩 33개, Angular·Vue·Svelte·Astro·Razor 템플릿 포함)이 하고, 문법이 설치돼 있지 않으면 정규식으로 내려간다. 언어마다 어느 쪽이 읽었는지 extract 출력의 `extractors` 에 나온다.
- **의미 층(너):** 무엇을 한 상자로 묶을지, 상자 이름, 상태 이름, 화살표 문구.

CLI 는 `${CLAUDE_PLUGIN_ROOT}/scripts/code-map.mjs` 하나다. 아래에서는 `CM` 이라 쓴다. Bash 에는 이 변수가 없으므로, 실행할 때 경로를 펼쳐 쓴다. 명령은 대상 저장소 안 어느 폴더에서 돌려도(또는 `--repo DIR`) git 루트부터 저장소 전체를 읽는다. 범위는 `--prefix` 로 좁히고, 하위 폴더로 `cd` 하지 않는다. 옵션은 `CM --help`, 명령 하나의 옵션은 `CM <명령> --help` 로 본다.

## import 그래프가 보지 못하는 것

그림의 화살표는 코드가 서로를 **가져다 쓰는** 관계다. 아래는 그래프에 없으므로, 질문이 여기에 걸리면 그림을 근거로 답하지 않고 코드를 읽는다.

- **실행 순서**: 미들웨어·인터셉터·필터 파이프라인의 순서, 시작 시 등록 순서, 이벤트 처리 순서. 등록하는 줄이 import 하나로만 보인다.
- **등록되지 않은 선언**: 파일은 있지만 라우트·DI 컨테이너·모듈에 등록되지 않아 실행되지 않는 코드도 그래프에서는 다른 파일과 똑같이 보인다.
- **간접 연결**: DI 로 주입되는 인터페이스 → 구현, 이벤트·메시지 버스, 리플렉션·문자열 키 조회, 설정 파일로 고르는 구현, HTTP 로 이어지는 프런트엔드 ↔ 백엔드. 이 가운데 스크립트가 찾은 것은 통합 링크로 남아 `focus --file`·`path`·`skeleton` 만 건너간다. map·hubs·cycles 에는 나오지 않는다. DI 는 Java 로 쓴 Spring, C# 으로 쓴 ASP.NET, NestJS 만 읽으므로 다른 프레임워크와 Kotlin 은 코드를 읽어 답한다.

## 0. 렌즈를 하나만 고른다

| 질문 | 렌즈 | 명령 |
|---|---|---|
| 전체 모양, 처음 보는 저장소 | structure | `CM map` |
| PR·커밋·지금 고친 것이 어디에 닿나 | change | `CM changes …` → `CM map --changes --open-changes` |
| 이 파일·함수를 바꾸면 어디가 흔들리나 | focus | `CM focus --file P` / `--symbol N` |
| 이 파일을 고치려면 또 어떤 파일을 읽나 | focus | `CM related --file P [--top N]` |
| A 는 어떻게 B 에 닿나, 어디가 중심인가 | focus | `CM path --from A --to B` / `CM hubs [--top N]` |
| 화면의 호출이 어느 라우트·테이블·상태로 가나 | focus | `CM path --from 화면 --to 테이블파일` / `CM focus --file 서버파일` (`--kinds http,state`) |
| 갱신하는데 읽는 곳이 없는 캐시 키가 있나(오타, 남은 무효화) | focus | `CM orphans [--prefix src/]` |
| 순환 의존이 있나, 어디를 끊나 | cycles | `CM cycles` / `CM cycles --groups` |
| 한 화면·창 안의 상태가 규칙을 깨는 경로가 있나(열기·닫기, 진행 중 취소, 늦은 응답) | states | 코드를 읽어 바로 모델을 쓰고 `CM check flow.model.mjs`. `skeleton` 은 건너뛴다 |
| 모듈을 건너는 흐름이 규칙을 깨는 경로가 있나 | states | `CM skeleton --from 파일` 로 뼈대부터, 그다음 `CM check` (메시지로만 아는 구성요소는 `machines`) |

**한 번에 렌즈 하나만 쓴다.** 그림은 "어디를 봐야 하나"를 줄일 때 값을 한다. 여러 그림을 한꺼번에 붙이거나 그래프를 통째로 넘기면 독자와 에이전트 모두 더 헤맨다. 근거는 볼트의 `code-graph-context-effect-on-coding-agents`에 있다.

## 1. 사실 층 — extract

```bash
node "$CM" detect     # git·gh·rg·codegraph·depcruise·fizz 유무, 캐시 위치·상한
node "$CM" extract    # → <cache>/graph.json, 요약 JSON 출력
```

extract 는 HEAD 가 같고 작업 트리가 깨끗하고 code-map 판이 같으면 캐시를 재사용하고, 아니어도 내용이 그대로인 파일은 다시 파싱하지 않는다(`references/cache.md`). 출력의 `folders`·`langs`·`topExternals`·`model` 경로가 다음 단계의 재료다. map·changes·focus 는 extract 를 스스로 부르므로 따로 돌릴 필요가 없다.

캐시는 `~/.claude/code-map/cache/<repo-key>/` 에 둔다. 상한은 기본 2G 이고 넘으면 오래 안 쓴 저장소부터 지운다. 이 정리로 model.json 이 지워졌으면 2단계를 다시 한다. 자세한 내용은 `references/cache.md`.

## 2. 의미 층 — model.json (structure·change·focus 의 전제)

extract 가 알려 준 경로에 `model.json` 이 없으면 쓴다. 스키마와 예시는 `references/model-schema.md` 에 있다. 처음 쓰기 전에 읽는다.

- **훑기:** 폴더별 파일 수, 의존성 매니페스트, 진입점, 라우트, 잡을 본다. 큰 저장소는 표본만 봐도 된다. 필요한 것은 모양이지 모든 줄이 아니다.
- **폴더가 아니라 의미로 묶는다.** "대출 규칙: 누가 무엇을 빌리나"가 "lib/"보다 낫다.
- **수준:** 컨테이너(사람이 부를 이름: Web, Server, DB)마다 그룹 3~8개. 파일이 15개 이상이고 부분이 뚜렷할 때만 `children` 으로 중첩한다. .NET 저장소면 extract 출력의 `projects`(`.csproj` → 참조하는 `.csproj`)가 컨테이너를 묶는 근거다 — 참조 방향이 곧 의존 방향이다.
- **이름은 1~3단어, summary 는 10단어 이하.**
- **잡음:** 모두가 import 하는 유틸 허브는 `"quiet": true`. 테스트·생성물은 `exclude`.
- **바깥:** `topExternals` 중 의미 있는 서비스(DB 클라이언트, 결제, LLM API)만 `outside` 에 `packages` 로 둔다. 코드가 보여 주지 못하는 화살표(사람→화면, 스케줄러→잡, 웹훅)는 `links` 에 둔다.

그다음 `node "$CM" map` 을 돌리고, 아래가 맞을 때까지 model.json 을 고친다.

- `unplaced` 가 0 이다.
- 화살표가 의도한 이야기(web → server → db)를 말한다.
- 모든 상자와 연결된 상자는 쪼개거나 quiet 로 둔다. 아무것과도 연결되지 않은 상자는 합치거나 link 를 단다.
- 화살표 수 경고가 뜨면 접는다. 접어도 많으면 stderr 에 화살표가 가장 많은 상자마다 그 상자와 이웃만 그리는 `map --focus '…'` 명령이 나온다 — 한 번에 그림 한 장 원칙대로, 필요한 장만 골라 돌린다.

## 3. 렌즈 실행

**structure**: `node "$CM" map [--open server,api] [--summaries]`
레벨 2(컨테이너)가 기본 그림이다. 질문이 한 영역에 있으면 그 그룹만 `--open` 한다. 그림 결과는 `<cache>/map.mmd` 에도 남는다.

**change**
```bash
node "$CM" changes --range main...HEAD     # 로컬 clone: 한도 없음, 이것을 먼저
node "$CM" changes --pr 123                # gh: REST pulls/N/files, 최대 3000파일
node "$CM" changes --working               # 커밋 전 작업 트리
node "$CM" map --changes --open-changes    # 바뀐 그룹만 열고 +추가 −삭제, 생긴·사라진 화살표 표시
```
`gh pr view --json files` 는 쓰지 않는다. GraphQL 이 100개에서 잘라 버리기 때문이다(`references/change-sources.md`). 변경이 많으면 출력의 `total`·`folders` 수로 먼저 답하고, 목록이 잘렸다는 `more` 가 보이면 필요할 때만 `--all` 을 준다. 맵 밖(exclude·unplaced)에 떨어진 변경 파일은 stderr 에 따로 나오니, 빠뜨리지 말고 답에 적는다.

changes 는 변경 전후의 그래프도 비교한다. 출력의 `deps` 가 파일 사이에 생긴 의존(`+`)과 사라진 의존(`-`)이고, `map --changes` 는 이것을 상자 사이 화살표로 접어 `new`·`gone` 으로 그린다. 변경을 설명할 때는 stderr 의 `dependencies …` 줄과 그 아래 화살표별 import 를 근거로 쓴다. 상자 사이가 0건이어도 파일 사이에는 있을 수 있으니 두 수를 섞어 말하지 않는다. `dependencies not compared:` 가 나오면 "의존 변화 없음"이라고 답하지 않고 적힌 명령을 먼저 처리한다. `git fetch` 는 사용자 저장소에 쓰는 일이니 묻고 한다. `drawn from …` 이 나오면 표시 없는 화살표는 다른 커밋의 것이라고 답에 적는다.

**focus**
```bash
node "$CM" focus --file src/billing/charge.ts [--depth 2]   # 의존자(역 import) + 이 파일이 쓰는 것
node "$CM" focus --symbol chargeCard                        # 선언 파일 + 코드에서 그 이름을 쓰는 파일
node "$CM" path --from src/web/app.ts --to src/db/pool.ts   # 엣지 방향을 따라 가장 짧은 사슬(없으면 반대 방향)
node "$CM" related --file src/billing/charge.ts             # 다음에 볼 파일 10개, 가까운 것부터, 기본 text
node "$CM" hubs --top 10                                    # 가장 많이 의존받는(in)·의존하는(out) 파일, 기본 JSON
```
`focus --file` 은 "누가 의존하나"에, `related` 는 "또 무엇을 읽나"에 답한다. "바꾸면 어디가 깨지나"를 `related` 로 답하지 않는다 — 개수에서 자른 추천이라 의존자가 빠질 수 있다. 역할은 `dependency`(시작 파일이 쓴다)·`user`(시작 파일을 쓴다)·`both`·`nearby`(두 홉 이상)이고, `between` 은 목록에 들지 못했지만 길을 잇는 파일이다. 과거 커밋에서 함께 고친 파일의 절반쯤만 앞 10개에 들었으니 답에 추천이라고 적고, 목록에 없다는 이유로 "볼 필요 없다"고 하지 않는다. import 만 따라가므로 통합 링크로 이어진 파일은 `focus --file` 로 따로 본다. 테스트가 목록을 채우면 `--exclude` 로 뺀다.
path 와 focus --file 은 import 간선과 함께 **통합 링크**(호출 ↔ 라우트, RPC·이벤트, 같은 테이블, 프론트 상태 키, 주입받는 쪽 → 구현)를 건너간다. 그림에서 확인된 링크는 굵은 선(`==>`), 규약으로 추정한 링크는 점선(`-.->`)이고 라벨은 `종류 키`다. 라벨 끝 `?` 는 받는 쪽 후보가 둘 이상이라는 뜻이니 답에 그렇게 적는다. 질문이 한 종류의 연결에 있으면 `--kinds` 로 좁힌다. URL 이 환경 변수로 만들어져 링크가 비면 `extract --env NAME=value` 로 값을 준다. `graph.json` 의 `unresolved` 는 짝을 못 찾은 지점, `unsure` 는 어느 라이브러리의 것인지 코드가 말하지 않아 뺀 호출의 개수와 예, `coverage` 의 gaps 는 문법이 못 읽어 지점을 놓쳤을 수 있는 파일이다 — "링크 없음"을 "연결 없음"으로 답하기 전에 셋을 본다. focus --file 은 시작 파일의 주입 가운데 구현이나 요청하는 쪽을 못 찾은 것을 stderr 에 적는다(`implementation not found`, `no file asking for it found`). 이 줄이 나오면 "의존자 없음"이 아니라 "찾지 못함"으로 답하고 코드를 읽는다. 잇지 않는 경우는 `references/integration-links.md`.
**상태 링크가 비면 라이브러리의 묶음부터 본다.** 상태(`state`) 링크는 code-map 이 규칙 묶음을 가진 라이브러리(TanStack Query, SWR, Redux·NgRx, Apollo·urql)에서만 나온다. 질문이 화면 사이의 공유 상태나 브라우저 저장소의 흐름에 관한 것인데 답할 링크가 없으면 `node "$CM" packs todo` 를 돌린다. 그 흐름에 걸린 패키지가 목록에 있으면 `references/library-packs.md` 를 읽고 그 순서대로 묶음을 만든 뒤 답한다. 걸린 패키지가 없으면 묶음을 만들지 않는다. `localStorage` 같은 브라우저 API 를 직접 부르는 코드는 묶음으로도 이어지지 않으니 검색으로 찾는다. 라벨 끝의 `*` 는 이 컴퓨터에 둔 묶음이 찾은 링크라는 뜻이다. stderr 의 `does not see:`(그 묶음이 못 보는 것)와 `pack not used —`(버전이 달라 쓰지 않은 묶음)는 답에 옮긴다.
**orphans 는 볼 곳의 목록이지 버그 목록이 아니다.** 쓰거나 무효화하거나 지우는 키 가운데 읽는 곳을 찾지 못한 것만 낸다. 키마다 그 줄을 열고 비슷한 이름의 읽기를 검색해, 키가 어긋난 것인지(칸이 빠짐, 철자가 다름), 읽는 화면이 없어진 것인지, 스크립트가 못 읽은 것인지 가려서 답한다. `WARNING` 이 나오면 저장소가 만든 훅이 키를 넘겨받아 읽고 있을 가능성이 크다. 그 훅부터 읽고, 목록을 그대로 옮기지 않는다. stderr 의 키를 못 읽은 읽기와 `does not see:` 도 답에 옮긴다. 액션과 store 경로, 갱신하는 곳이 없는 조회는 보지 않는다. 생성된 SDK 는 `--exclude` 로 뺀다.
**그래프 필터** — 그래프를 읽는 명령은 같은 필터(dependency-cruiser 옵션 이름)를 받는다. 무엇이 있고 어느 명령이 받는지는 `CM --help` 가 정한다. 큰 저장소는 그리기 전에 필터로 좁힌다.
```bash
node "$CM" hubs --prefix src/ --exclude '\.(spec|test)\.'    # 테스트를 빼고 src/ 안에서만 센다
```
hubs 상위에 barrel 이 있으면 stderr 가 알려 준다 — barrel 은 모두가 거쳐 가서 허브로 뜰 뿐이니 `--fold-barrels` 로 다시 센다. 재수출 사실은 JS·TS 계열의 `export … from` 과 Rust `pub use` 에서만 읽는다.

큰 저장소에서 결과를 다른 스크립트로 거르려면 보조 스크립트를 짜기 전에 `--format json` 부터 쓴다.
`--symbol` 은 선언과 참조(문자열·주석 밖)를 이름으로 맞춘다. 그래서 이름이 같은 다른 심볼도 잡히고 별칭을 통한 호출은 놓친다. 선언 파일에 엣지로 닿지 않는 사용처는 그림의 화살표에 "no import — same name?" 이 붙는다. 문법이 없어 정규식으로 읽은 파일은 단어 일치라 제목에 "(some files by text match)" 가 붙는다. 그런 결과는 답에 "근사"라고 적는다. `detect` 에서 codegraph 가 보이면 호출 수준 답은 `codegraph callers|impact <심볼> --json` 으로 받는다. 첫 사용이면 `codegraph init` 이 필요하다.

**cycles**
```bash
node "$CM" cycles --exclude '(^|/)(playground|__tests__)/'   # 파일 사이 순환, 큰 것부터
node "$CM" cycles --groups [--open server]                   # model.json 의 상자 사이 순환
```
파일 사이에 순환이 없어도 상자 사이에는 있을 수 있다. 서로 다른 파일을 거쳐 오가면 그렇다. 그래서 "순환 없음"은 출력에 적힌 단위와 수(`no cycles among 412 files`)로 답하고, 구조를 묻는 질문이면 `--groups` 로 본다. model.json 이 없으면 `--collapse 2` 로 폴더끼리 본다. 순환이 많은데 테스트나 예제 폴더에 몰려 있으면 `--exclude` 로 빼고 다시 돌린다.

끊을 후보는 순환마다 최대 5개다. 답에는 후보 수와 `still in a cycle after that` 의 수도 옮긴다. 후보는 의존 수로 어림한 것이라 권하기 전에 그 import 를 코드에서 읽고, 옮길 수 있는 것인지 본다. 타입으로만 쓰는 import 는 구별하지 못하니 실행 순서 문제라고 단정하지 않는다. 순환이 있어도 종료 코드는 0 이다.

**states**: `references/states-model.md` 를 읽고 모델을 XState v5 머신 설정으로 쓴다.

1. 대상 흐름을 정하고, 독자(그 흐름의 동작이 맞는지 판단하는 사람)가 동의하는 규칙을 문장으로 받는다. 규칙은 코드에서 읽지 않는다 — 코드를 옮긴 모델에 코드에서 읽은 규칙을 걸면 반례는 코드를 다시 말할 뿐이다(`references/states-model.md` "모델이 증거가 되려면").
2. 상태가 한 화면·창 안에 있으면(`useState`, `this.x`, 컴포넌트 store) 이 단계를 건너뛰고 3으로 간다. 그런 상태는 통합 링크에 나오지 않아 `skeleton` 을 돌려도 뼈대에 없다. 흐름이 모듈을 건너면(화면 → 서버 → 테이블, 응답 → 화면 상태) `node "$CM" skeleton --from <시작 파일> --out <이름>.model.mjs` 로 영역·이벤트 뼈대부터 만든다. 이벤트 옆 주석이 코드 위치라 6단계 재생 때 어디를 부를지 알려 준다(`references/states-model.md` "통합 지점에서 시작하기").
3. 구성요소가 서로의 상태를 볼 수 없고 메시지로만 아는 흐름이면 머신을 나눠 `machines` 로 쓰고 `sendTo('<상대 이름>', …)` 로 주고받는다. 배달·유실이 따로 탐색되므로 발사와 도착을 손으로 나누지 않는다(`references/states-model.md` "모듈 사이의 메시지"). 전이가 코드에 명시돼 있으면(enum+switch, reducer, XState 정의) 그것을 그대로 옮긴다. 아니면 코드를 읽고 쓴다. **네가 추론한 전이는 검사 전에 독자에게 보여 확인받는다.** LLM 추출은 시작 상태 누락과 지어낸 전이가 보고돼 있다.
4. 모델은 캐시의 `states/` 나 스크래치 폴더에 `<이름>.model.mjs` 로 쓴다. 대상 저장소에는 쓰지 않는다.
5. `node "$CM" check <이름>.model.mjs [--out DIR]` 를 돌린다. 종료코드 1 은 규칙이 깨졌다는 뜻이다. holds 는 "이 모델·이 상수에서 반례 없음"이지 안전 증명이 아니다. `vacuously` 가 붙은 holds 는 규칙이 말하는 일이 모델에서 일어나지 않은 것이고, `not proven` 은 상한에서 멈춘 것이다 — 둘 다 "성립"으로 답하지 않는다. 한 영역이 멈춰도 다른 영역이 움직이면 교착 검사는 통과하므로, "언제든 끝낼 수 있다"·"언제든 처음으로 돌아올 수 있다" 같은 문장은 `alwaysReachable` 로 적는다. 갈 길이 있다는 뜻이지 반드시 간다는 뜻은 아니다. 교착의 `stuck:` 줄은 빠진 전이인지 가드 조합인지 오지 않는 메시지인지를 가른다. `timer:` 줄이 붙은 반례는 실제 시간으로 가능한 순서인지 독자에게 묻는다. 영역(머신)을 건너는 반례는 `sequence-<규칙>.mmd` 를 보여 주고, 상태도가 크면 `--region <이름>` 으로 한 영역만 그린다.
6. **버그 경로는 실제 코드에 재생한다.** 테스트나 재현으로, 이벤트 하나에 한 단계씩 따라간다(통합 지점 재생 순서는 `references/states-model.md` "반례를 코드에서 재생하기"). 재현되지 않으면 모델이 틀렸다고 보고 고친다. 실제로 관찰한 이벤트 순서가 있으면 `--replay trace.json` 으로 모델에 재생해 모델이 그 순서를 허락하는지부터 본다.
7. 판정을 확인했으면 `<이름>.expect.json` 에 적어 두고 다음부터 `--expect` 로 돌린다. 모델이 회귀 테스트가 된다.

상태가 상한(`check --help`)에 닿으면 상수를 줄이거나 `maxStates` 를 올린다. `detect` 에 `fizz` 가 있으면 FizzBee 스펙으로 옮기는 것을 제안한다. FizzBee 는 자체 스킬을 `fizz install-skills` 로 설치한다. Java 를 써도 되고 정식 TLA+ 가 필요하면 사용자에게 `/pstack:statechart` 를 안내한다. 그 스킬은 위임 호출이 막혀 있어서 대신 부를 수 없다.

## 4. 답하기

- 터미널 세션은 Mermaid 를 그리지 못하고 코드 그대로 보인다. 세션 답에는 ` ```mermaid ` 블록을 붙이지 않고 `--format text` 결과(출처 머리줄 포함)로 답한다. 그림이 필요하면 아티팩트로 게시할 수 있다고 한 줄로 제안한다.
- Mermaid 블록은 렌더되는 곳(PR 본문, GitHub 문서, 아티팩트)에 붙일 때만 쓴다. 다이어그램 선언 다음 줄의 출처 머리줄 `%% code-map@<판> <명령> <인자> | HEAD <커밋>(dirty) | graph <추출 시각> | at <실행 시각>` 은 지우지 않는다. 렌더되지 않고, 붙여 넣은 그림이 어느 명령·커밋·그래프에서 나왔는지 남긴다. text 형식과 report.txt 는 같은 줄을 `# ` 로 첫 줄에, json 은 `provenance` 에 담는다.
- 결과 아래에는 이것만 쓴다: 최상위 구조 한 문장, 질문에 대한 답, 확신 없는 것 전부(unplaced, 맵 밖 변경, 근사 결과, 상한 도달).
- states 는 깨진 규칙마다 한 줄을 쓴다: 규칙, 독자의 문장, report 의 번호 경로. 그리고 모델이 빼놓은 것도 적는다.

## 서브에이전트에 맡길 때

조사를 서브에이전트에 맡기면 그 보고에 **실행한 code-map 명령 그대로와 출력 요지(머리줄 포함)** 를 반드시 넣게 한다. 위임 지시에 이 문장을 적는다. 이 요구가 없으면 서브에이전트는 code-map 을 쓰지 않고 손으로 찾은 결과를 같은 말투로 보고하고, 받는 쪽은 둘을 구별할 수 없다. 보고에 명령과 출력이 없으면 그 결론을 그림 근거로 쓰지 않는다.

## 넘길 곳

| 상황 | 스킬 |
|---|---|
| 지도로 이음매·깊은 모듈 후보를 찾는다 | `mattpocock-skills:codebase-design`, `improve-codebase-architecture` |
| 그룹 간 결합도 불균형을 따진다 | `modularity:review` |
| 반례를 재현하고 원인을 좁힌다 | `mattpocock-skills:diagnosing-bugs` |
| 상자를 열고 닫는 대화형 지도가 필요하다 | atlas 플러그인(`papapitufo/atlas`) 설치를 안내 |

설치돼 있지 않은 스킬은 건너뛰고, 그 사실을 한 줄로 알린다.
