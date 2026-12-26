# code-map: 방향 규칙과 baseline 을 넣을지 잰 것

측정일: 2026-12-26 · 대상: `code-map` 0.9.0 · 도구: `shared/import-accuracy/layer-rules.mjs`

```bash
(cd plugins/code-map && npm ci --ignore-scripts)
node shared/import-accuracy/layer-rules.mjs --details /tmp/layers.json
```

이력을 받아 둔 뒤에는 약 25초 걸린다. 저장소와 이력은 전후 비교 측정과 같다. 저장소마다 층 순서를 적고, 아래층이 위층을 import 하면 위반으로 셌다. 테스트 파일이 끼인 의존은 뺐다.

## 판정

넣지 않는다. baseline 은 튼튼하지만 규칙이 알릴 일이 거의 없다. 여섯 저장소의 1,800커밋에서 층 규칙이 새 위반을 알린 커밋은 2개였다. 그 위반 3건 중 2건은 두 층 사이에 처음 생긴 의존이라 `map --changes` 가 이미 `new` 로 그린다.

## 지금 있는 위반

| 저장소 | 층에 든 의존 | 위반 | 어디서 |
|---|---|---|---|
| hono | 305 | 3 | utils → core 2, utils → features 1 |
| nest | 2,145 | 6 | core → transports 4, core → platforms 1, transports → platforms 1 |
| trpc | 407 | 0 | |
| vite | 686 | 0 | |
| zod | 274 | 1 | core → locales |
| self | 153 | 0 | |

nest 의 층은 패키지마다 적힌 `peerDependencies` 를, trpc 는 core 와 adapters 를 가르는 저장소의 lint 규칙을 따랐다. 나머지는 import 를 보기 전에 폴더 이름만 보고 정했다. nest 의 core 는 microservices 와 platform-express 를 `peerDependencies` 에 적어 두었으므로 위반 6건은 대부분 알고 쓰는 의존으로 보인다.

## 커밋마다 돌렸다면

첫 부모를 따라 저장소마다 300커밋을 하나씩 비교했다. "폴더 규칙"은 층이 거칠어서 위반이 적은 것인지 보려고 둔 가장 촘촘한 규칙이다. 두 폴더가 300커밋 전에 많이 쓰던 방향만 허용한다.

| 저장소 | import 를 더한 커밋 | 층 규칙이 알린 커밋 | 새 위반 | 폴더 규칙이 알린 커밋 | 새 위반 | 그중 `map --changes` 에 안 보이는 것 |
|---|---|---|---|---|---|---|
| hono | 15 | 2 | 3 | 2 | 2 | 0 |
| nest | 12 | 0 | 0 | 0 | 0 | 0 |
| trpc | 57 | 0 | 0 | 5 | 5 | 2 |
| vite | 36 | 0 | 0 | 4 | 7 | 7 |
| zod | 24 | 0 | 0 | 0 | 0 | 0 |
| self | 55 | 0 | 0 | 0 | 0 | 0 |

폴더 규칙으로 바꿔도 import 를 더한 199커밋 중 11커밋만 걸린다. `map --changes` 에 안 보이는 9건은 vite 의 `node` 와 `node/plugins`, `node/server` 사이와 trpc 웹사이트의 화면 파일 사이에서 나왔다. 전부터 양쪽으로 오가던 폴더라 한 방향만 허용하는 규칙을 걸 자리가 아니다. 이런 곳은 `cycles` 가 보여 준다.

## baseline 은 얼마나 버티나

키는 from + to 다. 예전 커밋에서 만든 baseline 을 지금 그래프와 맞춰 봤다.

| 나이 | baseline 위반 | 지금도 같은 키 | 고쳐진 것 | baseline 에 없는 지금 위반 |
|---|---|---|---|---|
| 20커밋 | 10 | 10 | 0 | 0 |
| 100커밋 | 11 | 10 | 1 | 0 |
| 300커밋 | 8 | 8 | 0 | 2 |

이름 변경 때문에 어긋난 키는 없었다. baseline 을 만드는 방식에는 문제가 없고, 빼는 이유는 쓸모다.

## 다시 볼 때

- 방향을 자주 어기는 저장소에 규칙을 걸고 싶다는 요청이 실제로 생기면 이 도구의 `LAYERS` 에 그 저장소의 층을 적어 다시 잰다.
- 그때는 키를 from + to 로 두고, 이름 변경은 `compareDeps` 처럼 먼저 적용한다.

## 수치를 읽을 때

- 잘 관리되는 공개 라이브러리들이다. trpc 는 이미 lint 로 막고 있다. 업무용 애플리케이션에서는 위반이 더 많을 수 있다.
- 위반이 10개 안팎이라 baseline 이 버티는 비율은 어림으로만 읽는다.
- 층에 들지 않는 파일(예제, 문서, 시험용 폴더)은 세지 않았다.
