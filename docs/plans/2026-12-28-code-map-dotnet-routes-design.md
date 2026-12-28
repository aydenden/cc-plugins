# code-map — ASP.NET 라우트와 테이블

- 상태: **구현 완료.** 지금 동작은 [`integration-links.md`](../../plugins/code-map/skills/code-map/references/integration-links.md) 에 있다
- 작성일: 2026-12-28
- 대상 플러그인: `plugins/code-map` 0.15.1
- 테스트: [`2026-12-28-code-map-link-test-plan.md`](2026-12-28-code-map-link-test-plan.md)

## 1. 풀 문제

서버 라우트의 URL 을 틀리게 읽어서 FE↔BE 링크가 없다. 지점은 찾았고 `unresolved` 도 아니라서 겉으로는 다 읽은 것처럼 보인다.

| 꼴 | 지금 | 쓰는 곳 |
|---|---|---|
| 가. 부모 컨트롤러의 `[Route("api/[controller]")]` 를 물려받는다 | 접두사가 없다. `[controller]` 를 부모 이름으로 바꾼다(`api/BaseApi`) | Kavita 컨트롤러 52개 중 43개 |
| 나. `[HttpGet]` 과 `[Route("…")]` 를 한 메서드에 따로 적는다 | URL 이 빈 값이다 | Squidex 258곳, bitwarden/server 3곳, SimplCommerce 2곳 |
| 다. 라우트 그룹을 확장 메서드에 넘긴다: `group.MapGetAuditsEndpoint()` | 그룹의 접두사가 없다 | 그런 메서드가 fullstackhero 178개, Practical.CleanArchitecture 55개, bitwarden/server 27개 |
| 라. 경로 한 칸에 글자와 변수가 섞인다: `v{version:apiVersion}` | 글자 그대로 비교해 `v1` 과 다르다 | fullstackhero 전체 |
| 마. 첫 인자가 핸들러다: `MapPost(CreateItem, "{id}")` | 핸들러 이름을 URL 로 읽는다 | jasontaylordev/CleanArchitecture 15곳 |
| 바. 접두사가 다른 파일의 상수다: `[Route(Constants.PrefixApi)]` | `dynamic-key` | Squidex 2곳. 가와 겹쳐 대부분의 라우트에 걸린다 |
| 사. EF 마이그레이션 스냅샷이 `Migrations/` 밖에 있다 | 생성된 이력끼리 테이블 링크가 생긴다 | fullstackhero 파일 66개, 링크 2,132건 |

**가 하나로 Kavita 가 58/575 에서 575/575 가 된다.** 부모의 속성을 자식에 적어 넣은 사본을 지금 code-map 에 넣어 확인했다.

## 2. 어떻게 푸나

| 꼴 | 방법 | 고치는 곳 |
|---|---|---|
| 사 | 폴더 대신 파일 이름으로 거른다(`*.Designer.cs`, `*ModelSnapshot.cs`) | `point-packs.mjs` |
| 라 | 글자와 `{…}` 가 섞인 칸을 `:param` 으로 본다 | `link.mjs` 의 `segmentOf` |
| 마 | 첫 문자열 인자를 URL 로 본다. 없으면 빈 URL 이다 | `point-packs.mjs` |
| 나 | 메서드의 `[Route]` 를 그 메서드의 `[Http…]` 와 합친다 | `points.mjs` |
| 가 | 컨트롤러 지점이 `[controller]` 를 풀지 않은 채 남기고, 모두 읽은 뒤 부모를 따라가 자식 이름으로 푼다 | `graph.mjs`, 새 `routes.mjs` |
| 바 | 가와 같은 자리에서 상수의 선언을 찾는다 | `routes.mjs` |
| 다 | 확장 메서드를 라우터로, 부르는 자리를 마운트로 본다. `link.mjs` 에 있는 마운트 처리를 그대로 쓴다 | `points.mjs`, `point-packs.mjs` |

- **부모를 찾는 일은 새로 만들지 않는다.** DI 가 쓰는 `supers` 와 `typeFinder` 가 이미 C# 의 상속과 이름을 푼다.
- **규칙은 ASP.NET 의 것을 따른다.** 자식에 `[Route]` 가 하나라도 있으면 부모 것은 쓰지 않는다. 메서드의 URL 이 `/` 나 `~/` 로 시작하면 접두사를 붙이지 않는다.
- 확장 메서드는 이름만으로 찾으면 섞인다. 부르는 파일의 `using` 으로 좁히고, 그래도 여럿이면 `ambiguous` 다.
- 부모가 저장소 밖에 있으면 그 접두사는 모른다. 조용히 빼지 않고 `base-unknown` 으로 남긴다.

## 3. 만들지 않는 것

| 뺀 것 | 이유 |
|---|---|
| 직접 만든 라우트 속성(`IRouteTemplateProvider`) | 살핀 .NET 저장소 10곳 중 Sonarr 한 곳뿐이다. 생성자에서 조립한 문자열을 풀어야 한다. Sonarr 의 2% 는 그대로 남는다 |
| 이름으로 그룹을 찾는 리플렉션 | jasontaylordev/CleanArchitecture 의 접두사 `api/{클래스 이름}` 이 그렇다. 잘못 읽는 것(마)만 고친다 |
| `UsePathBase` | 배포 설정이다 |
| 요청 객체로 핸들러 찾기(MediatR) | 키가 아니라 타입으로 잇는다. DI 쪽에 가깝다 |
| NestJS 의 전역 접두사와 버전 | .NET 이 아니다. Novu 로 재기만 한다 |

## 4. 끝난 조건

- Kavita 의 명세 요청 575개가 모두 이어진다.
- fullstackhero 에서 스냅샷끼리의 테이블 링크가 0건이다.
- Squidex 와 fullstackhero 의 라우트를 30개씩 뽑아 손으로 읽은 URL 과 같다.
- SimplCommerce 의 FE↔BE 링크 241건 중 맞는 것이 하나도 사라지지 않는다.
