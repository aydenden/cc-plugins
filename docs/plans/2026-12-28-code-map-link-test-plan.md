# code-map — 통합 링크 테스트의 큰 그림

- 상태: **구현 완료.** 돌리는 법은 `plugins/code-map/CLAUDE.md` 의 «통합 링크 테스트»에 있다. [`키 풀기 설계`](2026-12-28-code-map-key-resolution-design.md) 의 0단계다
- 작성일: 2026-12-28
- .NET 쪽 설계: [`ASP.NET 라우트와 테이블`](2026-12-28-code-map-dotnet-routes-design.md)
- 대상: `plugins/code-map` 0.15.1

## 1. 왜 먼저 하나

공개 저장소 36개를 받아 라이브러리 사용 꼴을 세고, 그중 26개에 지금의 code-map 을 돌렸다. 고칠 곳이 처음 이슈보다 넓고, 지금 테스트로는 보이지 않는 실패가 많다.

| 찾은 것 | 저장소 | 결과 |
|---|---|---|
| 부모 컨트롤러의 `[Route("api/[controller]")]` 를 물려받는다 | Kavita | 명세의 요청 575개 중 58개만 맞는다. `unresolved` 에는 안 남는다 |
| `baseUrl = environment.apiUrl` 필드에 경로를 붙인다 | Kavita(Angular) | HTTP 호출 425곳이 `dynamic-key` |
| 직접 만든 라우트 속성 `[V3ApiController]` | Sonarr | 240개 중 5개 |
| 앱 전체에 붙는 버전·접두사 | Novu(NestJS) | 60개 중 0개 |
| `MapPost(Handler, "{id}")` 처럼 순서가 바뀐 확장 메서드 | jasontaylordev/CleanArchitecture | 핸들러 이름을 URL 로 읽는다 |
| `apiFetch('/api/…')` 처럼 감싼 호출 | fullstackhero | FE↔BE 링크 0건 |
| `Migrations` 라는 이름이 아닌 폴더의 EF 스냅샷 | fullstackhero | 테이블 링크 2,132건. 대부분 생성된 이력끼리다 |
| 액션이 아닌 `dispatch(fetchX())`(thunk) | mattermost | 상태 지점 1,832개 중 1,785개가 `base-unknown` |
| `cy.get('.btn')`, `params.get('id')` | Spartacus, DSpace 등 | HTTP 호출로 센다 |

놓친 링크만이 아니라 **틀린 링크, 조용한 누락, 막힌 것으로 잘못 센 수**를 함께 재야 한다.

## 2. 다섯 층

| 층 | 답하는 질문 | 정답의 출처 | 도는 때 |
|---|---|---|---|
| 1. 꼴 표 | 이 라이브러리의 이 꼴이 이어지나 | 손으로 적은 기대값 | 늘 |
| 2. 변형 | 같은 뜻으로 고쳐 써도 답이 같나 | 1층의 답 | 늘 |
| 3. 라이브러리 계약 | 키 규칙이 실제 라이브러리와 같나 | 라이브러리를 실행한 결과 | 늘 |
| 4. 공개 저장소 | 실제 코드에서 얼마나 맞나 | OpenAPI 문서, TypeScript 심볼 | 지키는 저장소는 늘, 나머지는 손으로 |
| 5. 비용 | 느려지거나 커지지 않았나 | 기준값 | 손으로 |

### 1층 — 꼴 표

예제 하나는 파일 셋이다: 정의, 읽는 쪽, 쓰는 쪽. 한 행에 라이브러리, 꼴, 기대하는 링크와 `conf`, 기대하는 `unresolved` 를 적는다. 지금 안 되는 행은 `known-gaps.mjs` 처럼 이유와 함께 적어 두고, 고쳐지면 테스트가 알려 준다.

| | 이어져야 하는 것 | 이어지면 안 되는 것 |
|---|---|---|
| React | TanStack Query(배열, 상수, 함수, 팩토리, `queryOptions`), RTK(slice, thunk, RTK Query, `isAnyOf`), SWR | 액션이 아닌 `dispatch`, `Map.get`, 바뀌는 배열(`parts.push`), SWR 의 접두 일치 |
| Angular | NgRx(`createAction`, 그룹, 클래스 액션, `on(a, b)`, 이벤트), `HttpClient` + 필드 base, `httpResource` | `cy.get`, `translate.get`, `FormGroup.get`, `EventTarget.dispatch` |
| .NET | 컨트롤러(물려받은 `[Route]`, 상수 접두사), Minimal API(그룹을 매개변수로 넘김, 인자 순서), FastEndpoints, EF, SignalR | 마이그레이션 스냅샷, 이름만 같은 메서드 |

모든 행에 규칙 하나를 더 건다. **알아본 지점은 링크, `unresolved`, 이유 있는 제외 중 하나로 끝나야 한다.** 조용히 사라지면 실패다.

### 2층 — 변형

이어지는 예제를 기계로 고쳐 쓴 뒤 같은 링크가 나오는지 본다. 손으로 쓰는 예제 수를 늘리지 않고 조합을 덮는다.

- import 이름 바꾸기, `* as` 로 바꾸기, 배럴 거치기, `tsconfig` 별칭 쓰기
- 키를 상수로 빼기, 함수로 감싸기, 클래스 필드로 옮기기
- 파일 이름과 순서 바꾸기

### 3층 — 라이브러리 계약

`createActionGroup({ source, events })` 를 실제로 실행해 나온 `type` 과 우리 계산을 비교한다. 규칙을 우리가 잘못 읽었을 때 1층은 같은 실수를 되풀이하므로 이 층이 따로 필요하다. TanStack Query 의 접두 일치와 SWR 의 정확 일치도 여기서 확인한다.

- 라이브러리는 `shared/import-accuracy` 에만 둔다. 플러그인에는 들어가지 않는다.
- 대상: `@reduxjs/toolkit`, `@tanstack/query-core`, `swr`, `@ngrx/store`, `@ngrx/signals`, `@lukemorales/query-key-factory`
- NgRx 는 Angular 를 함께 설치해야 한다. node 에서 바로 불러와지는지 먼저 확인하고, 안 되면 빼고 1층의 고정 예제로 대신한다.

### 4층 — 공개 저장소

**정답 만들기**

| 대상 | 정답 | 확인한 것 |
|---|---|---|
| 서버 라우트 | 저장소에 커밋된 OpenAPI 문서. 요청마다 가짜 호출을 하나 만들어 닿는지 센다 | Kavita, Sonarr, Novu 에서 채점이 된다(1절의 수) |
| FE → 서버 | 같은 문서. FE 호출이 문서의 요청에 닿는지 본다 | Kavita 는 FE 와 문서가 한 저장소에 있다 |
| 액션, 쿼리 키 | TypeScript 의 심볼. 쓰는 쪽과 읽는 쪽이 같은 선언에 닿으면 이어져야 한다 | 도구는 `shared/import-accuracy` 에 있다. 이 채점은 새로 만든다 |
| EF 테이블, SignalR, MediatR | 없음. 30개씩 뽑아 손으로 판정하고 기록을 남긴다 | - |

OpenAPI 문서에는 숨긴 요청이 빠질 수 있다. 그래서 재현율은 그대로 쓰고, 문서에 없는 라우트는 틀렸다고 하지 않고 따로 센다.

**저장소**

세 무리로 나눈다. «남겨 둔 것»은 만드는 동안 열어 보지 않고 단계가 끝날 때만 잰다. 고친 규칙이 본 저장소에만 맞는지 여기서 드러난다. 이 조사에서 막힌 줄이나 집계는 일부 보았으므로 전혀 모르는 표본은 아니다.

| | 지키는 것 (테스트마다) | 손으로 재는 것 | 남겨 둔 것 |
|---|---|---|---|
| React | bulletproof-react, actual, social-app, dub, docmost(있음) | teable(있음), mattermost | SigNoz |
| Angular | tensorboard, ngrx/platform, Kavita 의 웹 | super-productivity, spartacus | dspace-angular, angular-spotify |
| .NET | Kavita, fullstackhero, SimplCommerce, jasontaylordev/CleanArchitecture | Sonarr, Squidex, Practical.CleanArchitecture | bitwarden/server, ErsatzTV |
| 그 밖 | - | Novu(NestJS) | - |

| 저장소 | 파일 | 읽는 시간 | 고른 이유 |
|---|---|---|---|
| bulletproof-react | 296 | 0.5s | 함수가 돌려주는 `queryOptions(…).queryKey` |
| actual | 1,949 | 4.1s | RTK slice, 키와 `queryOptions` 가 섞인 팩토리 |
| social-app | 2,352 | 5.0s | 키 함수와 `[ROOT_KEY]`. 막힌 `dynamic-key` 408 |
| dub | 2,119 | 3.1s | SWR `mutate` 와 Next 라우트. 지금 이어지는 HTTP 링크 88건을 지킨다 |
| tensorboard | 904 | 2.7s | `import * as actions`, 여러 액션을 받는 `on` |
| ngrx/platform | 880 | 1.2s | 만든 쪽의 예제 앱. 그룹, 이벤트, SignalStore |
| super-productivity | 2,207 | 7.5s | `createAction` 과 그룹을 섞어 쓰는 큰 앱 |
| spartacus | 6,872 | 6.6s | 옛 방식의 클래스 액션, `cy.get` 오탐 |
| Kavita | 2,815 | 20.9s | Angular + ASP.NET + OpenAPI 문서 |
| fullstackhero | 1,677 | 3.8s | React + Minimal API + Mediator + SignalR |
| SimplCommerce | 1,107 | 3.1s | 지금 이어지는 FE↔BE 링크 241건을 지킨다 |
| jasontaylordev/CleanArchitecture | 115 | 0.3s | 순서가 바뀐 `MapPost` |

시간은 7개를 함께 돌린 값이라 혼자 돌릴 때보다 길다.

**고르지 않은 것**

| 저장소 | 이유 |
|---|---|
| supabase, Infisical, twenty, lobehub, gauzy | 받거나 읽기에 너무 크다 |
| plane, outline, excalidraw | 상태가 MobX·Jotai 다. 키 풀기의 대상이 아니다 |
| documenso, langfuse | tRPC 위주다. `trpc` 저장소가 이미 있다 |
| FastEndpoints | 라이브러리 자체다. 쓰는 예는 이미 받아 둔 ardalis/CleanArchitecture 에 있다 |

**빈 곳:** `createQueryKeys`(query-key-factory)를 쓰는 앱은 받은 저장소에 없었다. MassTransit 은 많아야 3곳이다. 둘은 1층과 3층으로만 본다.

### 5층 — 비용

지키는 저장소마다 `facts.json` 크기와 `extract` 시간을 적는다. 크기 15%, 시간 10% 를 넘게 늘면 알린다. 시간은 기계마다 달라 테스트를 실패시키지 않는다.

## 3. 저장소마다 적는 수

| 수 | 뜻 |
|---|---|
| 재현율 | 정답 중 이어진 비율. 종류마다 따로 낸다 |
| 틀린 링크 | 정답에 없는 링크. 확정과 추정을 나눈다 |
| 막힌 수 | `unresolved` 를 이유별로 센다 |
| 잘못 알아본 지점 | `cy.get`, thunk 처럼 그 종류가 아닌 것 |
| 조용한 누락 | 정답에는 있는데 링크도 `unresolved` 도 없는 것 |

기준값은 `di-baseline.json` 과 같은 방식으로 커밋한다. 어긋난 항목을 이름으로 적고 정확히 비교하며, `--update` 로 바꿀 때는 이유를 쓴다. 고치기 전에는 항목이 수백 개라, 한 종류의 구현이 끝날 때 그 종류를 기준에 넣는다. 그 전에는 합계만 지킨다.

## 4. 만드는 순서

| 단계 | 하는 일 | 끝난 조건 |
|---|---|---|
| 0-1 | 꼴 표와 «조용히 사라지면 실패» 규칙 | 지금 안 되는 꼴이 이유와 함께 모두 적힌다 |
| 0-2 | OpenAPI 채점. Kavita, Sonarr, Novu | 1절의 수가 명령 하나로 다시 나온다 |
| 0-3 | TypeScript 심볼 채점. bulletproof-react, tensorboard 부터 | 표본 30개를 손으로 봐서 정답이 맞다 |
| 0-4 | 나머지 저장소를 커밋으로 고정하고 합계를 기준값으로 남긴다 | 지키는 저장소가 40초 안에 돈다 |
| 0-5 | 변형과 라이브러리 계약 | 이어지는 꼴마다 변형이 돈다 |

- 0-1 과 0-2 가 끝나면 설계의 1단계를 시작할 수 있다. 나머지는 함께 간다.
- 0-4 의 40초는 저장소를 나란히 돌릴 때의 목표다. 지금 DI 테스트는 14개에 24초다. Kavita 가 가장 느려, 넘으면 서버 폴더만 읽는다.
- 저장소의 코드는 옮기지 않고 받아서 읽기만 한다. GPL·AGPL 저장소도 그래서 쓸 수 있다.

## 5. 이 조사로 늘어난 할 일

처음 설계에 없던 것이다. 테스트에는 모두 넣는다.

| 할 일 | 갈래 |
|---|---|
| 클래스 필드와 `environment` 의 base URL | 키 풀기 2단계에 넣는다 |
| NgRx 클래스 액션(`ofType(Actions.LOAD)`, `new Load()`) | 키 풀기 3단계에 넣는다 |
| 감싼 HTTP 호출(`apiFetch`) | 키 풀기 뒤. 함수 본문이 `fetch` 에 닿는지 본다 |
| thunk 를 `unresolved` 에서 빼기 | 키 풀기 3단계. 이름을 따라가면 액션이 아님을 알 수 있다 |
| 물려받은 `[Route]`, 순서가 바뀐 `MapPost`, EF 스냅샷 거르기 | .NET 설계 |
| 직접 만든 라우트 속성 | 만들지 않는다(.NET 설계 3절) |
| `cy.get` 같은 오탐 | HTTP 호출 규칙 |
| NestJS 의 전역 접두사와 버전 | 재기만 한다 |
