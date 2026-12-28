# 맵 초안 — code-map 통합 링크

2026-12-28 에 승인받아 맵 `cc-4ej` 으로 옮겼다. 그 뒤의 변경은 맵에만 있다. 맵 DB 는 이 저장소의 `.beads`(접두 `cc`)다.

## 헌장

### Destination

React, Angular, ASP.NET 저장소에서 code-map 이 그리는 HTTP·상태·테이블 링크를 믿을 수 있다. 다른 파일에 적힌 키와 접두사를 따라가 잇고, 못 이은 것은 조용히 빠지지 않고 이유와 함께 남는다. 맞는지는 우리 코드와 무관한 정답(OpenAPI 문서, TypeScript 심볼, 실제 라이브러리)으로 언제든 명령 하나로 잰다.

### 완료 조건

1. 꼴 표의 모든 행이 기대대로다. 안 되는 것으로 남은 행은 설계 문서의 «만들지 않는 것» 에 있는 것뿐이다.
2. 알아본 지점이 링크, `unresolved`, 이유 있는 제외 중 하나로 끝난다는 테스트가 통과한다.
3. Kavita 의 명세 요청 575개가 모두 서버 라우트에 이어진다(지금 58).
4. Kavita 웹의 `dynamic-key` 가 425곳에서 43곳 이하로 준다.
5. social-app, actual, bulletproof-react, tensorboard 에서 TypeScript 심볼 정답 대비 상태 링크의 재현율이 90% 이상이다.
6. fullstackhero 에서 EF 스냅샷끼리의 테이블 링크가 0건이다.
7. 새로 생긴 링크를 저장소마다 30개 뽑아 판정한 기록이 있고, 틀린 것이 남아 있지 않다. 남겨 둔 저장소도 포함한다.
8. SimplCommerce 241건, dub 88건 중 맞는 링크가 사라지지 않았다. DI 와 import 의 기준값이 그대로다.
9. 지키는 저장소에서 `facts.json` 증가가 15%, `extract` 시간 증가가 10% 안이다.
10. 두 테스트 러너가 모두 통과하고, 버전 두 곳과 문서가 동작과 같다.

### 확정된 결정

- 키를 푸는 공용 층을 둔다. 규칙을 하나씩 늘리지 않는다 — 저장소가 만든 팩토리는 규칙으로 못 푼다(설계 2절)
- 플러그인에 새 의존성을 넣지 않는다 — 후보가 파일을 넘지 못하거나 실행 파일이 필요하다(설계 4절)
- 테스트 전용 라이브러리 6개를 `shared/import-accuracy` 에 넣는다 — 사용자 승인(2026-12-28)
- .NET 라우트도 이 맵에서 고친다 — 사용자 승인(2026-12-28)
- 남겨 둔 저장소(SigNoz, dspace-angular, angular-spotify, bitwarden/server, ErsatzTV)는 마지막 채점 전에 코드를 열지 않는다

### 아직 규정 못 한 것

- 한 저장소의 두 앱이 같은 키를 써서 잘못 이어지는 일이 얼마나 있나. T4 의 수를 보고 정한다
- 테스트 코드와 제품 코드의 링크를 기본으로 막을지. T4 의 수를 보고 정한다
- 확장 메서드 이름이 여러 곳에 있을 때 `using` 만으로 충분히 좁혀지나

### 범위 밖

- Zustand·Jotai·Pinia·MobX — 키가 글자가 아니라 선언이다. 이름 찾기(K1)가 끝난 뒤 따로 정한다
- NestJS 의 전역 접두사와 버전 — Novu 로 재기만 한다
- 직접 만든 라우트 속성, MediatR — .NET 설계 3절

### 이미 실패한 접근

- 환경 변수 `BEADS_DIR` 이 다른 저장소를 가리킨 채 세션이 뜰 수 있다. `bd` 를 그대로 부르면 남의 DB 에 쓴다. 가드는 스스로 벗기지만 직접 부르는 `bd` 는 아니다. `bd where` 로 접두가 `cc` 인지 먼저 보고, 다르면 `env -u BEADS_DIR bd …` 로 부른다
- `grep -r` 로 받아 둔 저장소를 훑으면 느리다. `git grep` 을 쓴다

### 운영 규약

`assets/map-charter.md` 의 고정 문구를 그대로 옮긴다. 덧붙이는 것:

- 작업 브랜치는 `feat/code-map-links` 다. push 는 묶음을 내보낼 때마다 승인을 받는다
- 무거운 검사: 두 러너 전체, `di-corpus`, `import-accuracy-corpus`, 지키는 저장소 채점
- 테스트를 먼저 쓴다. 공개 저장소의 코드는 옮기지 않는다

## 티켓

`T` 테스트, `K` 키 풀기, `N` .NET, `F` 마무리.

| | 티켓 | 앞 티켓 | 주로 고치는 곳 |
|---|---|---|---|
| T1 | 꼴 표와 «조용히 사라지면 실패» 규칙. 지금 안 되는 꼴을 이유와 함께 적는다 | - | `scripts/test/` 새 파일 |
| T2 | OpenAPI 채점(Kavita, Sonarr, Novu) | - | `shared/import-accuracy/` 새 파일 |
| T3 | TypeScript 심볼 채점(bulletproof-react, tensorboard). 표본 30개로 정답을 확인 | - | `shared/import-accuracy/` 새 파일 |
| T4 | 나머지 저장소를 커밋으로 고정하고 합계를 기준값으로 남긴다. **이 수로 뒤 티켓의 크기를 다시 본다** | T2, T3 | `shared/` |
| T5 | 라이브러리 계약. NgRx 가 node 에서 불러와지는지 먼저 본다 | T1 | `shared/import-accuracy/` |
| T6 | 변형 | K2 | `scripts/test/` |
| K1 | `names.mjs` 를 떼어 내고 `renames` 를 모든 JS·TS 에 켠다. 결과는 바뀌지 않는다 | T1 | `graph.mjs`, `injections-nest.mjs` |
| K2 | `* as`, 이름 변경, `on(a, b)` | K1, T3 | `points.mjs`, `graph.mjs` |
| K3 | `exprs.mjs` 와 `values` 사실. 크기 한도를 지킨다 | K1 | `injections-nest.mjs`, `facts.mjs` |
| K4 | `values.mjs`: 키 상수, 함수, 팩토리 객체 | K2, K3 | `points.mjs`, `graph.mjs` |
| K5 | URL 상수와 클래스 필드의 base | K4, T4 | `points.mjs`, `values.mjs` |
| K6 | `value-packs.mjs`: `createAction`, thunk, slice, 그룹. 분해와 감싼 함수 | K4, T5 | `values.mjs` |
| K7 | 클래스 액션, `isAnyOf`, 액션이 아닌 `dispatch` 빼기 | K6 | `values.mjs`, `point-packs.mjs` |
| K8 | `queryOptions`, `createQueryKeys` | K6 | `value-packs.mjs` |
| K9 | SWR `mutate`, NgRx Signals 이벤트 | K6 | `point-packs.mjs` |
| K10 | 감싼 HTTP 호출(`apiFetch`) | K5 | `points.mjs`, `values.mjs` |
| K11 | `di-tokens.mjs` 가 `values.mjs` 를 쓴다 | K7, K8 | `di-tokens.mjs` |
| N1 | EF 스냅샷, 섞인 경로 칸, 순서가 바뀐 `MapPost`(사, 라, 마) | T1 | `point-packs.mjs`, `link.mjs` |
| N2 | 메서드의 `[Route]` 합치기(나) | T2, N1 | `points.mjs` |
| N3 | 물려받은 `[Route]`(가) | N2 | `graph.mjs`, 새 `routes.mjs` |
| N4 | 접두사 상수(바) | N3 | `routes.mjs` |
| N5 | 그룹을 받는 확장 메서드(다) | N3 | `points.mjs` |
| F1 | HTTP 오탐(`cy.get`, `params.get`) | T4, K5 | `point-packs.mjs` |
| F2 | 남겨 둔 저장소 채점과 표본 판정 | 나머지 전부 | 기록 |
| F3 | SKILL.md, README, 참조 문서, 설계 문서의 상태 | F2 | 문서 |

내보내는 묶음은 넷이다: ① N1~N3 ② K1~K2 ③ K3~K5, N4~N5 ④ 나머지. 묶음마다 버전을 올린다.

## 도는 방식

- **T1, T2, T3 은 병렬 웨이브(동시 3개)로 띄운다.** 새 파일만 만들어 서로 겹치지 않는다.
- **그 뒤는 한 번에 하나다.** K 와 N 이 `points.mjs`, `point-packs.mjs`, `graph.mjs` 를 함께 고친다. 나란히 돌리면 충돌을 푸는 비용이 더 크다.
- 순서는 T → N1~N3 → K → N4~N5 → F 다. N3 하나로 Kavita 가 10% 에서 100% 가 되어 가장 싸게 크게 는다.
- 세션 하나가 티켓 2개를 닫고 넘긴다. 25개이므로 세션은 12개쯤이다.
