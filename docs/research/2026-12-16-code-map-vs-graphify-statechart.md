# code-map v0.1.0 — graphify · TLA+ statechart 와의 비교, 개선 후보

비교일: 2026-12-16 · 대상: 설치본 `code-map` 0.1.0(SKILL.md, references, `scripts/lib/graph.mjs`, `scripts/code-map.mjs`)
· 비교군: 다른 저장소에서 쓰는 graphify 래퍼(대상별 인덱스 + `explain`/`affected`/`path`/`query`/`god-nodes` 조회)와
`/pstack:statechart`(TLA+/TLC)를 Windows 패치해 vendoring 한 검사기. 문서와 코드를 읽어 비교했고, code-map 을 실제 저장소에서 돌려 보지는 않았다.

아래 판단은 **C# 백엔드 + Angular 프런트엔드** 같은 혼합 스택 모노레포를 상정한다.

## 한눈에

| | code-map | graphify 래퍼 | TLA+ statechart |
|---|---|---|---|
| 하는 일 | import 그래프 + 의미 그룹 → Mermaid 그림 한 장. 렌즈 4개(구조·변경·영향·상태) | 코드 AST 그래프 질의 | TLA+ 모델을 TLC 로 전수 탐색, 반례 경로 |
| 그래프 단위 | 파일 import 엣지. 심볼은 텍스트 일치(SKILL 이 스스로 "근사") | AST 심볼 노드. 프로퍼티 접근에는 엣지 없음 | — |
| 언어 | `EXT_LANG`: js/ts·py·go·java/kt·c/cpp·rust. **`.cs` 없음** | C# 포함 | — |
| Angular 템플릿 | 없음 | 후처리 스크립트로 템플릿 엣지 병합 | — |
| 상태 모델 | JS `*.model.mjs`, node BFS, Java 불필요 | — | `.tla`/`.cfg`, Java + tla2tools |
| 모델 구조 | 파일 하나, 평평한 상태 | — | 층별 모듈(`Be`←`Api`←`Fe`), `EXTENDS`/`INSTANCE` 로 재사용 |
| 산출물 보존 | `~/.claude/code-map/cache`(LRU 2G). 대상 저장소에 쓰지 않음 | `-Out` 파일 첫 줄에 머리줄(명령·인덱스 시각·실행 시각) → 후속 검사가 "실제로 돌린 결과인가"를 본다 | 모델 폴더 + 기대 판정 파일을 저장소에 보존, 다음 작업이 다시 돌림 |
| PR·변경 | `changes --range/--pr/--working` → 바뀐 그룹만 열기 | 없음 | 없음 |

code-map 의 states-model.md 는 "정식 TLA+ 가 필요하면 `/pstack:statechart`" 로 넘긴다. 즉 states 렌즈는 TLA+ 검사기의 **가벼운 앞단**이다.

## code-map 만 주는 것

- **처음 보는 TS 저장소의 구조도**: 의미 그룹 단위 그림. graphify 에는 "그림 한 장" 출력이 없다.
- **PR 변경 겹쳐 보기**: 비교군 어디에도 이 렌즈가 없다.
- **빠른 상태 스케치**: Java 없이 JS 로 몇 분. 축 2~3개짜리 작은 흐름에는 TLA+ 보다 싸다.

## 비교군을 대체하지 못하는 자리

1. **C# 대상**: 그래프에 아예 안 잡힌다. C# 코드에서 증상 값을 만드는 함수의 호출 경로를 따라가는 일은 graphify 로 남는다.
2. **Angular 컴포넌트↔템플릿**: import 만 보므로 템플릿 셀렉터로 이어지는 경로가 끊긴다.
3. **심볼 영향 범위의 판정 근거**: `focus --symbol` 은 동명 심볼이 섞이고 별칭 호출을 놓친다. graphify `affected` 쪽이 단단하다.
4. **실행 기록**: 산출물에 "무엇을 언제 어느 인덱스로 돌렸나"가 남지 않아, 그림을 근거로 쓰는 후속 검사가 실제 실행분인지 판정하지 못한다.
5. **층 모델·모델 재사용**: 평평한 JS 모델은 "FE 선택 상태 × API 응답 도착 순서 × BE 단계" 같은 층간 엇갈림을 모듈 단위로 나눠 쓰기 어렵다.

## 개선 후보

우선순위는 혼합 스택 저장소에서 code-map 을 실제로 쓸 수 있게 되는 정도 순이다. 모두 런타임 의존성 0 원칙(저장소 CLAUDE.md 불변식 1) 안에서 가능한 것만 적었다.

### 1. C# 지원 (`.cs`)

- C# 의 `using` 은 경로가 아니라 **네임스페이스**라 JS 식 경로 해석이 안 된다. 정규식으로 갈 수 있는 길:
  - 1패스: 파일마다 `namespace X`(블록·file-scoped 둘 다)와 최상위 타입 이름을 모아 `네임스페이스 → 파일[]`, `타입 → 파일` 색인을 만든다.
  - 2패스: `using X;` 는 네임스페이스 단위 엣지(거칠다). 파일 안에 등장하는 식별자 중 색인에 있는 타입 이름을 파일 엣지로 올리면 정밀해진다. 같은 네임스페이스 안의 참조는 `using` 이 없으므로 이 2패스가 없으면 엣지가 비게 된다.
  - `partial class` 는 한 타입이 여러 파일이다 — 타입 → 파일[] 로 둔다.
- `.csproj` 의 `<ProjectReference>` 를 컨테이너(레벨 2) 엣지로 쓰면 model.json 의 컨테이너 묶기에 사실 근거가 생긴다.
- 놓치는 것(리플렉션, DI 컨테이너 등록, 소스 생성기)은 기존 `model-schema.md` 의 "놓친다" 표에 추가한다.
- 테스트: `graph.test.mjs` 에 file-scoped/블록 네임스페이스, partial class, 같은 네임스페이스 무-using 참조 픽스처.

### 2. Angular 템플릿 엣지

- `@Component({ selector, templateUrl | template })` 를 읽어 `selector → 컴포넌트 파일` 색인을 만들고, 각 템플릿(html·인라인)에 나타난 태그·속성 셀렉터를 컴포넌트 엣지로 올린다.
- 엣지 종류를 `import` 와 구분(`kind: 'template'`)해 렌더에서 점선으로 그리면 "코드 의존"과 "화면 포함"이 섞이지 않는다.
- 같은 방식이 `.vue`/`.svelte` 의 컴포넌트 태그에도 확장된다.

### 3. 산출물 출처 머리줄 (provenance)

- `map`/`focus`/`changes`/`check` 결과 파일(`map.mmd`, `report.txt`) 첫 줄에 `# code-map <명령> <인자> | HEAD <sha>(dirty?) | graph <extract 시각> | at <실행 시각>` 을 단다.
- `--out <경로>` 옵션으로 캐시 밖(사용자가 지정한 폴더)에도 같은 내용을 쓴다. 후속 검사가 "이 그림이 지금 코드에서 나온 것인가"를 기계적으로 판정할 수 있게 된다.

### 4. states 렌즈 — 합성·보존·회귀

- **합성**: 모델이 하위 모델을 가져와 상태를 층 이름 키로 묶는 헬퍼(`compose({ fe, api, be }, crossSteps)`). 층 모듈은 자기 상태만 바꾸고, 층을 넘는 단계는 상위가 둔다 — TLA+ `EXTENDS` 사슬과 같은 규율.
- **요청/응답 분리 가이드**: `states-model.md` 에 "요청 발사와 응답 도착을 서로 다른 액션으로, 도착은 보낼 때의 상태를 들고 온다"를 예로 넣는다. 묶으면 "늦은 응답이 새 상태를 덮는다"가 모델에서 사라진다.
- **보존 옵션**: 지금은 "대상 저장소에 쓰지 않는다"가 규칙인데, 다음 작업이 같은 모델을 다시 돌려야 하는 경우가 있다. `--model-dir` 로 사용자가 지정한 위치를 허용하고 캐시 규칙은 기본값으로 남긴다.
- **기대 판정(expect)**: 모델 옆 `<이름>.expect.json`(규칙별 holds/breaks)을 두고 `check --expect` 가 어긋나면 exit 1. 모델이 회귀 테스트가 된다.
- **view 의 병렬 영역**: `state()` 가 층 이름 키 객체를 돌려주면 stateDiagram 의 concurrent region(`--`)으로 그린다.

### 5. 심볼 렌즈 보강

- `path <A> <B>`(두 파일/심볼 사이 최단 import 경로)와 `hubs`(진입·진출 차수 상위, graphify `god-nodes` 대응)는 이미 있는 graph.json 으로 순수 함수만 더하면 된다.
- `--symbol` 의 근사를 줄이는 저비용 단계: 선언 파일을 import 하지 않는 파일의 일치는 "의심"으로 분리 표기.

### 6. Windows

- `code-map.mjs` 의 `spawnSync`(63행)에 `windowsHide: true` 가 없다. git·gh·rg 를 부를 때마다 콘솔 창이 깜빡일 수 있다. 비교군 statechart 는 같은 이유로 상류에 패치를 얹었다(`/bin/sh` 하드코딩, CRLF 출력 파싱, `detached` 창) — `/pstack:statechart` 를 안내할 때 Windows 에서 그대로 안 돈다는 사실도 적어 둘 만하다.
- 출력 파싱이 있다면 `split(/\r?\n/)` 인지 확인(미확인).

### 7. 다중 대상·ref 기반 추출 (낮음)

- graphify 래퍼는 같은 저장소의 worktree·버전마다 인덱스를 따로 둔다. `extract --ref <git ref>` 로 체크아웃 없이 `git ls-tree`/`git show` 에서 읽어 ref 별 캐시를 두면 "배포된 버전 vs 지금" 비교가 된다. 캐시 키에 ref 를 넣는 것으로 충분하다.

## 하지 않을 것

- TLA+ 로의 자동 변환. 표현력 차이(집합·시간 논리)로 반쪽 변환이 되기 쉽다. 이관 안내 문서까지만.
- 완전한 C# 의미 분석(오버로드 해석, 확장 메서드). 정규식 범위를 넘는다 — 필요하면 외부 도구 안내.
