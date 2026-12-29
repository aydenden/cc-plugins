# code-map — 라이브러리 규칙을 밖에서 받기

- 상태: **설계 완료, 구현 전**
- 작성일: 2026-12-29
- 대상 플러그인: `plugins/code-map` 0.16.0
- 선행 설계: [`2026-12-28-code-map-key-resolution-design.md`](2026-12-28-code-map-key-resolution-design.md)

## 1. 풀 문제

import 로 이어지지 않는 상태 연결(`invalidateQueries` → `useQuery`)을 만들려면 라이브러리의 약속을 알아야 한다. 어떤 함수가 읽고 쓰는지, 키가 몇 번째 인자인지, 앞부분만 같아도 맞는지는 import 에도 타입에도 다 적혀 있지 않다.

지금은 이 약속이 플러그인 코드 안의 표(`point-packs.mjs`, `value-packs.mjs`)에 있다. 그래서 두 가지가 막힌다.

- **표에 없는 라이브러리는 읽지 못하고, 읽지 못했다는 말도 하지 않는다.** 모든 라이브러리를 플러그인이 제공할 수는 없다.
- **호출을 이름으로 알아본다.** 이름이 같은 다른 것(`msw` 의 `http.get`, 직접 만든 `dispatch`, `Map.get`)이 나올 때마다 예외가 는다.

### 하려는 것

code-map 을 부르는 LLM(대개 Claude Code)이 라이브러리의 타입과 문서를 읽고 규칙을 **데이터로** 쓴다. code-map 은 그 규칙을 검사하고, 통과한 것만 로컬에 두고 쓴다. LLM 은 규칙을 쓸 때만 관여하므로 같은 규칙이면 추출 결과도 늘 같다.

## 2. 시험한 것

설계 전에 플러그인 복사본으로 쟀다. 규칙은 Sonnet 이 타입, 패키지 소스, 문서만 보고 썼고, 라이브러리마다 한 번씩 돌렸다.

| 시험 | 결과 |
|---|---|
| 기존 상태 규칙을 JSON 으로 옮겨 밖에서 읽기 | 공개 저장소 13곳에서 상태 링크가 모두 같다. 더 생긴 것 0 |
| 지어낸 라이브러리의 규칙 쓰기 | 숨긴 예제 15개 중 14개. 문서에만 있는 차이(접두인지 정확히 같은 키인지)는 모두 맞혔다 |
| NgRx | 저장소 6곳 중 4곳에서 기존 링크의 100%, super-productivity 82%, ngrx-platform 49%. 더 생긴 링크 0 |
| TanStack Query | 6곳에서 100, 99.9, 88, 83, 59, 59% |
| SWR (dub) | 기존 링크의 100%. 그러나 272건이 더 생겼고, 확인한 것은 틀린 링크다 |

틀린 까닭이 이 설계의 요구 사항이다.

| 까닭 | 이 설계에서 막는 곳 |
|---|---|
| `queryOptions`, `createFeature` 의 규칙을 빠뜨렸다 | 빠진 함수 검사 (5.2) |
| SWR 키의 비교 방식을 잘못 골랐다. 자기 예제 21개는 모두 통과했다 | 실제 저장소의 링크 표본 (5.3) |
| 다른 모듈에서 import 한 `canvas.move()` 를 같은 이름이라고 이었다 | 출처 확인 (4) |
| 확실하지 않은 호출을 흔적 없이 버렸다 | `unsure` 출력 (4.3) |
| 5.x 문서로 쓴 규칙을 3.x 저장소에 쓰니 틀린 링크가 5,863건 생겼다. 사람이 고친 규칙이었다 | 버전 범위 (3.1) |

**한계:** 실제 라이브러리 셋은 모델이 이미 알고 있었을 것이다. 규칙의 형식은 시험 뒤에 바꿨으므로(3.2) 0단계에서 다시 잰다.

## 3. 규칙 묶음 (pack)

JSON 파일 하나가 묶음 하나다. 기본 제공 묶음과 로컬 묶음은 형식이 같고 같은 길로 읽힌다.

```json
{
  "format": 1,
  "name": "tanstack-query",
  "packages": { "@tanstack/react-query": ">=4 <6", "@tanstack/query-core": ">=4 <6" },
  "optionsKey": "queryKey",
  "points": [
    { "call": "useQuery", "role": "read", "compare": "cells", "key": "queryKey", "options": true },
    { "method": "invalidateQueries", "on": ["useQueryClient", "QueryClient"], "role": "write",
      "compare": "cells", "key": ["queryKey", 0], "prefix": "exact", "optional": true, "distinct": true },
    { "method": "getQueriesData", "on": ["useQueryClient", "QueryClient"], "role": "noted" }
  ],
  "values": [{ "call": "queryOptions", "is": "argument" }],
  "ignores": { "useQueryClient": "클라이언트를 줄 뿐 상태를 읽지 않는다" },
  "gaps": ["useQueries 의 배열 안에 적은 키"],
  "sources": ["docs/framework/react/guides/query-invalidation.md"]
}
```

### 3.1 묶음의 칸

| 칸 | 뜻 |
|---|---|
| `packages` | 규칙이 맞는 패키지와 버전 범위. 파일에서 가장 가까운 `package.json` 부터 위로 올라가며 그 패키지를 찾아 견준다. 범위 밖이면 그 묶음을 쓰지 않고 출력에 적는다 |
| `points` | 상태를 읽고 쓰는 곳 |
| `values` | 라이브러리의 함수가 만드는 값. 지금 `value-packs.mjs` 의 행과 같다 |
| `ignores` | 규칙을 **일부러** 두지 않은 함수와 이유. 빠뜨린 것과 구별하려고 둔다 |
| `gaps` | 형식으로 적지 못한 것. 이 묶음이 걸린 답에 함께 나온다 |
| `sources` | 약속을 확인한 문서 |

RTK 와 NgRx 처럼 규칙을 나눠 쓰는 라이브러리는 한 묶음의 `packages` 에 함께 적는다.

### 3.2 `points` 의 행

호출을 정규식이 아니라 **무엇에서 왔는지**로 적는다.

| 칸 | 뜻 |
|---|---|
| `call` | 패키지가 내보내는 함수. 이름을 바꿔 import 해도 따라간다 |
| `method` + `on` | `on` 에 적은 함수가 만들었거나 그 타입인 객체의 메서드 |
| `property`, `variable` | 객체의 속성(`providesTags`), 이름 관례가 있는 변수(`selectTodos`) |
| `role` | `read`, `write`, `both`, `noted`. `noted` 는 링크를 만들지 않고 «읽지 않은 곳»으로 남긴다 |
| `compare` | `cells`(배열을 칸마다), `whole`(글자 전체), `path`(경로), `action`(액션의 type), `declaration`(선언 자체, 7절) |
| `distinct` | 출처를 모를 때도 이 이름이면 이 라이브러리로 본다. 다른 곳에서 쓸 법한 이름에는 쓰지 않는다 |
| `key`, `prefix`, `options`, `optional`, `selector`, `each`, `perArgument`, `named`, `literal`, `follow` | 지금의 `take` 와 같은 뜻 |

`on` 이 필요한 까닭은 SWR 에 있다. `useSWRConfig()` 의 `mutate(키)` 는 키를 받지만 `useSWR()` 의 `mutate(데이터)` 는 받지 않는다. 둘 다 이름은 `mutate` 이고 패키지도 같다. 정규식이 없어지면 느린 패턴으로 추출이 멈추는 위험도 없어진다.

### 3.3 데이터로 두는 까닭

| 안 | 판단 |
|---|---|
| LLM 이 추출 스크립트를 쓴다 | 접는다. 저장소마다 추출기가 달라지고, 생성된 코드를 실행해야 하며, 상수·함수 추적을 매번 다시 만든다 |
| LLM 이 링크를 직접 적는다 | 접는다. 코드가 바뀌면 낡고, 같은 답이 다시 나오지 않는다 |
| LLM 이 규칙 데이터를 쓴다 | **채택.** 형식을 검사할 수 있고, 값을 따라가는 코드(`values.mjs`)를 그대로 쓴다 |
| TypeScript 타입 검사기로 알아낸다 | 접는다. 분석할 저장소에 `node_modules` 가 있어야 하고, 접두 비교 같은 약속은 타입에 없다 |

형식으로 적지 못하는 라이브러리는 `gaps` 에 남긴다. 스크립트로 넘어가는 길은 두지 않는다.

### 3.4 스키마의 주인

스키마는 code-map 이 정하고 `scripts/lib/pack-schema.mjs` 한 곳에 둔다. `packs check` 와 묶음을 읽는 코드가 같은 정의를 쓴다. LLM 은 정해진 칸의 값만 채운다. 모르는 칸이나 정해지지 않은 값이 있는 묶음은 거부한다.

| | code-map 이 정한다 | 묶음을 쓰는 LLM 이 정한다 |
|---|---|---|
| 칸 | 이름과 뜻 | 어떤 함수가 어디에 드는지 |
| 비교 방식 | `compare` 의 다섯 값과 그 동작 | 그중 하나 |
| 키를 따라가는 법 | 전부 | 관여하지 않는다 |

칸을 늘리는 기준은 셋이고, 모두 맞아야 한다.

1. 서로 다른 라이브러리 둘 이상의 `gaps` 에 같은 한계가 적혔다.
2. 라이브러리 이름을 대지 않고 칸의 뜻을 한 문장으로 쓸 수 있다.
3. 있는 칸을 묶어서는 적을 수 없다.

늘릴 때는 code-map 의 판을 올린다. 있던 묶음의 뜻이 달라질 때만 `format` 을 올린다. 선택 칸을 더하는 것은 `format` 을 바꾸지 않는다.

## 4. 호출의 출처 — `origins.mjs`

### 4.1 무엇을 보나

호출된 함수나 그 앞의 객체가 어디서 왔는지를 한 모듈이 답한다. 파일 안에서 정해지지 않는 것은 식으로 남기고, 그래프가 `names.mjs` 로 선언까지 따라가 정한다.

| 코드 | 출처 |
|---|---|
| `import { x } from 'lib'` | 패키지 `lib` 의 `x` |
| `const c = useQueryClient()`, `const { mutate } = useSWRConfig()` | 그 함수를 준 패키지와 함수 이름 |
| `(client: QueryClient) => …` | 타입을 준 패키지와 타입 이름 |
| `import { queryClient } from './client'` | 선언을 따라가 `new QueryClient()` |
| 파일에서 만든 함수, import 도 선언도 없는 클래스(`new Map()`) | 다른 곳 |
| 타입 없는 매개변수, 상태에서 꺼낸 값 | 모름 |

### 4.2 얼마나 알 수 있나

쿼리 클라이언트의 메서드 호출 1,465곳(제품 코드)을 셌다.

| 저장소 | 호출 | 그 파일만 봐도 아는 것 |
|---|---|---|
| fullstackhero | 170 | 170 |
| novu | 455 | 455 |
| bulletproof-react | 38 | 37 |
| actual | 31 | 30 |
| social-app | 386 | 346 |
| docmost | 385 | 218. 나머지 167은 저장소의 다른 파일에서 import 한 것이라 선언을 따라가야 한다 |

HTTP 의 `x.get()` 은 사정이 다르다. `this.http` 나 `a.b.get()` 이 많아 출처만으로는 정하지 못한다. 그래서 HTTP 규칙의 URL 꼴 검사는 남긴다.

### 4.3 셋으로 나눈 답

| 출처 | 하는 일 |
|---|---|
| 그 패키지 | 지점으로 삼는다 |
| 다른 곳 | 버린다 |
| 모름 | `distinct` 면 지점이다. 아니면 키가 아는 키로 풀릴 때만 지점이고, 풀리지 않으면 `unsure` 로 센다 |

`unsure` 는 묶음과 함수 이름마다 개수와 예 하나를 `graph.json` 에 남긴다. 한 곳씩 `unresolved` 에 넣으면 상관없는 `dispatch` 로 목록이 찬다. `unsure` 가 있으면 `coverage` 는 빠짐없이 읽었다고 말하지 않는다.

이 규칙 하나가 지금의 잘못 잡힘 셋을 대신한다. `msw` 의 `http.get` 은 다른 패키지이고, 파일에서 만든 `dispatch` 는 다른 곳이다. 상태에서 꺼낸 `Map` 은 출처를 모르므로, HTTP 규칙에 «글자에 `/` 가 없고 첫 값도 모르면 URL 이 아니다»를 더한다.

## 5. 로컬 묶음을 만들고 쓰는 길

### 5.1 흐름

```
extract ──▶ packs todo ──▶ (LLM 이 타입과 문서를 읽고 pack.json, examples.json 을 쓴다)
                                   │
               고친다 ◀── packs check ──▶ packs try ──▶ packs add ──▶ extract
```

| 명령 | 하는 일 |
|---|---|
| `packs list` | 묶음마다 기본인지 로컬인지, 이 저장소에 쓰였는지, 버전 때문에 빠졌는지 |
| `packs todo [--package P]` | 저장소가 쓰는 패키지의 함수와 메서드 가운데 `points`, `values`, `ignores` 어디에도 없는 것과 사용 횟수, 예 한 줄 |
| `packs check FILE` | 형식, 예제, 빠진 함수를 검사한다. 하나라도 걸리면 종료 코드 1 |
| `packs try FILE` | 저장하지 않고 이 저장소에 써 본다. 늘고 준 링크, 표본 20개와 양쪽 코드 |
| `packs add FILE` | 검사를 다시 돌리고 저장한다 |

LLM 이 늘 이 길을 밟지는 않는다. 질문이 상태 흐름에 관한 것이고, 그 흐름에 걸린 패키지가 `todo` 에 있을 때만 한다. 이 판단은 SKILL.md 에 적는다.

### 5.2 `check` 가 보는 것

- **예제:** 행마다 이어져야 하는 예와 이어지면 안 되는 예가 하나 이상 있어야 한다.
- **빠진 함수:** 저장소가 그 패키지에서 import 해 부르는 함수와, 그 패키지에서 온 객체에 부르는 메서드는 모두 `points`, `values`, `ignores` 가운데 하나에 있어야 한다. `queryOptions` 와 `createFeature` 가 여기서 걸린다.
- **버전:** `packages` 의 범위에 이 저장소의 버전이 들어야 한다.

### 5.3 `try` 가 보이는 것

예제는 쓴 이의 오해까지 옮긴다. SWR 규칙은 자기 예제를 모두 통과하고도 틀렸다. 그래서 실제 코드에서 생긴 링크를 본다.

- 표본은 키마다 고르게 뽑고, 쓰는 줄과 읽는 줄을 나란히 보인다.
- 값을 모르는 칸(`:param`)만으로 이어진 링크를 먼저 뽑는다. SWR 의 틀린 링크가 이 꼴이었다.
- 쓰는 곳 하나가 읽는 곳의 절반 넘게 닿으면 경고한다.

표본의 판정은 LLM 이 한다. 틀린 것이 하나라도 있으면 규칙을 고치고 다시 뽑는다.

### 5.4 어디에 두나

`~/.claude/code-map/packs/<이름>.json` 과 `<이름>.examples.json`. 캐시 폴더 밖이라 용량 정리에 지워지지 않는다.

- 분석할 저장소에는 쓰지 않는다. 저장소 안에 묶음이 있어도 스스로 읽지 않는다. 남의 저장소가 분석 결과를 바꿀 수 있기 때문이다.
- 같은 패키지의 기본 묶음이 있으면 로컬 묶음이 이긴다. 출력에 그렇게 적는다.
- 묶음에는 저장소의 이름, 경로, 코드를 적지 않는다. 예제는 `todos` 같은 일반 이름으로 쓴다. 나중에 기본 묶음으로 옮길 때 그대로 공개된다.

### 5.5 출력

로컬 묶음으로 만든 링크에는 `by: "<이름>"` 을 붙이고 그림의 라벨 끝에 `*` 를 단다. 범례와 `gaps` 는 그림 아래에 한 번 적는다.

### 5.6 캐시

지금은 플러그인 코드의 해시(`extractorSalt`) 하나로 facts 전체를 버리거나 쓴다. 묶음을 고칠 때마다 전부 다시 읽지 않도록 파일마다 «이 파일에 쓰인 묶음의 해시»를 함께 적는다. `planFacts` 는 blob 과 이 해시가 모두 같을 때만 다시 쓴다. 워커에는 묶음을 `workerData` 로, 파일마다 쓸 묶음의 이름을 소스와 함께 보낸다.

## 6. 라이브러리와 상관없는 것

코드를 읽는 힘은 플러그인에 남는다. 한 번 고치면 모든 묶음이 이득을 본다.

| 할 일 | 시험판에서 |
|---|---|
| 반복 변수를 푼다: `for (const k of KEYS)`, `KEYS.map((k) => …)`, `forEach` | novu 에서 링크 138건. 대부분 이벤트 구독이다. 틀린 HTTP 링크 1건이 섞였다 |
| barrel 을 접을 때 이름을 끝까지 따라간다: 타입만 가져온 이름, 작은 `index.ts` 의 `export *`, 패키지에서 다시 내보낸 이름 | novu 에서 못 따라간 import 가 3,297건에서 1,117건으로 줄었다. 비공개 React 앱에서는 한 창의 `skeleton --fold-barrels` 이벤트가 112개에서 6개가 됐고, 여섯 모두 그 창의 것이었다 |

반복 변수가 내는 키는 «여럿 중 하나»가 아니라 «모두»이므로 `inferred` 로 낮추지 않는다. 한도도 4개가 아니라 16개로 둔다. barrel 시험판은 타입만 가져오는 import 문을 처리하지 못해 social-app 에서 못 따라간 import 가 조금 늘었다(1,299 → 1,310). 구현할 때 함께 푼다.

## 7. 선언이 키인 상태

Jotai 의 atom 과 Zustand 의 store 에는 글자 키가 없다. 같은 선언을 쓰는 것이 곧 같은 상태다. `compare: "declaration"` 은 이름을 `names.mjs` 로 따라가 `파일#이름` 을 키로 쓴다.

docmost 의 Jotai 로 시험하니 이름은 잘 이어졌지만 atom 49개에서 링크가 3,533건 나왔다. `const [x] = useAtom(a)` 처럼 읽기만 하는 곳을 쓰는 곳으로도 셌기 때문이다. 그래서 행에 `result` 칸을 둔다. `{ "role": "write", "result": 1 }` 은 구조 분해에서 둘째 값을 받을 때만 쓰는 곳으로 친다.

Zustand 는 `setState` 까지만 쓰는 곳으로 안다. `useStore((s) => s.add)` 로 꺼낸 함수를 부르는 것은 읽기와 구별하지 못하므로 `gaps` 에 적는다.

이 종류는 선언 파일을 거쳐 import 로도 이어져 있어 급하지 않다. 마지막 단계에 두고, `result` 를 넣고도 atom 하나에 링크가 평균 20건을 넘으면 만들지 않는다.

## 8. 순서

단계마다 테스트를 먼저 쓴다. 각 단계는 따로 내보낼 수 있다.

| 단계 | 하는 일 | 끝난 조건 |
|---|---|---|
| 0 | 3.2 의 형식으로 시험을 다시 한다. 라이브러리마다 세 번, 지어낸 라이브러리를 둘로 늘린다 | 5.2 와 5.3 의 검사를 거친 규칙이 기존 제품 코드 링크의 95% 이상을 찾고, 표본에 틀린 링크가 없다. 못 미치면 여기서 멈추고 1, 2단계만 한다 |
| 1 | 6절의 둘 | `link-forms.mjs` 의 새 행이 통과한다. 늘어난 링크의 표본에 틀린 것이 없다 |
| 2 | `origins.mjs` 와 `unsure` | 4.3 의 셋이 사라진다. 그 밖의 링크는 줄지 않는다 |
| 3 | 상태 규칙 24행과 값 규칙 11행을 `scripts/packs/*.json` 으로 옮기고 읽는 코드를 만든다 | `link-baseline.json` 과 `state-corpus.json` 이 그대로다 |
| 4 | `packs` 명령, 로컬 묶음, 파일별 캐시, SKILL.md 의 절차 | 규칙이 없는 라이브러리 하나를 새 세션이 SKILL.md 만 보고 끝까지 추가한다 |
| 5 | 선언이 키인 상태. `packs/jotai.json` | 7절의 조건 |

1단계와 2단계는 0단계의 결과와 상관없이 값이 있으므로 먼저 해도 된다.

HTTP, RPC, 이벤트, 테이블 규칙(JS 43행과 다른 언어)은 옮기지 않는다. 라우트 접두사와 마운트가 규칙 밖의 코드와 얽혀 있어 이득보다 일이 크다. 상태 묶음이 자리 잡은 뒤 따로 정한다.

## 9. 정리 — 이 설계로 필요 없어지는 것

**대신하는 단계의 마지막 커밋에서 지운다.** 옛 길과 새 길을 함께 두면 어느 쪽이 답했는지 알 수 없고, 예외가 양쪽에서 는다. 지우기 전에 새 코드만으로 기준값이 맞는지 본다.

### 9.1 지우는 코드

| 지울 것 | 있는 곳 | 대신하는 것 | 단계 |
|---|---|---|---|
| `take.sure`, `CASE_SURE`, `DISPATCH_SURE`, `unsure` 계산 | `point-packs.mjs`, `points.mjs` | 출처의 셋 나눔과 `distinct` | 2 |
| `HOLDERS`, `keepers`, `held`, `holds()` | `point-packs.mjs`, `points.mjs`, `graph.mjs` | «import 도 선언도 없는 클래스» 규칙. 클래스 이름 목록이 필요 없다 | 2 |
| `sourcesOf`, `around.sourceOf`, `s.source` | `points.mjs` | `origins.mjs` | 2 |
| 상태 규칙 24행과 묶음 상수(`QUERY`, `OPTIONS`, `ACTION`, `SWR`, `STORE`, `DOCUMENT`, `ACTION_CASE`, `DISPATCH`) | `point-packs.mjs` | `packs/*.json` | 3 |
| `VALUE_ROWS` 11행, 그 뒤 `value-packs.mjs` 파일 | `value-packs.mjs` | `packs/*.json` 의 `values` | 3 |
| `OPTIONS_KEY` 상수 | `value-packs.mjs`, `values.mjs` | 묶음의 `optionsKey` | 3 |
| `CELL_SCOPE`, `WHOLE_SCOPE`, `ACTION_SCOPE` 로 비교 방식을 가르는 곳 | `points.mjs`, `graph.mjs`, `link.mjs` | 지점이 들고 다니는 `compare`. 키 앞의 `query/`, `swr/` 는 보이는 이름으로만 남는다 | 3 |
| `GRAPHQL_TAG`, `options` 의 패키지 정규식 | `points.mjs`, `point-packs.mjs` | 출처와 `packages` | 3 |
| `also` | `point-packs.mjs`, `points.mjs` | 상태 규칙은 묶음에서, HTTP 규칙은 표에서 따로 읽으므로 한 호출이 두 종류의 지점이 되는 것이 기본이 된다 | 3 |

`maybe` 는 남는다. HTTP 와 이벤트 규칙의 `literal` 이 같은 칸을 쓴다. 2단계가 끝나면 상태 쪽에서 붙이는 두 곳만 없어진다.

### 9.2 고치는 테스트와 도구

| 대상 | 할 일 | 단계 |
|---|---|---|
| `points.test.mjs` 의 `MATCH_FIELDS`, `values.test.mjs` 의 `VALUE_FIELDS` | 뒤의 것은 `pack-schema.mjs` 로 옮기고 지운다. 앞의 것은 남은 규칙을 지키므로 둔다 | 3 |
| `link-forms.mjs`, `link-form-gaps.mjs` | 둔다. 규칙이 어디에 있든 지켜야 할 결과다 | - |
| `library-contract.test.mjs` | 둔다. 라이브러리를 실제로 돌려 약속을 확인하므로 기본 묶음의 검사가 된다. 표를 직접 읽던 곳만 묶음을 읽게 한다 | 3 |
| `kept-facts.mjs` 의 `TABLES`, `READERS` | 묶음 파일을 JS 의 표로 더한다. 빠뜨리면 규칙을 고쳐도 옛 facts 로 통과한다 | 3 |

### 9.3 고치는 문서

| 대상 | 할 일 | 단계 |
|---|---|---|
| `integration-links.md` | TanStack Query, SWR, 액션을 설명한 세 항목을 비교 방식의 설명으로 줄이고, 라이브러리마다 다른 점은 묶음 파일로 옮긴다. 마지막 줄의 «행 형식은 `point-packs.mjs` 가 정한다»도 고친다 | 3 |
| `point-packs.mjs` 머리 주석 | 상태에만 쓰던 칸(`selector`, `named`, `sure`, `each`, `options`)의 설명을 지운다 | 3 |
| 묶음의 형식 문서 `references/library-packs.md` | 새로 쓴다. LLM 이 읽는 문서이므로 예제와 고르는 기준을 함께 둔다. SWR 에서 틀린 `cells` 와 `whole` 의 차이를 예로 든다 | 4 |
| `plugins/code-map/CLAUDE.md` | 다시 읽는 범위의 설명에 묶음 파일을 더한다 | 3 |
| 선행 설계의 9절 | «만들지 않는 것»의 반복 변수와 Zustand·Jotai 행에 이 문서의 링크를 단다 | 1, 5 |

### 9.4 정리가 끝났는지 보는 법

- 테스트 하나가 `scripts/lib` 에 상태 라이브러리의 이름(`tanstack`, `swr`, `ngrx`, `reduxjs`, `jotai`)이 남지 않았음을 지킨다. NestJS·Next 처럼 HTTP 규칙에 필요한 이름은 대상이 아니다.
- 단계마다 지운 줄과 더한 줄을 커밋에 적는다. 2단계와 3단계에서 `points.mjs` 와 `point-packs.mjs` 가 함께 줄지 않으면 옛 길이 남은 것으로 보고 다시 본다.

## 10. 위험

| 위험 | 대응 |
|---|---|
| `extract` 가 느려진다. 이전 작업에서 이미 한도 10% 가운데 9.9% 를 썼다 | 출처는 규칙이 이름으로 고른 호출에서만 계산한다. 단계마다 0.16.0 과 견줘 재고, 모든 단계를 합쳐 5% 를 넘지 않게 한다 |
| 라이브러리 문서에 지시문이 섞여 있다 | 묶음은 데이터뿐이고 실행되지 않는다. SKILL.md 에 문서를 자료로만 읽으라고 적는다. `sources` 로 무엇을 봤는지 남긴다 |
| 로컬 묶음이 사람마다 달라 같은 저장소의 그림이 다르다 | 그림의 출처 줄에 쓴 로컬 묶음의 이름과 해시를 적는다 |
| 묶음이 낡는다 | 버전 범위 밖이면 쓰지 않는다. 범위 안에서 새 함수가 생기면 `packs todo` 에 나온다 |
| 형식이 바뀐다 | `format` 이 다르면 읽지 않고 고치는 법을 알린다. 옛 형식을 함께 읽는 코드는 두지 않는다 |

## 11. 만들지 않는 것

| 뺀 것 | 이유 |
|---|---|
| 묶음을 저장소에 커밋해 팀이 나눠 쓰기 | 5.4 의 까닭으로 스스로 읽지 않는다. 필요해지면 사용자가 경로를 직접 주는 옵션으로 더한다 |
| 묶음을 자동으로 내려받거나 공유하는 곳 | 검증할 사람이 없다. 쓸 만한 묶음은 플러그인의 기본 묶음으로 옮긴다 |
| 키를 인자로 받는 저장소의 함수 따라가기 | 라이브러리의 약속이 아니라 저장소의 코드다. 공개 React 저장소 7곳의 제품 코드에 16곳 있고 비용이 커서 따로 정한다 |
| 훅이 돌려준 `refetch()` | 자기 훅이 읽은 것을 다시 읽을 뿐이다 |
