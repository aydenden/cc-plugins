# code-map — 다른 파일에 정의된 키 풀기

- 상태: **구현 완료.** 지금 동작은 [`integration-links.md`](../../plugins/code-map/skills/code-map/references/integration-links.md), 실제 저장소에서 판정한 기록은 [`표본 판정`](../research/2026-12-28-code-map-link-samples.md) 에 있다
- 작성일: 2026-12-28
- 대상 플러그인: `plugins/code-map` 0.15.1
- 선행 설계: [`2026-12-26-code-map-di-design.md`](2026-12-26-code-map-di-design.md)
- 테스트: [`2026-12-28-code-map-link-test-plan.md`](2026-12-28-code-map-link-test-plan.md)

## 1. 풀 문제

`dispatch(Actions.load())` 와 `useQuery({ queryKey: todoKeys.list(id) })` 의 키는 다른 파일에 적혀 있다. 지금은 파일 하나를 읽을 때 키를 글자로 굳힌다. 그래서 정의를 볼 기회가 없고, 링크가 `base-unknown` 이나 `dynamic-key` 로 끊긴다.

정의(`d.ts`), 읽는 쪽, 쓰는 쪽을 파일 셋으로 나눠 쟀다. 19가지 가운데 3가지만 이어진다.

| 꼴 | 지금 | 단계 |
|---|---|---|
| 이름 그대로 import, `thunk.fulfilled`, 바로 적은 배열 | 이어짐 | - |
| `import * as A` → `A.load`, `A.thunk.fulfilled` | `base-unknown` | 1 |
| `import { load as l }` | `base-unknown` | 1 |
| `on(a, b, reducer)` 의 둘째 액션 | **기록 없음** | 1 |
| 키 상수, 키 함수, 키 팩토리 객체, `[IMPORTED, id]` | `dynamic-key` | 2 |
| import 한 URL 상수로 부르는 `fetch(URL)` | `dynamic-key` | 2 |
| `export const [a, b] = makeActions('…')` | `base-unknown` | 3 |
| 액션을 감싼 함수 `() => inner()` | `base-unknown` | 3 |
| `createActionGroup`, `slice.actions` | `base-unknown` | 3 |
| `queryOptions(…).queryKey`, `createQueryKeys` | `dynamic-key` | 3 |
| SWR `mutate(key)` | **기록 없음** | 4 |

«기록 없음»이 더 나쁘다. `coverage` 가 빠짐없이 읽었다고 말하기 때문이다.

### 얼마나 막혀 있나

| 저장소 | 상태 지점 | 그중 이름이 남아 막힌 것 |
|---|---|---|
| teable | 559 | 420 (HTTP 호출도 878 중 168) |
| docmost | 589 | 136 |
| 비공개 Angular 앱(NgRx) | - | 367. `* as` 318, 분해한 팩토리와 감싼 함수 44, 이름 변경 1, 나머지 4 |
| 비공개 React 앱(TanStack Query) | - | 132. 대부분 키 팩토리 객체 |

- Angular 의 44곳은 이름 변경이 아니다. 저장소가 만든 함수가 `createAction` 여러 개를 배열로 돌려주고, 쓰는 쪽이 분해해 내보낸다(선언 22개). 라이브러리 목록을 늘려서는 풀리지 않는다.
- Java 와 C# 은 라우트와 테이블에 이름이 남은 지점이 네 저장소(mall, halo, eShop, jellyfin)에서 0건이다. 그 뒤 살핀 Squidex 에는 접두사 상수가 2곳 있다(`[Route(Constants.PrefixApi)]`). 접두사 하나가 많은 라우트에 걸리므로 테스트에는 넣고, 만들지는 따로 정한다.

## 2. 두 안

### 가. 규칙을 늘린다

`points.mjs` 에 꼴마다 처리를 더한다. `* as` 는 한 칸 밀고, 키 팩토리는 `id` 가 있는 prefix 지점으로 만든다. 1단계까지는 가장 작다. 그 뒤로는 배열 펼치기, 분해, 감싼 함수가 각각 새 `$` 표기와 예외가 된다. 저장소가 만든 팩토리는 끝내 풀지 못한다.

### 나. 값을 푸는 층을 둔다 — 채택

지점은 키를 **식 그대로** 들고 있고, 파일을 모두 읽은 뒤 한 모듈이 식을 키로 바꾼다. 라이브러리 지식은 «이 호출의 결과는 어떤 값인가»라는 행이 된다.

| 기준 | 가 | 나 |
|---|---|---|
| 이름을 따라가는 규칙의 주인 | `globalNames`, `declarationFinder` 둘 | 하나 |
| 새 라이브러리 | 행 + 새 `$` 표기 | 대개 행 하나 |
| 저장소가 만든 팩토리 | 안 됨 | 됨 |
| 호출하는 쪽이 알 것 | 꼴마다 다름 | `keyOf(file, expr)` 하나 |

재료는 이미 있다. NestJS 의 토큰도 같은 문제라, 식을 데이터로 남기는 `Expr`(`injections-nest.mjs`), 선언을 찾는 `declarationFinder`(`graph.mjs`), 값을 따라가는 `di-tokens.mjs` 가 있다. NestJS 파일에만 켜져 있을 뿐이다.

## 3. 구조

```
파일마다 (facts)                         저장소 전체 (graph)
  points   키를 식으로 든 지점      ─┐
  values   맨 위 상수·함수의 식      ├→ names → values → link → links · unresolved
  renames  지역 이름 → 원래 이름    ─┘              ↑
                                             value-packs (라이브러리 행)
```

| 모듈 | 하는 일 | 인터페이스 |
|---|---|---|
| `exprs.mjs` | 구문 트리를 `Expr` 로 옮긴다. `injections-nest.mjs` 에서 떼어 낸다 | `exprOf(node)`, `valuesOf(root)` |
| `names.mjs` | 이름이 선언된 자리를 찾는다. `graph.mjs` 에서 떼어 낸다 | `declared(file, ref)` |
| `values.mjs` | 식을 키로 바꾼다. 순수 함수다 | `keyOf(file, expr) → { keys } \| { why }` |
| `value-packs.mjs` | 라이브러리 호출이 만드는 값. 데이터만 둔다 | 행 목록 |
| `link.mjs` | 키를 짝짓는다. 비교 규칙은 바꾸지 않는다 | 지금 그대로 |

- `point-packs.mjs` 는 «어디서 읽고 쓰나», `value-packs.mjs` 는 «키가 무엇인가»를 맡는다.
- 다른 언어를 더할 때는 그 언어의 `exprOf` 와 이름 찾기만 만든다. `values.mjs` 는 언어를 모른다. 지금은 JS·TS 하나만 만들고 언어용 인터페이스를 미리 짜지 않는다.

### `Expr` 에 더하는 것

지금은 문자열, 이름, 매개변수, 여럿 중 하나, 함수, `new`, 호출이 있다. 배열(펼치기 포함), 객체, 템플릿 문자열, 호출 결과의 속성과 몇 번째 원소를 더한다. NestJS 는 배열을 «여럿 중 하나»로 읽으므로 그 해석은 `di-tokens.mjs` 쪽에 남긴다.

### `values.mjs` 의 규칙

- **모르는 칸은 `:param` 으로 남기고 나머지를 살린다.** `['todo', 'list', id]` 는 `todo/list/:param` 이다. ESLint 의 `getStaticValue` 는 한 칸만 몰라도 전체를 포기해서 맞지 않는다.
- **첫 칸을 모르면 `dynamic-key` 다.** 아무 키에나 닿는 링크를 만들지 않는다.
- 저장소의 함수를 부르면 인자를 넣어 돌려주는 식을 푼다. 이것으로 키 함수, 분해한 팩토리, 감싼 함수가 함께 풀린다.
- 조건식이나 `return` 이 여럿이면 키도 여럿이고 `inferred` 다. 4개를 넘으면 포기한다.
- 만든 뒤 바뀌는 값은 풀지 않는다(`parts.push(…)`, 재할당). 틀린 키가 나온다. teable 의 키 팩토리에 실제로 있다.
- 깊이와 걸음 수에 한도를 둔다. `todoKeys.list` 가 `todoKeys.all` 을 부르는 것은 되고, 자기 자신으로 돌아오면 멈춘다.
- 액션을 감싼 함수로 이은 링크는 `inferred` 다. 그 밖에 적힌 값만 따라간 것은 `fact` 다.

### `value-packs.mjs` 의 행

| 호출 | 만드는 값 |
|---|---|
| `createAction(type)` | 액션 `type`. 불러도 같은 액션이다 |
| `createAsyncThunk(prefix)` | 액션 `prefix`, 속성 `pending`·`fulfilled`·`rejected` |
| `createActionGroup({ source, events })` | 이벤트마다 액션 `[source] 이벤트`, 속성 이름은 camelCase |
| `eventGroup({ source, events })` | 같다. 속성 이름은 그대로 |
| `createSlice({ name, reducers })` | `.actions` 아래 액션 `name/리듀서` |
| `queryOptions(o)`, `infiniteQueryOptions(o)` | `o` 그대로 |
| `createQueryKeys(def, schema)` | 항목마다 `{ queryKey: [def, 항목, …값] }` |

- `createActionGroup` 의 속성 이름은 이벤트 이름에서 공백을 뺀 것과 대소문자를 가리지 않고 견준다. NgRx 는 단어의 첫 글자만 바꾸는데(`API Loaded` → `aPILoaded`), 15 판 전에는 규칙이 달랐다(`apiLoaded`).
- 행으로 적기 어려운 `createQueryKeys` 는 함수 하나로 둔다. CodeQL 과 knip 도 위치는 데이터로, 만드는 규칙은 코드로 둔다.
- **호출한 이름이 저장소의 함수면 행보다 그 함수의 본문이 먼저다.** `buildCreateSlice` 로 만든 이름은 `createSlice` 로 본다.

## 4. 외부 라이브러리

새 의존성은 넣지 않는다.

| 후보 | 넣지 않는 이유 |
|---|---|
| TypeScript 7 API | 플랫폼별 실행 파일을 자식 프로세스로 띄운다. 분석할 저장소의 `node_modules` 가 없으면 라이브러리 타입도 비어 있다 |
| ts-morph | 12.8MB 이고 위와 같은 한계가 있다 |
| `@eslint-community/eslint-utils`, Babel `evaluate` | 자기 AST 전용이라 다시 파싱해야 한다. import 에서 멈추고 부분 값을 남기지 않는다 |
| tree-sitter 용 값 평가기 | npm 에서 찾지 못했다 |

TypeScript 는 정답을 만드는 데만 쓴다. `shared/import-accuracy` 에 이미 있다.

## 5. 비용

맨 위 상수와 함수 가운데 배열·문자열·호출에 닿는 것만 남기는 시험판으로 쟀다.

| 저장소 | 남는 값 | 값 읽기 / 파싱 |
|---|---|---|
| docmost | 326KB | 0.12s / 1.6s |
| teable (1/4 표본) | 558KB | 0.13s / 2.4s |
| 비공개 Angular 앱 | 253KB (`facts.json` 2.4MB 의 약 11%) | 0.06s / 0.8s |
| 비공개 React 앱 | 678KB (`facts.json` 3.2MB 의 약 21%) | 0.14s / 1.1s |

번역 표 같은 데이터가 크기의 대부분이다(상위 10% 파일이 60~85%). 키가 될 수 없는 큰 객체를 빼서 `facts.json` 증가를 15% 안으로 맞춘다. `extract` 전체 시간의 증가는 10% 안으로 한다.

## 6. 순서

단계마다 테스트를 먼저 쓰고, 끝나면 버전을 올려 내보낼 수 있다.

| 단계 | 하는 일 | 끝난 조건 |
|---|---|---|
| 0 | [테스트 계획](2026-12-28-code-map-link-test-plan.md) 의 0-1 과 0-2. 나머지는 1단계와 함께 간다 | 지금 상태가 기준값으로 남는다 |
| 1 | `names.mjs` 를 떼어 내고 `renames` 를 모든 JS·TS 에 켠다. 지점은 `Actions.load` 전체를 들고, 선언을 찾은 뒤 액션과 나머지(`fulfilled`)를 나눈다. `on(a, b, …)` 는 액션마다 지점을 만든다 | 1단계 꼴이 모두 이어진다. DI 기준값이 그대로다 |
| 2 | `exprs.mjs`, `values.mjs`. 상수, 객체, 배열, 키 함수, 템플릿 문자열, 클래스 필드의 첫 값. HTTP 의 URL 상수와 base(`baseUrl = environment.apiUrl`)도 같은 길로 푼다 | 2단계 꼴이 이어진다. 5절의 한도를 지킨다 |
| 3 | `value-packs.mjs` 와 분해, 감싼 함수, NgRx 클래스 액션. thunk 로 풀린 `dispatch` 는 `unresolved` 에서 뺀다. `createAction`·`createAsyncThunk` 의 `id` 처리를 여기로 옮긴다 | 3단계 꼴이 이어진다. `isAnyOf(a, b)` 도 된다 |
| 4 | SWR `mutate`(접두가 아니라 정확히 같은 키), NgRx Signals 이벤트. `integration-links.md`, SKILL.md, README 를 맞춘다 | 문서와 동작이 같다 |
| 5 | `di-tokens.mjs` 가 `values.mjs` 를 쓰게 한다 | DI 기준값이 그대로이고 값을 따라가는 코드가 하나다 |

- 1단계만으로 비공개 Angular 앱의 막힌 367곳 중 약 319곳이 풀릴 것으로 본다. 2단계는 React 앱과 teable 의 대부분이다. 예상이며 단계 끝에 잰다.
- 5단계를 미루면 값을 따라가는 코드가 두 벌로 남는다. 3단계 뒤에 바로 한다.

## 7. 어떻게 재나

- 자세한 것은 테스트 계획에 있다. 아래는 이 설계에 걸리는 것만이다.
- **재현율:** 정답은 TypeScript 의 심볼 해석으로 만든다. `dispatch(X)` 와 `on(X)` 가 같은 선언에 닿으면 이어져야 한다. 타입이 있어야 풀리는 `createActionGroup` 과 `createSlice` 는 고정 예제로 본다.
- **정밀도:** 새로 생긴 링크를 저장소마다 30개씩 뽑아 손으로 확인한다. 틀린 것이 하나라도 있으면 원인을 고치고 다시 뽑는다.
- **막힌 수:** `unresolved` 를 이유별로 세고 기준값과 비교한다.
- **회귀:** `nest-di`, `spring-di`, `aspnet-di`, `import-accuracy` 의 기준값이 바뀌지 않아야 한다.

## 8. 위험

| 위험 | 대응 |
|---|---|
| 한 저장소의 두 앱이 같은 키를 써서 서로 이어진다. 키를 많이 풀수록 는다 | 한 앱 안에서만 잇는다. 가까운 `package.json` 이 같거나, 두 패키지에 import 로 함께 닿는 패키지가 있으면 한 앱이다 |
| 테스트와 제품 코드가 이어진다 | 지금처럼 `--exclude` 로 뺀다. `di` 처럼 기본으로 막을지는 0단계 수치로 정한다 |
| 규칙 표가 프로그램이 된다 | 행의 필드 수를 `MATCH_FIELDS` 처럼 테스트로 묶는다 |

## 9. 만들지 않는 것

| 뺀 것 | 이유 |
|---|---|
| Zustand·Jotai·Pinia·MobX | 키가 글자가 아니라 선언 자체다. 1단계의 `names.mjs` 로 «같은 atom 을 쓰고 읽는 파일»까지는 이을 수 있어 따로 정한다. 재고 나서 만들지 않기로 했다([규칙 묶음 설계](2026-12-29-code-map-library-packs-design.md) 7.1) |
| `useState`, 바뀌는 클래스 필드(`this.x = 응답`) | 한 파일 안의 데이터 흐름이다 |
| `for (const queryKey of KEYS)` | 반복 변수를 풀어야 한다. 비공개 React 앱에 한 곳뿐이다. 그 뒤 novu 에 많아 구현했다([규칙 묶음 설계](2026-12-29-code-map-library-packs-design.md) 6절) |
| Java·C#·Python 의 상수 키 | 드물다(1절). Python 은 재지 않았다 |
| 초기화 시점, 늦은 응답 | `check` 가 볼 일이다 |
