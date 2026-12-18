# code-map — 언어 지식을 라이브러리·언어 서버에 맡길 수 있는가

조사일: 2026-12-18 · 대상: `code-map` 0.5.0(`scripts/lib/syntax.mjs`·`graph.mjs`·`facts.mjs`·`points.mjs`)
· 근거: 볼트 `comparisons/code-analysis-language-knowledge-delegation-combos-2026-12.md`(1차 출처 원문은 볼트 `raw/articles/hybrid-r2~r4-*`).

## 질문

code-map 은 tree-sitter 로 구문을 읽되, 언어 지식은 직접 쓴 규칙으로 안다. 노드 타입 이름 규칙(`syntax.mjs` `kindOf`)과 예외 목록으로 정의·import 를 추리고, import 지정자를 파일로 바꾸는 해석(`graph.mjs` jsTargets·aliasFile·workspaceFile, 언어별 resolver)도 직접 한다. 이 지식을 라이브러리나 언어 서버(LSP)에 넘겨 예외를 덜 유지할 수 있는가. tree-sitter + LSP 가 답인가, 더 나은 조합이 있는가.

## 결론

**tree-sitter + LSP 는 code-map 의 기본 경로로 맞지 않는다.** 기본은 **tree-sitter + 생태계 해석 라이브러리 + 문법 동봉 쿼리**이고, LSP·SCIP 는 선택적인 정밀 층이다.

| 근거 | 내용 |
|---|---|
| 선례 없음 | LSP 로 파일→파일 import 간선을 배치로 만든 선례는 찾지 못했다. LSP 에 import 해석 요청이 없다. 선례는 구문만(GitHub 22개 언어·Aider `tags.scm`), 사전 인덱스(SCIP·Glean·Kythe — 툴체인·의존성·빌드 선행), 에디터 대화형(tree-sitter=현재 파일, LSP=프로젝트)으로 갈린다 |
| 코드 실행 | rust-analyzer("assumes that all code is trusted", scip 은 build script 를 항상 실행), ruby-lsp(Gemfile 설치·addon 로드), Roslyn LS("Files you load … may be executed"), Go(`GOTOOLCHAIN` auto 가 새 툴체인을 받아 실행). 클론 직후 결정적 배치와 맞지 않는다 |
| 설치 | npm 의 `gopls`·`rust-analyzer` 는 보안 placeholder, `clangd` 는 0.0.0. C# 은 .NET SDK, kotlin-lsp 는 Alpha. 불변식 1(npm 자동 설치, postinstall 금지)로 들일 수 있는 서버는 TS·Python·PHP 계열뿐 |
| 예외가 옮겨 갈 뿐 | 여러 서버를 감싸는 Serena 는 서버별 보정 코드를 두고 준비 대기를 2초 고정 sleep 으로 한다 |
| 무게 | scip-typescript 는 약 2M SLOC 에 약 20분(같은 저장소 tsc 3분 미만). 시간 대부분이 프로젝트마다 `ts.createProgram` 재생성 |

## code-map 구조에 대응시키면

| 언어 지식 | 지금 | 맡길 곳 | 상태 |
|---|---|---|---|
| 내장 코드(Vue·Svelte `<script>`) 위치 | 블록을 잘라 따로 파싱하고 결과를 이어 붙임 → 지점 줄 번호가 블록 기준(결함) | web-tree-sitter `parse(text, null, { includedRanges })` 로 호스트 좌표 그대로 | 시제품 필요 |
| JS/TS import → 파일 | `graph.mjs` 직접 구현(tsconfig paths·exports·workspace) | `enhanced-resolve`(순수 JS, `fileSystem` 주입, `tsconfig`·`exportsFields`·`conditionNames`) 또는 `oxc-resolver`(optionalDependencies 네이티브, `tsconfig: "auto"`, Node API 에 가상 FS 없음) | 새 의존성 승인·속도 실측 필요(README 에 수치 없음) |
| 정의(defs) | 노드 타입 이름 규칙 + 예외 | 문법 동봉 `tags.scm` `@definition.*`(설치본 36개 문법, kotlin·bash·haskell·zig 등 없음) | 없는 언어는 현행 유지 → 경로가 둘이 됨 |
| Go·Rust 모듈 | 규칙 resolver | `go list -json -deps -e`, `cargo metadata --no-deps` — 툴체인이 감지될 때만, `GOTOOLCHAIN=local` | 선택 |
| 의미 수준(C# 타입 이름 좁히기 등) | 근사 규칙(`typeRefs`) | LSP·SCIP — 감지되고 사용자가 신뢰한 저장소에서만 | 선택 |
| import 추출 자체 | 범용 추출기 | 맡길 곳 없음 — `tags.scm` 에 import 없음, 언어 공통 쿼리가 없다 | 유지 |
| 통합 지점(라우트·ORM·상태 키) | `point-packs.mjs` 행 + family adapter | 맡길 곳 없음 — 프레임워크 지식 | 유지 |
| coverage 판정(지원 안 하는 언어의 gap) | 규칙 미비로 Go·Rust 서버가 있어도 complete(결함) | 맡길 곳 없음 — 우리 판정 규칙 | 수정 필요 |

간선마다 "구문 / 해석 라이브러리 / 정밀(LSP·SCIP)" 중 어디서 왔는지 남기면, 정밀 층이 있는 저장소와 없는 저장소의 결과를 같은 그래프에서 구분할 수 있다(Sourcegraph 의 precise ↔ search-based 2층과 같은 구조).

## 하지 않기로 한 것

- **LSP 를 기본 추출기로**: 위 근거.
- **ast-grep 으로 교체**: `@ast-grep/napi` 는 postinstall 없이 설치되지만(`@ast-grep/cli` 는 postinstall 있음) 의미 해석이 없어 tree-sitter 와 겹친다.
- **stack-graphs**: 2025-09 아카이브. tree-sitter-graph 는 아카이브되지 않았지만 마지막 push 가 2024-12.
- **그래프 엔진 통째 위임(codegraph·graphify)**: Python·Rust 런타임이 필요하고 출력 형식에 묶인다.

## 열린 질문

- enhanced-resolve·oxc-resolver 의 해석 속도와 현재 `graph.mjs` 해석 대비 결과 차이(측정 전).
- `go list` 가 코드를 실행하는지 명시한 문서 문장, `CGO_ENABLED=0` 의 명시적 효과(문서에서 찾지 못함).
- LSP 로 import 간선을 만든 선례, scip-python·scip-java 의 대형 저장소 수치(조사로 도달하지 못함).
