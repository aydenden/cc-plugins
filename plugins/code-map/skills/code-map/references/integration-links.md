# 통합 링크 — import 가 잇지 않는 연결

import 가 잇지 않는 파일 사이의 연결 — 프론트 호출과 그 요청을 받는 서버 라우트, RPC·이벤트 발행과 구독, 같은 테이블을 쓰는 ORM 엔티티·쿼리, 같은 키를 쓰고 읽는 프론트 상태, 주입받는 쪽과 구현 — 를 `graph.json` 의 `links` 에 따로 둔다.

## 링크 한 줄

각 링크는 양 끝 파일·줄, 종류(`http`·`rpc`·`event`·`table`·`state`·`di`), 키, 신뢰도(`fact`: 키가 코드에 적혀 있음, `inferred`: 규약으로 채움)를 갖고, 받는 쪽이 둘 이상이면 `ambiguous` 다. 짝을 못 찾은 지점은 이유와 함께 `unresolved` 에, 출처를 몰라 뺀 호출은 라이브러리와 이름마다 개수와 첫 자리로 `unsure` 에, 문법이 못 읽어 지점을 놓쳤을 수 있는 파일은 종류별 `coverage` 의 gaps 에 남는다.

## 주입 (`di`)

방향은 주입받는 파일 → 구현 파일이고 키는 요청한 타입이나 토큰의 이름이다. 지금은 Spring 의 `.java` 파일, ASP.NET 의 `.cs` 파일, NestJS 의 JS·TS 파일만 읽는다.

| 상태 | 조건 | 남는 곳 |
|---|---|---|
| 확정 | 등록에 구현 클래스가 적혀 있다. 프레임워크마다 읽는 등록은 아래에 있다 | `conf: fact` |
| 추정 | 등록에서 클래스를 읽지 못해 상속 관계(`implements`·`extends`, C# 의 `: I`)로 찾았다. 확정이 하나라도 있으면 추정은 올리지 않는다 | `conf: inferred` |
| 후보 | 구현 파일이 둘 이상이다. `List<T>` 로 모두 받는 자리도 여기에 든다 | `ambiguous` |
| 모름 | 저장소의 타입이나 토큰을 요청하는데 구현이 없다. `no-binding` 은 등록도 구현도 없는 것(MyBatis 매퍼, Spring Data 저장소, 등록 없는 `@Optional`), `no-class` 는 등록은 있지만 클래스가 적혀 있지 않은 것, `dynamic-token` 은 `require` 로 불러온 클래스처럼 토큰을 코드에서 읽을 수 없는 것이다 | `unresolved` |

- 요청한 타입이 구현 자신이거나 둘이 한 파일에 있으면 링크를 만들지 않는다. import 간선이 이미 잇는다.
- 패키지에 있는 타입은 저장소에 그 타입의 등록이 있을 때만 잇는다. 저장소의 클래스가 적혀 있으면 확정, 클래스가 안 적혀 있으면 그 타입을 구현한 저장소의 클래스가 추정이다. 등록이 없거나 구현이 저장소에 없으면 잇지 않고 `unresolved` 에도 남기지 않는다. 라이브러리가 같은 타입을 따로 등록했는지는 알 수 없다.
  - Spring 은 import 에 적힌 전체 이름으로 맞춘다. 와일드카드 import 로 들어온 이름은 잇지 않는다. `@ConfigurationProperties` 클래스는 자기 타입으로만 본다.
  - ASP.NET 은 이름과 타입 매개변수 개수로 맞추고, 두 파일을 함께 참조하는 프로젝트가 있어야 잇는다. 이름이 같은 다른 패키지의 타입은 구별하지 못한다.
  - NestJS 에서 라이브러리의 토큰을 요청한 것은 기록하지 않는다.
- 테스트가 아닌 코드에는 테스트의 구현을 잇지 않는다. Spring 은 `src/test`, C# 은 `tests` 나 `Foo.Tests` 같은 폴더, NestJS 는 `*.spec.ts` 같은 파일과 `test`·`e2e` 같은 폴더를 테스트로 본다.
- `@Qualifier`·`@Primary`·프로필·조건, .NET 의 키와 `if` 는 따지지 않으므로 후보에는 실행할 때 빠지는 구현도 있다.
- 등록했지만 요청하는 파일을 찾지 못한 구현은 `unasked` 에 남는다. 프레임워크가 직접 부르는 클래스가 대부분이다.

| | 등록 | 요청 |
|---|---|---|
| Spring | `@Service` 같은 애너테이션, `return new T()` 로 만들거나 구체 클래스를 반환하는 `@Bean` 메서드 | 생성자, `@Autowired` 필드·메서드, Lombok 생성자, `@Bean` 메서드의 인자 |
| ASP.NET | `AddScoped<I, T>()` 와 같은 계열, `typeof(I), typeof(T)`, `sp => new T()`, `ServiceDescriptor`, `AddHttpClient`·`AddHostedService`·`Add…DbContext` | 생성자(인자가 가장 많은 것), `GetService<T>()`, `[FromServices]`, 최소 API 핸들러의 인자 |
| NestJS | `{ provide, useClass·useExisting·useFactory·useValue }`. 팩토리는 돌려주는 값을 부르는 함수까지 따라가 읽는다 | 생성자의 타입, `@Inject(토큰)` 이 붙은 생성자 인자와 속성, 팩토리의 `inject`, `ModuleRef`·`app` 의 `get` |

- ASP.NET 에서는 등록이 보이지 않는 클래스라도 등록된 타입을 생성자로 받으면 주입받는 쪽으로 본다. 메시지 핸들러와 미들웨어가 그렇다. 테스트 코드나 손으로 `new` 하는 클래스도 함께 잡힐 수 있다.
- ASP.NET 에서 `AddSingleton<I>(obj)` 처럼 만든 객체를 넘기면 클래스가 적혀 있지 않으므로 추정이 된다.
- NestJS 의 토큰은 가리키는 선언으로 비교한다. 문자열은 그 값을 담은 상수, enum 멤버, 정적 속성과 같은 토큰이다. 저장소가 `Inject` 를 감싸 만든 데코레이터도 따라간다.
- NestJS 의 팩토리가 주입받은 것을 `new T(인자)` 로 넘기면 `T` 의 파일도 주입받는 쪽이다. 모듈의 가시 범위는 따지지 않는다.
- 다음은 읽지 않는다. Spring 은 XML 이나 라이브러리가 등록한 빈, 전체 이름(`a.b.C`)으로 적은 타입, Kotlin 이다. ASP.NET 은 어셈블리 스캔, `GetService(typeof(T))`, Razor 의 `@inject`, 네임스페이스 없이 선언한 타입이다. NestJS 는 라이브러리의 데코레이터(`@InjectRepository` 등)와 이벤트·커맨드 핸들러다.

애너테이션과 메서드의 이름은 `scripts/lib/di-packs.mjs` 가 정한다.

## 키와 URL 을 푸는 규칙

- 다른 파일에 적힌 키는 선언까지 따라가 푼다. 상수, 객체의 속성, 키 함수, 템플릿 문자열, 클래스 필드, `environment` 의 값, `queryOptions`·`createQueryKeys`·`createActionGroup`·`slice.actions` 가 만드는 값이 그렇다. import 이름을 바꾸거나 `import * as` 로 불러도, 다시 내보내는 파일을 거쳐도 같다. store·slice·thunk 의 이름, RTK Query 태그, 이벤트 이름, HTTP 메서드를 상수로 적은 것도 푼다. 만든 뒤 바뀌는 값은 풀지 않는다.
- 값을 모르는 칸은 `:param` 이다. 첫 칸을 모르면 `dynamic-key` 로 남는다.
- 상태 키(`state`)는 한 앱 안에서만 잇는다. 가장 가까운 `package.json` 이 같거나, 두 패키지에 import 로 함께 닿는 패키지가 있으면 한 앱으로 본다. `package.json` 하나를 나눠 쓰는 Nx·Angular 작업 공간에서는 `project.json` 과 `angular.json` 에 application 으로 적힌 폴더가 앱의 경계다. 다른 앱만 읽는 키는 읽는 곳이 없는 키와 같아 `unresolved` 에 남지 않는다.
- 테스트 파일(`*.test.*`, `*.spec.*`)의 상태는 그 파일 안에만 있다. 서로 다른 테스트 파일끼리는 잇지 않고, 테스트가 키 없이 부른 `refetchQueries()` 도 앱의 쿼리에 잇지 않는다. 테스트가 키를 적어 부른 것은 제품 코드에 잇는다.
- 쓰는 키 가운데 읽는 곳을 찾지 못한 것은 `unheard` 에 남고 `orphans` 명령이 보인다. 링크보다 느슨하게 견준다. 값을 모르는 칸이나 글자 뒤의 값(`/api/folders${query}`)은 무엇이든 될 수 있다고 보아, 맞을 수도 있는 읽기가 있으면 링크는 없어도 여기에 넣지 않는다. `cells` 와 `whole` 로 견주는 키만 보고, 테스트의 읽기는 읽는 곳으로 치지 않는다.
- 상태 키를 견주는 방식은 라이브러리의 묶음(`scripts/packs/*.json`)이 정한다. 어떤 함수가 읽고 쓰는지, 읽지 않는 것(`gaps`)도 거기에 있다. 이 컴퓨터에 둔 묶음(`~/.claude/code-map/packs/`)은 같은 패키지의 기본 묶음보다 먼저이고, 버전이 범위 밖이면 쓰지 않고 그렇게 말한다. 라이브러리가 읽거나 쓴다고 묶음이 말하지만 키를 알 수 없는 호출은 `noted` 로 `unresolved` 에 남는다. 방식이 다른 키는 서로 이어지지 않는다.
  - `cells`(TanStack Query, RTK Query 태그): 배열을 칸마다 견준다. 아래 항목이 그 규칙이다.
  - `whole`(SWR): 키를 쿼리 문자열까지 통째로 견준다. `useSWR(키)` 는 HTTP 호출이기도 하다.
  - `path`(Redux·NgRx 의 store): slice·feature 의 이름을 쓰는 곳은 그 아래를 읽는 셀렉터 전부에 닿는다.
  - `action`(Redux·NgRx 의 액션): 만드는 함수, 클래스의 `type` 필드(`new Load()`), `{ type: 상수 }` 객체를 따라가 타입으로 견준다. 보낸 것이 함수(thunk)로 풀리면 액션이 아니므로 `unresolved` 에 남기지 않는다. 저장소가 만든 `dispatch` 도 라이브러리가 만든 액션이나 처리하는 곳이 있는 타입을 받으면 보내는 곳으로 친다.
  - `declaration`(GraphQL 캐시): 문서의 이름으로 견준다.
- 칸으로 견주는 키에서 `['/api/users']` 는 `['/api/users/roles']` 의 앞부분이 아니다. 객체로 적은 칸과 `id`·`userId`·`did`·`uuid` 처럼 이름이 id 인 값의 칸은 잇지 않는다. 이름으로 알 수 없는 값의 칸은 무엇과도 맞으므로, `['todos', filter]` 는 둘 다에 이어진다. `['todos', ...keys]` 의 `keys` 가 매개변수이고 타입에 `[id: string, …]` 처럼 튜플이 적혀 있으면 첫 칸이 글자인 것으로 본다. 이름 붙인 타입은 따라가지 않는다.
- 상태 라이브러리의 호출은 이름이 아니라 출처로 알아본다. import, 변수에 담은 값, 타입, 클래스 필드, `inject(Store)`, 받은 것을 그대로 넘기는 함수를 다른 파일까지 따라간다. 다른 패키지나 저장소가 만든 것이면 뺀다. 출처를 알 수 없으면 `invalidateQueries` 처럼 그 라이브러리에만 있는 이름은 지점으로 치고, `dispatch`·`on`·`mutate`·`select` 처럼 흔한 이름은 출처를 아는 지점과 키가 같거나 라이브러리가 만든 액션을 받을 때만 친다. 나머지는 `unsure` 다. 저장소에 그 라이브러리가 없으면 세지 않는다.
- `ComponentStore` 를 상속한 클래스의 `this.select` 는 자기 상태를 고르는 것이라 `state` 로 치지 않는다.
- `x.get(글자)` 처럼 아무 객체에나 있는 이름은 `x` 가 HTTP 클라이언트로 풀리거나 글자가 URL 꼴일 때만 HTTP 호출로 친다. `new Map()`·`new Headers()` 처럼 언어의 클래스로 만든 객체의 `get` 은 빼고, 적힌 글자에 `/` 가 없고 첫 값도 모르는 `x.get(prefix + '.name')` 은 URL 로 보지 않는다. 그래서 `cy.get('.btn')`, `redis.get('import:…')` 는 `unresolved` 에도 남지 않는다. HTTP 클라이언트로 알려지지 않은 패키지에서 가져온 객체(`msw` 의 `http.get('/api/…')`)는 `unsure` 로 센다.
- `apiFetch('/api/…')` 처럼 저장소의 함수가 받은 경로를 `fetch`·`axios` 로 보내면 그 함수를 부르는 곳을 HTTP 호출로 친다. 감싼 함수를 다시 감싸도 따라가고, 앞에 붙는 base 와 메서드도 함께 푼다. 링크는 추정이다. `api.apiFetch(…)` 처럼 `import * as api` 로 불러도 된다. 파일의 최상위에 선언한 함수만 읽는다. 클래스의 메서드와, URL 이 그 자리에 적혀 있지 않은데 이름에 `fetch`·`request`·`http`·`api` 도 없는 함수의 호출은 읽지 않는다.
- 경로의 글자 바로 뒤에 붙은 값은 쿼리 문자열일 수 있다. `/folders/count${query}` 는 `/folders/count` 라우트가 있으면 그쪽에 잇고, 없으면 칸 전체를 값으로 보아 `/folders/{id}` 에 잇는다.
- 메서드가 실행할 때 정해지는 호출은 같은 경로의 어느 메서드와도 잇는다.
- 밖에서 채우는 필드의 빈 초기값(`@Input() roleId = ''`)은 모르는 값으로 둔다. `private`·`readonly`·`#` 필드의 초기값과 비어 있지 않은 초기값은 그대로 읽는다.
- ASP.NET 의 부모 컨트롤러에 적힌 액션은 상속한 클래스마다 라우트가 하나씩 된다. 추상 클래스 자신은 라우트를 열지 않는다. 그래서 여러 URL 의 링크가 부모의 같은 줄로 모일 수 있다. 상속한 클래스가 저장소에 없으면 `base-unknown` 이다.
- ASP.NET 최소 API 의 그룹은 넘겨받는 메서드까지 따라간다. `group.MapUsers()` 와 `UserEndpoints.Map(group)` 이 부르는 메서드 안의 라우트에 그룹의 접두사가 붙는다. 이름이 같은 메서드는 `using` 과 프로젝트 참조로 좁히고, 그래도 여럿이면 링크 라벨 끝에 `?` 가 붙는다. 저장소 안에서 부르는 곳이 없으면 앱의 루트로 보고 추정으로 잇는다.
- FastEndpoints 는 엔드포인트의 `Configure()` 에 적은 동사와 URL 을 읽는다. 앞에는 `UseFastEndpoints` 의 `RoutePrefix` 와 `Group<T>()` 의 접두사를 붙인다. `Version(…)` 을 쓴 엔드포인트는 버전이 붙는 자리가 설정에 달려 있어 `base-unknown` 이다. 클래스에 붙인 `[HttpGet]` 은 읽지 않는다.
- ASP.NET 의 라우트와 테이블 이름에 쓴 문자열 상수(`[Route(Constants.Prefix)]`)는 다른 파일의 선언까지 따라가 푼다. 상수를 이어 붙인 상수도 된다.
- 라우트 여럿이 한 호출을 받으면 앞에서부터 글자로 적힌 칸이 있는 쪽을 고른다. `/files/trash` 는 `/files/{id}` 에 잇지 않는다.

## 그림과 명령

- path 와 focus --file 은 import 간선과 통합 링크를 함께 건너간다. Mermaid 에서 import 는 `-->`, 확인된 링크는 `==>`, 추정 링크는 `-.->` 이고 라벨은 `종류 키`(동점이면 끝에 `?`, 이 컴퓨터의 묶음이 찾았으면 `*`)다. 따라갈 종류는 `--kinds` 로 고른다. map·hubs·cycles 는 의존 간선만 본다.
- `extract --env VITE_API=/api,…` 는 URL·키를 만드는 환경 변수 값을 준다. `.env` 파일은 읽지 않는다. 준 값은 `graph.json` 에 남아 다음 실행이 그대로 쓰고, 값이 바뀌면 그래프를 다시 만든다.
- `skeleton --from <파일> --out flow.model.mjs` 는 그 파일에서 `--depth` 홉 안에 건너는 키마다 `SEND_…`·`RECEIVE_…` 이벤트를 model.json 그룹별 병렬 영역에 넣은 states 모델을 쓴다. `di` 링크는 따라가기만 하고 이벤트로 만들지 않는다. 규칙은 비워 둔다 — 쓰는 법은 `states-model.md` "통합 지점에서 시작하기".

## 잇지 않는 것

무엇과도 맞아 버리는 것은 잇지 않는다: 경로가 매개변수뿐인 라우트(prefix 를 못 찾은 `/:id`, 루트 `/`)는 `no-literal` 로 unresolved 에 남고, 런타임이 모든 객체에 주는 이벤트(`close`·`error`·`data`·`exit` 등)는 이름이 같아도 잇지 않으며, 클라이언트를 모르는 `x.get('key')` 는 문자열에 `/` 가 있을 때만 HTTP 호출로 본다. EF 가 마이그레이션마다 쓰는 스냅샷 파일의 테이블 매핑은 읽지 않는다. 다른 서비스의 도메인이 적힌 URL(`https://api.example.dev/users`)은 경로가 같아도 저장소의 라우트에 잇지 않는다. `localhost`, 점이 없는 이름, IP, 예시용 도메인은 저장소의 서버일 수 있어 잇는다. 이름이 같아도 스키마가 다른 테이블은 잇지 않는다.

프레임워크의 행과 그 형식은 `scripts/lib/point-packs.mjs` 가, 상태 라이브러리의 묶음과 그 형식은 `scripts/packs/*.json` 과 `scripts/lib/pack-schema.mjs` 의 머리 주석이 정한다.
