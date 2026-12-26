# code-map — JS/TS import 추출 정확도

측정일: 2026-12-25 · 대상: `code-map` 0.6.2 · 도구: `shared/import-accuracy/`(정답은 TypeScript 5.9.3 의 파서와 `ts.resolveModuleName`)

```bash
(cd shared/import-accuracy && npm ci --ignore-scripts)
node shared/import-accuracy/import-accuracy.mjs --details /tmp/details.json
```

## 결과

커밋을 고정한 공개 저장소 다섯 곳, 채점한 엣지 12,527개. 저장소를 받아 둔 뒤에는 약 4초 걸린다.

| 저장소 | 정밀도 | 재현율 | 정답 엣지 | import 가 아닌데 읽은 이름 | 채점 제외 |
|---|---|---|---|---|---|
| hono | 99.73 | 100 | 743 | 15 | 34 |
| nest | 97.95 | 100 | 6,541 | 148 | 0 |
| trpc | 99.92 | 100 | 2,543 | 19 | 276 |
| vite | 99.12 | 98.65 | 1,930 | 100 | 9 |
| zod | 100 | 100 | 770 | 4 | 28 |

전후 비교와 순환 검사의 바탕으로 쓸 만하다. 다만 아래 A 는 타입만 잇는 가짜 순환을 만들 수 있어 순환 측정 전에 고쳐야 한다.

## 결함

최소 예제로 하나씩 재현했다.

| | 증상 | 예 | 영향 |
|---|---|---|---|
| A | `export type * from` 을 실행 시점의 의존으로 읽는다. `export type { A } from` 은 제대로 뺀다 | nest 의 `interfaces/index.ts` | 틀린 엣지 대부분(nest 137건 중 표본 전부) |
| B | 다른 언어의 불러오기 함수 이름(`use`, `load`, `alias`, `library`, `source`)을 JS 에서도 import 로 읽는다 | React `use(promise)` | 가짜 외부 패키지 |
| C | import 속성의 값을 import 로 읽는다. 재수출에 속성이 있으면 원래 엣지까지 놓친다 | `with { type: 'json' }` → `json` | 가짜 외부 패키지, 놓친 엣지 1건 |
| D | `import()`·`require()` 인자가 문자열이 아니면 인자 식의 원문이나 그 안의 첫 문자열을 쓴다 | `import(x)` → `x`, `` import(`./${a}/b.js`) `` → `.//b.js` | 가짜 외부 패키지 |
| E | 해석하지 못하는 형태: package.json `imports`(`#name`), `.jsx` 로 적고 `.tsx` 인 파일, 폴더의 package.json `main` | vite 의 테스트용 폴더 | 놓친 엣지 |

A~D 는 모두 `plugins/code-map/scripts/lib/syntax.mjs` 에 있다. B 와 D 는 `CALL_IMPORTS` 를 쓰는 호출 처리 분기가 원인이고, 이 분기는 여러 언어가 함께 쓴다.

vite 의 틀린 파일 12건은 대부분 조건별 `exports`(node, browser, edge)를 시험하는 폴더다. 어느 조건이 맞는지는 실행 환경에 달려 있어 고칠 대상으로 보지 않는다.

## 수치를 읽을 때

- workspace 패키지의 진입점이 빌드 결과물을 가리키면 TypeScript 도 답하지 못한다. 저장소를 빌드하지 않으므로 이런 엣지 347개는 채점에서 뺐다.
- 같은 이름의 `.js` 와 `.ts` 가 나란히 있으면 어느 쪽을 골라도 맞게 본다. TypeScript 는 `.ts` 를, 실행 환경은 적힌 `.js` 를 고른다.
- `import type` 은 양쪽 모두 뺀다. `import { type A }` 는 양쪽 모두 의존으로 센다.
- `.vue`·`.svelte` 파일과 JS 밖의 언어는 재지 않았다.

## 고친 뒤 (2026-12-25)

A~E 를 고치고 다시 쟀다. E 중 폴더의 package.json `main` 은 시험용 폴더에서만 나와 그대로 두었다.

| 저장소 | 정밀도 | 재현율 | import 가 아닌데 읽은 이름 |
|---|---|---|---|
| hono | 99.73 → 100 | 100 | 15 → 0 |
| nest | 97.95 → 99.95 | 100 | 148 → 4 |
| trpc | 99.92 → 100 | 100 | 19 → 0 |
| vite | 99.12 → 99.01 | 98.65 → 98.91 | 100 → 12 |
| zod | 100 | 100 | 4 → 1 |

vite 의 정밀도가 0.11 내려간 것은 `#imports` 를 풀기 시작했기 때문이다. 전에는 놓친 엣지로만 세던 조건별 항목 3건(`#module-sync-enabled` 2건, `#mode` 1건)이 이제 다른 조건의 파일로 이어져 틀린 엣지로도 잡힌다. 조건별 `exports` 와 같은 한계다.

import 가 아닌데 읽은 이름은 286개에서 17개로 줄었지만 목표로 둔 10개에는 못 미쳤다.

- 16건은 타입 자리의 `import('…')` 다. `typeof import('terser')`, `hot?: import('./hot.js').X` 처럼 쓴다. 이 측정에서 새로 드러난 원인이고, nest 의 틀린 엣지 3건도 여기서 나온다. 결함 F 로 두고 따로 고친다.
- 1건은 vite 의 `` import(`./var\u0069ant.js`) `` 다. 이스케이프를 풀지 않고 원문대로 읽는다.

`export … from` 에 import 속성을 붙인 문장은 문법이 파싱하지 못해 여전히 놓친다(vite 1건). `known-gaps.mjs` 에 적었다.

### 결함 F 까지 고친 뒤

타입 자리의 `import('…')` 를 의존에서 뺐다. 값 자리의 것(`await import()`, 타입 표기가 있는 변수의 초기값)은 그대로 읽는다.

| 저장소 | 정밀도 | 재현율 | import 가 아닌데 읽은 이름 |
|---|---|---|---|
| hono | 100 | 100 | 0 |
| nest | 100 | 100 | 0 |
| trpc | 100 | 100 | 0 |
| vite | 99.17 | 98.91 | 1 |
| zod | 100 | 100 | 0 |

`typeof` 없이 호출의 타입 인자로만 쓴 `f<import('./a').T>(x)` 는 문법이 비교식으로 읽어 아직 의존으로 센다. 다섯 저장소에는 나오지 않았다.

## 테스트 러너에 넣기 (2026-12-26)

`shared/test/import-accuracy-corpus.test.mjs` 가 저장소마다 이 측정을 돌려 `baseline.json` 과 비교한다. 전에는 명령을 직접 돌려야만 나빠진 것을 알 수 있었다.

0.5%p 허용치는 없앴다. 엣지가 6,541개인 nest 에서는 32개를 새로 놓쳐도 통과하는 기준이었다. 커밋이 고정돼 있어 결과는 늘 같아야 하므로, 이제 불일치를 파일 이름까지 적어 두고 하나라도 달라지면 실패한다. 고쳐진 항목이 목록에 남아 있어도 실패한다. 지금 목록은 vite 의 38건(놓침 21, 틀림 16, import 가 아닌 이름 1)이고 항목마다 이유가 있다.

규칙을 하나씩 망가뜨린 사본에서 돌려 보았다.

| 망가뜨린 규칙 | 실패한 저장소 |
|---|---|
| `.jsx` 로 적고 `.tsx` 인 파일 찾기 | vite (놓침 2건. 옛 기준이면 통과했다) |
| `export type * from` 빼기 | hono, nest, trpc, vite |
| 타입만 가져오는 문장 빼기 | 다섯 곳 모두 |

전체 node 테스트는 두 번씩 재서 16.4초에서 18.2~18.7초로 늘었다.

## 저장소 종류 넓히기 (2026-12-26)

다섯 저장소는 모두 TypeScript 라이브러리나 도구였다. 종류가 다른 네 곳을 더 쟀다.

| 저장소 | 종류 | 정밀도 | 재현율 | 정답 엣지 | 채점 제외 |
|---|---|---|---|---|---|
| element-plus | Vue 컴포넌트 1,023개 | 100 | 100 | 3,840 | 30 |
| eslint | CommonJS | 99.87 | 99.28 | 1,525 | 0 |
| taxonomy | 경로 별칭을 쓰는 Next.js 앱 | 100 | 95.93 | 270 | 0 |
| shadcn-svelte | Svelte 컴포넌트 2,191개 | 100 | **35.53** (고친 뒤 100) | 7,199 | 18 |

놓친 엣지의 원인은 넷이다.

- **SvelteKit 의 `$lib` (4,641건):** 이 별칭은 `.svelte-kit/tsconfig.json` 에 있고, 그 파일은 빌드할 때 생겨 저장소에 없다. code-map 은 별칭을 커밋된 설정에서만 읽으므로 모두 외부 패키지로 본다. Nuxt 의 `~/` 와 `@/` 도 설정을 `.nuxt` 에 만드는 같은 구조다. 아직 재지 않았다.
- **폴더 `package.json` 의 `main` (6건):** 앞에서는 시험용 폴더에서만 나와 그대로 두었는데, eslint 는 실제 코드에서 `require("../packages/js")` 처럼 쓴다.
- **`baseUrl` 만으로 쓰는 import (11건):** taxonomy 의 `import … from "types"` 다. 가리키는 폴더에는 `index.d.ts` 만 있다.
- **선언 파일만 있는 경로 (3건):** eslint 의 `lib/types` 안에서 `./index` 가 `index.d.ts` 를 가리킨다.

`package.json` 의 `types` 와 `main` 이 서로 다른 파일이면 TypeScript 는 `types` 를 답으로 낸다. eslint 의 `@eslint/js` 2건이 그렇고, 실행되는 파일을 고른 code-map 이 틀린 것은 아니다.

### 정답을 내는 방법

TypeScript 는 `.vue` 와 `.svelte` 를 모른다. `<script>` 블록만 뽑아 읽히고, `./X.vue` 는 `X.vue.ts` 라는 이름으로 있는 것처럼 답해 해석기를 그대로 쓴다. SvelteKit 이 만드는 설정은 문서에 적힌 기본값(`$lib` → `src/lib`)과 `svelte.config.js` 의 `alias` 에 글자로 적힌 값으로 대신한다. 새 라이브러리는 쓰지 않았다.

정규식으로 따로 센 import 와 대조했다. element-plus 는 차이가 없었다. shadcn-svelte 는 정규식에만 잡힌 것이 26건이고 모두 화면에 보여 줄 예제 코드가 든 `registry/examples` 의 파일 여덟 개에 있다.

vite 에도 컴포넌트 파일이 있어 정답 엣지가 1,930개에서 1,962개로 늘었다. 불일치 목록은 그대로다.

element-plus, eslint, taxonomy 는 테스트에 넣었다. 세 곳을 더한 뒤 전체 node 테스트는 18.8초였다.

### `$lib` 을 고친 뒤 (code-map 0.10.1)

code-map 이 `svelte.config` 를 읽어 SvelteKit 이 만드는 설정을 대신한다. shadcn-svelte 의 재현율이 35.53% 에서 100% 가 됐고 불일치는 남지 않았다. 다른 여덟 곳의 결과는 그대로다. shadcn-svelte 도 테스트에 넣었고, 전체 node 테스트는 19.5초였다.

`alias` 의 값은 문자열로 적힌 것만 읽는다. `path.resolve(…)` 처럼 계산하는 값과 `kit.files.lib` 로 옮긴 `$lib` 은 풀지 못한다. 정답 쪽도 이 둘을 모르므로 이 측정으로는 드러나지 않는다.
