# code-map — NestJS 의 DI

측정일: 2026-12-26 · 대상: `code-map` 0.10.4 · 맵: `ccp-5ok` · 앞선 측정: `2026-12-26-code-map-spring-di.md`, `2026-12-26-code-map-aspnet-di.md`

```bash
(cd plugins/code-map && npm ci --ignore-scripts)
(cd shared/import-accuracy && npm ci --ignore-scripts)
node shared/import-accuracy/nest-di.mjs --details /tmp/nest.json   # 저장소가 없으면 받는다
```

## 판정

- **import 는 고칠 것이 없다.** 엣지 53,957개 중 2개를 놓치고 틀린 것은 없다. Spring, ASP.NET 과 달리 문제는 DI 뿐이다.
- **구체 클래스 주입은 이미 이어진다.** 1,835쌍 중 1,831쌍이 닿는다. 저장소 안의 클래스를 받는 주입은 대부분 이 형태다.
- **토큰 뒤의 구현은 이어지지 않는다.** 구현이 다른 파일에 있는 184쌍 중 바로 이어지는 것은 1쌍이다.
- **그 토큰은 거의 다 코드에서 풀린다.** `useClass`, `useExisting`, `useFactory` 를 읽으면 되고, 모듈의 가시 범위는 따지지 않아도 답이 같았다.

## 저장소

| 저장소 | 커밋 | TS 파일 | 모듈 | 고른 이유 |
|---|---|---|---|---|
| nestjs-boilerplate | `9620f159` | 184 | 26 | 추상 클래스를 토큰으로 쓰고 DB 에 따라 구현을 바꾼다 |
| domain-driven-hexagon | `5c2d15a7` | 95 | 3 | `Symbol` 토큰과 포트 |
| typescript-clean-architecture | `5c29c39e` | 246 | 6 | 거의 모든 구현을 `useFactory` 로 만든다 |
| docmost | `b2157aeb` | 2,655 | 49 | 전역 모듈과 동적 모듈, 드라이버를 고르는 팩토리 |
| teable | `bb28f8e7` | 8,986 | 157 | 규모가 크고 `useExisting` 과 `@Optional` 을 쓴다 |
| amplication | `7656495d` | 3,321 | 126 | 모노레포, `forwardRef` |

받아 둔 `nest` 는 프레임워크 자체라 쓰지 않았다.

## import

| 저장소 | 정답 엣지 | 정밀도 | 재현율 | 채점 제외 |
|---|---|---|---|---|
| nestjs-boilerplate | 446 | 100 | 100 | 0 |
| domain-driven-hexagon | 210 | 100 | 100 | 0 |
| typescript-clean-architecture | 1,049 | 100 | 100 | 0 |
| docmost | 8,047 | 100 | 100 | 202 |
| teable | 34,175 | 100 | 99.99 | 1,300 |
| amplication | 10,030 | 100 | 100 | 0 |

놓친 2개는 teable 의 `tsdown.config.ts` 두 개가 `.d.ts` 로 적힌 설정 패키지를 읽는 자리다. 채점에서 뺀 것은 `package.json` 이 빌드 결과물만 가리키는 워크스페이스 패키지다.

## 주입 지점

테스트를 뺀 코드에서 센다.

| 저장소 | 생성자, 타입으로 | 생성자, `@Inject(토큰)` | 생성자, 라이브러리 데코레이터 | 속성 | 팩토리의 `inject` | 팩토리가 넘긴 생성자 인자 | `ModuleRef`, `app.get` |
|---|---|---|---|---|---|---|---|
| nestjs-boilerplate | 38 | 0 | 10 | 0 | 0 | 0 | 6 |
| domain-driven-hexagon | 11 | 4 | 3 | 0 | 0 | 0 | 0 |
| typescript-clean-architecture | 8 | 18 | 0 | 0 | 24 | 21 | 0 |
| docmost | 489 | 34 | 92 | 0 | 5 | 0 | 23 |
| teable | 1,186 | 174 | 45 | 54 | 26 | 14 | 16 |
| amplication | 455 | 75 | 17 | 3 | 7 | 2 | 16 |

"팩토리가 넘긴 생성자 인자"는 `useFactory: (repo) => new CreatePostService(repo)` 의 `repo` 다. 실제로 주입받는 쪽은 `CreatePostService` 인데 데코레이터도 토큰도 그 파일에는 없다.

무엇이 채우는지로 나누면 다음과 같다.

| 저장소 | 구체 클래스 그대로 | 구현 하나 | 구현 여럿 | 등록했지만 클래스가 안 보임 | 등록이 없음 | 읽을 수 없음 | 외부 타입 |
|---|---|---|---|---|---|---|---|
| nestjs-boilerplate | 21 | 0 | 6 | 0 | 0 | 0 | 27 |
| domain-driven-hexagon | 2 | 3 | 0 | 0 | 0 | 0 | 13 |
| typescript-clean-architecture | 3 | 53 | 7 | 0 | 0 | 0 | 8 |
| docmost | 450 | 22 | 2 | 3 | 4 | 16 | 146 |
| teable | 897 | 169 | 25 | 9 | 34 | 1 | 380 |
| amplication | 463 | 1 | 0 | 8 | 0 | 0 | 103 |

- "등록이 없음" 38곳 중 32곳은 `@Optional()` 이다. teable 의 유료판처럼 저장소 밖에서 채우는 확장 지점이다.
- "읽을 수 없음" 17곳 중 16곳은 docmost 가 `require` 로 불러오는 유료 모듈이다. 그 폴더는 저장소에 없다.
- "클래스가 안 보임" 20곳은 설정 객체, 함수, 외부 클라이언트를 등록한 경우다.

### 구현을 바꾸면 주입받는 쪽이 나오나

| 저장소 | 종류 | 쌍 | 지금 바로 이어짐 | 지금 닿음 | 답에 나오는 파일 수(중앙값) |
|---|---|---|---|---|---|
| nestjs-boilerplate | 구체 클래스 | 21 | 21 | 21 | 10 |
| nestjs-boilerplate | 구현 여럿 | 12 | 0 | 0 | 12 |
| domain-driven-hexagon | 구체 클래스 | 2 | 2 | 2 | 14 |
| domain-driven-hexagon | 구현 하나 | 3 | 0 | 0 | 14 |
| typescript-clean-architecture | 구체 클래스 | 3 | 3 | 3 | 23 |
| typescript-clean-architecture | 구현 하나 | 53 | 18 | 18 | 27 |
| typescript-clean-architecture | 구현 여럿 | 14 | 0 | 0 | 21 |
| docmost | 구체 클래스 | 450 | 450 | 450 | 89 |
| docmost | 구현 하나 | 22 | 22 | 22 | 96 |
| docmost | 구현 여럿 | 6 | 0 | 0 | 18 |
| teable | 구체 클래스 | 896 | 851 | 892 | 451 |
| teable | 구현 하나 | 169 | 0 | 164 | 904 |
| teable | 구현 여럿 | 100 | 1 | 92 | 674 |
| amplication | 구체 클래스 | 463 | 342 | 463 | 129 |
| amplication | 구현 하나 | 1 | 0 | 1 | 267 |

구체 클래스인데 바로 이어지지 않는 것은 `index.ts` 를 거치는 경우다. teable 에서 끝내 닿지 않는 4쌍은 주입받는 쪽이 `import type` 으로 적었다.

구현 하나와 여럿에서 닿는다고 나온 수는 그대로 믿으면 안 된다.

- typescript-clean-architecture 의 18쌍은 모두 팩토리의 `inject` 다. 등록하는 모듈 파일이 구현을 import 하니 당연히 이어진다. 실제로 쓰는 쪽 46쌍은 하나도 닿지 않는다.
- docmost 의 22쌍과 teable 의 153쌍은 토큰과 구현이 같은 파일에 있다.
- 팩토리의 `inject` 와 같은 파일에 있는 쌍을 빼면 184쌍이 남고 104쌍이 닿는다. 그중 103쌍이 teable 인데, 모듈끼리 순환 import 로 엮여 구현 하나를 바꾸면 파일 674개(중앙값)가 나온다. 주입받는 쪽을 가려낸 답이 아니다.

### 등록 형태

| 형태 | boilerplate | hexagon | clean-architecture | docmost | teable | amplication |
|---|---|---|---|---|---|---|
| 클래스 그대로 | 20 | 9 | 6 | 121 | 349 | 186 |
| `useClass` | 6 | 4 | 7 | 2 | 3 | 5 |
| `useFactory` | 0 | 0 | 20 | 5 | 14 | 6 |
| 그중 저장소의 클래스가 보임 | - | - | 20 | 3 | 10 | 1 |
| `useExisting` | 0 | 0 | 0 | 0 | 7 | 0 |
| `useValue` | 0 | 0 | 0 | 1 | 2 | 1 |

클래스가 보이는 팩토리도 `new T()` 를 바로 돌려주는 것만 있지는 않다. 아래 형태가 모두 나왔다.

- 다른 함수를 불러 그 안의 `switch` 에서 만든다(docmost 의 저장소 드라이버).
- 만든 것을 포장 클래스에 넣어 돌려준다(`new TransactionalUseCaseWrapper(service)`).
- 클래스를 라이브러리 호출에 넘긴다(`connection.getCustomRepository(TypeOrmPostRepositoryAdapter)`).
- 주입받은 것을 배열로 묶어 돌려준다(teable 의 핸들러 레지스트리).

### 모듈의 가시 범위

Nest 는 자기 모듈, import 한 모듈이 내보낸 것, 전역 모듈 순서로 찾는다. 이 순서대로 찾은 답과 저장소 전체에서 토큰만 맞춰 찾은 답을 비교했다. 여섯 저장소의 모든 지점에서 구현의 수가 같았다. 한 토큰을 모듈마다 다르게 등록한 저장소가 여기에는 없었다. 순서대로 찾지 못한 30곳은 전체에서 찾은 답을 썼다. `app.get` 이나 등록이 보이지 않는 클래스가 여기에 든다.

### `implements` 만 보고 구현을 고르면

저장소의 타입이 적힌 "구현 하나"와 "구현 여럿" 266곳 중 105곳이 등록과 같다. 다른 161곳은 세 가지다.

- 153곳은 teable 의 `PrismaService` 다. 등록은 부모인 `MetaPrismaService` 를 넘기므로 상속 방향이 반대다. 두 클래스는 같은 파일에 있다.
- 7곳은 포장 클래스를 쓰는 팩토리다. `implements` 로는 한쪽만 나온다.
- 1곳은 `implements` 를 적지 않고 `useExisting` 으로 등록했다.

등록되지 않은 클래스가 잘못 섞인 경우는 없었다.

## 고치기 전 DI 채점

설계 문서 `docs/plans/2026-12-26-code-map-di-design.md` 의 7절대로 센다. 주입받는 파일과 구현 파일의 쌍을 한 번씩만 세고, 구현이 요청한 타입과 같은 파일에 있으면 뺀다. 재현율은 import 엣지나 `di` 링크로 **바로** 이어진 쌍의 비율이다. 0.10.4 에는 `di` 링크가 없어 정밀도는 아직 없다.

| 저장소 | 쌍 | 재현율 |
|---|---|---|
| nestjs-boilerplate | 12 | 0 |
| domain-driven-hexagon | 3 | 0 |
| typescript-clean-architecture | 47 | 8.51 |
| docmost | 6 | 0 |
| teable | 116 | 0.86 |
| amplication | 1 | 0 |

typescript-clean-architecture 의 8.51 은 등록하는 모듈 파일과 구현의 쌍이다. 실제로 쓰는 쪽은 하나도 이어지지 않는다.

## DI 를 이은 뒤

`ccp-5ok.10` 에서 NestJS 의 `di` 링크를 만들었다(0.14.0). 같은 커밋의 저장소를 「고치기 전 DI 채점」과 같은 방법으로 쟀다.

| 저장소 | 쌍 | 재현율 0.13.0 → 0.14.0 | 채점한 링크 | 확정의 정밀도 |
|---|---|---|---|---|
| nestjs-boilerplate | 12 | 0 → 100 | 12 | 100 |
| domain-driven-hexagon | 3 | 0 → 100 | 3 | 100 |
| typescript-clean-architecture | 47 | 8.51 → 100 | 47 | 100 |
| docmost | 6 | 0 → 100 | 6 | 100 |
| teable | 116 | 0.86 → 100 | 116 | 100 |
| amplication | 1 | 0 → 100 | 1 | 100 |

추정 링크는 하나도 나오지 않았다. import 의 정밀도와 재현율은 그대로다.

이번에는 정답기가 TypeScript 타입 검사기이고 code-map 은 구문만 읽으므로, 이름이 가리키는 선언은 서로 다른 방법으로 찾아 맞춘 것이다. Nest 의 규칙은 양쪽 모두 직접 만들었다. 양쪽이 모르는 등록 형태가 있으면 함께 놓친다. 저장소마다 링크를 최대 7개씩 뽑아 주입받는 줄을 원문에서 봤고 틀린 것은 없었다.

찾지 못한 요청은 `unresolved` 에 남는다. 아래 수에는 테스트 코드의 요청도 들어 있다.

| 저장소 | `no-binding` | `no-class` | `dynamic-token` |
|---|---|---|---|
| docmost | 3 | 3 | 13 |
| teable | 50 | 9 | 5 |
| amplication | 1 | 7 | 1 |

나머지 세 곳은 0 이다. teable 의 `no-binding` 은 `USER_PLANS_RESOLVER` 처럼 유료판이 채우는 `@Optional` 토큰이 대부분이고, docmost 의 `dynamic-token` 은 `require` 로 불러오는 유료 모듈이다. 처음에는 teable 에서 159건이 나왔다. `registerAs()` 가 만드는 `baseConfig.KEY` 를 저장소의 토큰으로 읽은 탓이었고, 라이브러리의 토큰으로 보게 고쳐 64건이 됐다. 링크 채점에는 걸리지 않아 목록을 읽다가 찾았다.

알고 있는 한계는 둘이다.

- **모듈을 구별하지 않는다.** 같은 토큰을 모듈마다 다르게 등록하면 모두 후보가 된다. 여섯 저장소에는 그런 경우가 없었다.
- **DI 를 읽는 파일을 글자로 고른다.** `@nestjs/` 도 `useClass` 계열의 이름도 없는 파일에서는 요청과 등록을 읽지 않는다. 주입 데코레이터를 다른 이름의 패키지로 감싸 내보내는 저장소라면 놓친다.

추출 시간은 한 스레드로 docmost 가 2.13~2.20초에서 2.26~2.29초, teable 이 13.4초에서 14.9초가 됐다. 저장하는 facts 는 teable 에서 11.1MB 가 12.2MB 로, docmost 에서 2.8MB 가 3.1MB 로 늘었다. 토큰이 될 수 있는 상수와 enum 을 모든 파일에서 적어 두기 때문이다.

teable 을 뺀 다섯 곳은 `di-baseline.json` 에 들어 있고 어긋난 항목은 없다. teable 은 재는 데 30초가 걸려 손으로 잰다.

## 패키지의 토큰

`ccp-5ok.11` 에서 라이브러리의 토큰을 저장소의 클래스로 등록하고 그 토큰을 요청하는 자리를 셌다. 여섯 저장소 모두 0곳이다. 그래서 NestJS 의 동작은 바꾸지 않았고, 라이브러리의 토큰은 지금도 기록하지 않는다.

## 정답을 내는 방법

`nest-oracle.mjs` 가 TypeScript 타입 검사기에 이름의 뜻을 묻고, 모듈 데코레이터를 컨테이너가 훑는 순서로 읽는다. 토큰은 글자가 아니라 선언으로 비교한다. 그래서 `'str'` 과 그 값을 담은 상수, enum 멤버, 클래스의 정적 속성을 같은 방법으로 맞춘다. import 의 정답은 기존 `oracle.mjs` 의 해석기를 그대로 쓴다. `shared/test/nest-oracle.test.mjs` 가 판정을 고정한다. **빌드도 설치도 필요 없고 새 도구도 들이지 않았다.**

앞선 두 측정과 달리 언어 부분은 컴파일러가 직접 답한다. 직접 만든 것은 Nest 의 규칙뿐이다.

한계는 다음과 같다.

- Nest 를 실제로 띄워 맞춰 보지 못했다. 판정 종류마다 표본을 원문과 대조했다.
- 의존성을 설치하지 않아 라이브러리의 타입은 모른다. 라이브러리 이름은 import 한 패키지로만 알아본다.
- `isDocumentDatabase ? A : B` 와 `switch` 는 어느 쪽이 도는지 정하지 않고 모두 후보로 센다.
- `global: options.global` 은 전역으로 본다.
- `commandBus.execute()` 와 `@OnEvent()` 는 DI 가 아니라 메시지로 이어지므로 재지 않았다.
- 토큰 뒤의 구현이 다른 파일에 있는 184쌍 중 116쌍이 teable 에서 나왔다. 저장소마다 고르게 나온 수치가 아니다.

## 설계에 넘기는 것

- 토큰을 등록과 맞추는 것이 전부다. 클래스, 문자열, 상수, enum 멤버, 정적 속성을 같은 토큰으로 볼 수 있어야 한다.
- 모듈의 가시 범위는 처음부터 만들지 않는다. 후보가 여럿이면 여럿으로 보인다.
- 등록에 클래스가 적혀 있으면 확정이다. 팩토리는 돌려주는 값이 부르는 함수까지 따라가야 한다.
- 팩토리가 `new T(인자)` 로 넘긴 것은 `T` 의 파일로 잇는다. 등록하는 모듈 파일은 이미 이어져 있다.
- `@Optional()` 인데 등록이 없는 토큰과 `require` 로 불러온 토큰은 "모름"으로 나와야 한다.
- 추정이 필요한 곳은 적다. 등록했지만 클래스가 안 보이는 20곳은 대부분 클래스가 아니라 값이다.
- 효과는 "닿음"이 아니라 "바로 이어짐"으로 재야 한다. 순환이 큰 저장소에서는 고치기 전에도 닿는다고 나온다.
