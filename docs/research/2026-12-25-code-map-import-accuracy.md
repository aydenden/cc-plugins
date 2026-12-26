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
