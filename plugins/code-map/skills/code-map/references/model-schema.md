# model.json — 의미 층 스키마

`code-map.mjs extract` 가 알려 주는 경로(`<cache>/<repo-key>/model.json`)에 쓴다. 검증은 `lib/model.mjs` 의 `validateModel` 이 한다. 문제가 있으면 map 이 목록 전체를 보여 주고 종료코드 2 로 멈춘다.

```jsonc
{
  "name": "Shelf",                          // 가장 바깥 상자(시스템) 이름
  "exclude": ["**/test/**", "**/*.test.ts", "scripts/**"],  // 맵에서 뺄 파일(글롭)
  "groups": [                                // 레벨 2: 컨테이너 — 사람이 부를 이름
    { "id": "web", "name": "Website", "summary": "What members see", "paths": ["app/**"] },
    { "id": "server", "name": "Server", "children": [        // 레벨 3: 의미 그룹(3~8개)
        { "id": "api", "name": "API", "paths": ["server/api/**"] },
        { "id": "rules", "name": "Loan rules", "summary": "Who can borrow what", "paths": ["server/rules/**", "lib/loan*.ts"] }
      ], "paths": ["server/**"] },          // 부모의 paths 는 자식에 안 걸린 파일을 받는 그물
    { "id": "shared", "name": "Shared", "quiet": true, "paths": ["lib/**"] }  // 모두가 쓰는 허브: 상자만, 화살표 없음
  ],
  "outside": [                               // 바깥 서비스: extract 의 topExternals 이름에 글롭으로 매칭
    { "id": "stripe", "name": "Stripe", "packages": ["stripe", "@stripe/*"] },
    { "id": "pg", "name": "Postgres", "packages": ["pg", "drizzle-orm*"] }
  ],
  "actors": [{ "id": "members", "name": "Members" }],
  "links": [                                 // 코드가 못 보여 주는 화살표
    { "from": "members", "to": "web", "label": "HTTPS" },
    { "from": "stripe", "to": "api", "label": "webhook" }
  ]
}
```

## 규칙

- **id** 는 groups·outside·actors 전체에서 겹치면 안 된다. 링크의 양 끝은 이 id 중 하나여야 한다.
- 그룹마다 `paths` 나 `children` 중 하나는 있어야 한다.
- **파일 배정:** 자식을 부모보다 먼저 본다. 형제끼리는 트리 순서에서 처음 맞는 그룹이 가진다. 한 파일은 한 그룹에만 속한다.
- **글롭:** `**` 는 폴더를 넘고, `*`·`?` 는 한 폴더 안이다. 경로는 저장소 루트 기준이며 `/` 로 구분한다.
- **열기(`--open`):** 연 그룹은 subgraph 가 되고 그 안의 자식이 보인다. 자식이 없는 그룹을 열면 그 파일들이 보인다.
- **quiet:** 그 그룹의 파일이 낀 import 엣지는 그리지 않는다(상자는 회색으로 남는다).
- **outside 매칭 이름:** JS 는 패키지 이름(`@scope/pkg`, `node` 는 node 내장), Python 은 최상위 모듈, Go 는 `host/org/repo`, Java 는 앞 두 마디(`org.springframework`), Rust 는 crate 이름이다.

## 사실 층이 읽는 것과 못 읽는 것

tree-sitter 문법으로 읽고, 문법이 설치돼 있지 않으면 정규식으로 내려간다. 아래 표에서 "못 읽음"에 해당하는 것은 화살표가 빠질 수 있다. 중요하면 `links` 로 보탠다.

| 언어 | 읽음 | 못 읽음 |
|---|---|---|
| JS/TS | `import … from`, `export … from`, `import '…'`, `require()`, `import()` (상대경로 + 확장자·폴더 `package.json` 의 `main`·index·`.js→.ts`·`.jsx→.tsx`, 그런 파일이 없으면 `.d.ts`), `import(new URL('…', import.meta.url))`, tsconfig/jsconfig `paths` 별칭과 `baseUrl` 기준 경로(가장 가까운 상위 설정, 상대 `extends`), SvelteKit 의 `$lib` 과 `svelte.config` 의 `alias` 중 문자열로 적힌 값(커밋된 `.svelte-kit/tsconfig.json` 이 있으면 그쪽), Nuxt 4 의 기본 별칭(`~`·`@`·`~~`·`@@`·`#shared`·`#server`)과 `nuxt.config` 의 `alias`·`srcDir` 중 문자열로 적힌 값(커밋된 `.nuxt/tsconfig.json` 이 있으면 그쪽), 워크스페이스 패키지(`package.json` `name` → `exports`·`main` 중 저장소에 있는 파일, 없으면 `src/index`), 가장 가까운 `package.json` 의 `imports`(`#name`) | 변수·식으로 만든 경로, import 속성을 붙인 `export … from`, `exports`·`imports` 의 실행 환경별 조건(적힌 순서로 있는 파일을 고른다), `/vite.svg` 같은 루트 절대 경로(정적 자원이라 무시), 패키지 이름 `extends`, `svelte.config` 의 식으로 계산한 `alias` 와 `kit.files.lib`, `nuxt.config` 의 식으로 계산한 `alias`·`srcDir` 와 모듈이 더하는 별칭, Nuxt 가 빌드 때 만드는 `#imports`·`#components`, import 문 없이 쓰는 자동 import |
| Python | `from x import y`, `import x` (루트·`src/`·같은 폴더 기준) | `importlib` 동적 로드, 네임스페이스 패키지 일부 |
| Go | 저장소 안 모듈의 import → 그 패키지의 모든 비테스트 파일. 묻는 파일이 속한 모듈의 `vendor`, 그 모듈, 저장소 루트에 가까운 모듈 순서로 찾는다 | build tag 로 갈리는 파일 |
| Java | `import a.b.C`, `import static`. 같은 패키지의 타입과 `a.b.*` 는 파일이 쓴 이름을 선언한 파일로만 잇는다. 이름이 겹치면 자기 파일, 단일 import, 같은 패키지, 와일드카드 순서다. 전체 이름이 같은 클래스가 여러 모듈에 있으면 폴더가 가까운 쪽이다 | 코드 안에 적은 전체 이름(`a.b.C x`), 상속받은 중첩 타입, 파일 이름과 다른 최상위 타입 |
| Kotlin | `import a.b.C`, `a.b.*`(패키지의 모든 파일) | 같은 패키지 안 암묵 참조 |
| C/C++ | `#include "…"`(옆 → include 루트), `<…>`(루트) | 시스템·생성 헤더(무시) |
| Rust | `mod x;`, `use crate::…`, `use super::…` | `#[path]`, 매크로가 만든 모듈 |
| C# | `using` 네임스페이스 → 그 안에서 파일이 타입 자리에 쓴 이름(멤버 이름 `x.Name`·네임스페이스 조각 제외)을 선언한 파일. 가장 안쪽 둘러싼 네임스페이스가 using 보다 먼저다. `using static A.Type` → `Type` 파일. `global using` 과 `.csproj` 의 `<Using>` 은 그 프로젝트의 모든 파일에 적용한다. 속성 `[Foo]` 는 `Foo` 가 없으면 `FooAttribute` 로 찾는다. 파일이 직접 선언한 타입은 using 에서 찾지 않는다. `.csproj` `ProjectReference` 가 있으면 자기·(전이) 참조 프로젝트 안에서만 잇는다. partial 타입은 (네임스페이스, 이름, 타입 매개변수 수)가 같은 부분끼리 다른 부분의 멤버를 참조할 때 `partial` 간선. using 둘이 같은 이름을 들여오면 양쪽 간선에 `ambiguous` | 별칭 `using X = …` 이 고른 쪽, `global using static`, `Directory.Build.props` 의 `<Using>`, ImplicitUsings, 네임스페이스를 붙여 적은 속성(`[A.Foo]`), 식 안의 완전 수식 이름(`A.B.Type.M()`), `$(…)` 로 만든 `ProjectReference` 경로, 이름만 맞추므로 같은 이름의 지역 변수·멤버를 타입으로 볼 수 있음 |
