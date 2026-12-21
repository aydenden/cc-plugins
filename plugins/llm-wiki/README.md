# llm-wiki

**조사한 내용을 Obsidian 볼트에 쌓아 두고 다음 작업에서 다시 찾습니다.**

볼트에 페이지를 어떤 형식으로 쓸지는 플러그인이 아니라 볼트 루트의 `SCHEMA.md`가 정합니다. 페이지를 쓰고 나면 목차 재생성과 점검을 훅이 알아서 합니다. 볼트가 git 저장소면 커밋까지 합니다. 기본 기능에는 설치할 패키지가 없고 `node`만 있으면 됩니다. 도서 변환과 일부 research 채널만 따로 설치할 것이 있습니다. 볼트를 운영하는 방식은 [Karpathy의 LLM Wiki](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)를 따릅니다.

## 설치

```bash
/plugin marketplace add aydenden/cc-plugins
/plugin install llm-wiki@aydenden-plugins
```

설치한 뒤 `/reload-plugins`를 실행하면 훅까지 적용됩니다.

## 처음 해 볼 것

1. 볼트로 쓸 폴더를 정하고 셸 설정 파일에 그 경로를 넣습니다. 빈 폴더여도 되고 git 저장소가 아니어도 됩니다. `OBSIDIAN_VAULT_PATH`도 읽지만 `WIKI_PATH`가 있으면 그쪽이 먼저입니다.

   ```bash
   export WIKI_PATH="$HOME/my-vault"
   ```

2. 볼트 루트에 `SCHEMA.md`를 둡니다. 처음이라면 아래 예시를 고쳐서 쓰면 됩니다.
3. 볼트 루트에 `log.md`와 `index.md`를 만듭니다. `log.md`는 `# Log` 한 줄이면 됩니다. `index.md`에는 아래 표시 두 줄이 있어야 합니다. 그 사이를 플러그인이 목차로 채웁니다. 표시가 없으면 목차를 갱신하지 않습니다. 표시 밖에 적은 내용은 그대로 둡니다.

   ```markdown
   # Index

   <!-- llm-wiki:auto:start -->
   <!-- llm-wiki:auto:end -->
   ```

4. 환경변수가 보이도록 새 셸에서 Claude Code를 열고 `/llm-wiki:capture <URL>`로 페이지 하나를 넣어 봅니다.

볼트 경로나 `SCHEMA.md`가 없으면 세션이 시작할 때 `[llm-wiki]`로 시작하는 한 줄 알림이 뜹니다. 세션은 그대로 열리지만 capture와 recall은 실패합니다.

<details><summary>예시 <code>SCHEMA.md</code></summary>

점검 스크립트는 이 중 세 절을 읽습니다. `## Frontmatter`의 yaml 블록(`# required`가 붙은 줄이 필수 필드), `## Page Types & Directories`의 표, `## Tag Taxonomy`의 목록입니다. 셋 중 하나라도 없으면 점검이 멈춥니다. 나머지 절은 Claude가 페이지를 쓸 때 따르는 규칙입니다.

````markdown
# Wiki Schema

## Domain
프론트엔드 개발 학습 노트.

## Conventions
- 파일 이름은 소문자·하이픈 (`react-suspense.md`)
- 페이지끼리는 `[[wikilinks]]`로 잇는다 (페이지당 2개 이상)
- 고칠 때마다 `date`를 올린다. `index.md`는 손으로 고치지 않는다(lint가 만든다)
- 모든 작업은 `log.md` 끝에 `## [YYYY-MM-DD] action | 제목` 한 줄로 남긴다

## Frontmatter

```yaml
---
type: entity | concept | comparison | query | summary   # required
tags: [아래 택소노미]                                    # required
summary: 이 페이지 한 줄 설명                            # required
date: YYYY-MM-DD                                        # required, 마지막 수정일
sources:                                                # required, 목록
  - raw/articles/foo.md
  - https://example.com/post
# Optional:
confidence: high | medium | low
contested: true
contradictions: [page-slug]
---
```

## Page Types & Directories

| type | directory | holds |
|---|---|---|
| `entity` | `entities/` | 도구·라이브러리·회사 하나 |
| `concept` | `concepts/` | 개념·주제 하나 |
| `comparison` | `comparisons/` | 둘 이상의 비교 |
| `query` | `queries/` | 여러 페이지로 답한 질문 |
| `summary` | `summaries/` | 원문 하나의 요약 |

## Tag Taxonomy
통제 어휘다. 해당 항목이 있으면 그 표기를 쓰고, 없으면 자유 키워드를 붙인다.

- `react` — React와 그 생태계
- `typescript` — 타입 시스템
- `performance` — 렌더링·번들 성능

## Page Thresholds
- 2개 이상 원문에 나오거나 한 원문의 중심 주제일 때만 새 페이지를 만든다
- 200줄을 넘으면 하위 주제로 나눈다

## Update Policy
새 정보가 기존 내용과 충돌하면 양쪽을 날짜·출처와 함께 적고 `contradictions:`에 표시한다.
````

이 예시를 쓰면 볼트는 이렇게 생깁니다. 폴더 이름은 `SCHEMA.md`의 표를 바꾸면 따라 바뀝니다.

```
$WIKI_PATH/
├── SCHEMA.md      # 볼트 규칙
├── index.md       # 목차 (표시 사이는 플러그인이 다시 씁니다)
├── log.md         # 작업 기록, 끝에만 덧붙입니다
├── raw/           # 가져온 원문, 고치지 않습니다
├── entities/
├── concepts/
├── comparisons/
├── queries/
└── summaries/
```

</details>

## 이런 때 씁니다

| 명령 | 언제 |
|---|---|
| `/llm-wiki:capture <URL 또는 제목>` | 읽은 페이지나 대화에서 나온 지식을 볼트에 넣을 때. 원문을 `raw/`에 받아 두고 같은 원문을 두 번 넣지 않도록 해시로 거릅니다 |
| `/llm-wiki:recall <키워드>` | 볼트에 쌓인 것을 지금 작업에 불러올 때. 다시 쓸 만한 답이면 `queries/`에 페이지로 남깁니다 |
| `/llm-wiki:research <주제>` | 한 주제를 깊게 파야 할 때. 하위 질문으로 나눠 라운드마다 조사하고 얕은 곳이 남지 않을 때까지 반복한 뒤 볼트에 넣습니다 |
| `/llm-wiki:setup-channels` | research가 쓸 선택 채널(GitHub·Reddit·X·YouTube)을 점검하고 설치할 때. 한 번도 돌리지 않아도 research는 됩니다 |

책을 볼트에 넣는 `ingest-book` 스킬도 있습니다. PDF 도서를 장별 마크다운으로 바꿔 `raw/books/`에 둡니다. macOS에서 `marker_single`이 설치되어 있을 때만 동작합니다. 아니면 변환을 시작하지 않고 거절합니다.

## 언제 무엇을 하나요

```mermaid
flowchart LR
  A["capture · research"] --> B["raw/ 원문"]
  B --> C["위키 페이지"]
  C --> D["log.md에 한 줄 기록"]
  D --> E["훅: 목차 재생성 → 점검 → git 커밋·푸시"]
```

| 시점 | 하는 일 | 막나요? |
|---|---|---|
| 세션 시작 | 볼트 경로와 `SCHEMA.md`를 확인합니다. 볼트가 git 저장소이고 원격이 있으면 원격 변경을 받아옵니다. 여러 기기에서 쓰면 늘 부딪히는 `log.md`·`index.md`는 스스로 합칩니다. 커밋하지 않은 변경이 있거나 다른 파일이 충돌하면 알리기만 합니다. Claude는 이 알림을 보면 볼트에 쓰기 전에 그것부터 해결합니다 | 막지 않습니다 |
| 볼트의 `log.md`를 범위 없이 Read할 때 | 거절하고 최근 기록만 보는 방법을 대신 알려 줍니다. `log.md`는 계속 커지는 파일이라 통째로 읽으면 컨텍스트를 채웁니다 | 막습니다 |
| 볼트의 `log.md`에 쓴 직후 | 목차를 다시 만들고 볼트를 점검한 뒤 커밋하고 푸시합니다. 다른 파일에 쓸 때는 아무것도 하지 않습니다 | 점검에서 오류가 나오면 커밋을 미루고 Claude에게 고치게 합니다 |

예시 볼트에 없는 페이지 `[[react-lazy]]`로 링크를 걸고 `log.md`에 기록하자 훅이 Claude에게 돌려준 실제 출력입니다.

```
[llm-wiki] log.md 기록 후 자동 정비 실행 (index 재생성 + 점검)
LINT error=1 review=0 backlog=2
broken-links 1
[backlog] orphans 1, low-confidence-unmarked 1
볼트 쓰기는 정상 완료됐다. error 그룹을 지금 조치한다 — 상세는 node "$CLAUDE_PLUGIN_ROOT/scripts/lint.mjs" --vault "$WIKI" --group <id> --json.
커밋은 보류했다 — error를 고치고 log.md에 다시 기록하면 그때 함께 커밋된다.
```

`error`는 지금 고칠 것, `review`는 사람이 판단할 것(`contested`나 `confidence: low`가 붙은 페이지), `backlog`는 볼트에 쌓여 있는 정리 거리입니다. 커밋을 막는 것은 `error`뿐입니다. 출력의 `$WIKI`는 `WIKI_PATH`에 넣은 볼트 경로입니다.

## 알아 둘 점

- 볼트가 git 저장소면 `log.md`에 쓸 때마다 볼트 전체를 커밋하고 원격이 있으면 푸시까지 합니다. 사용자가 직접 고쳐 둔 변경도 함께 커밋됩니다. 커밋 메시지는 `log.md` 마지막 기록의 제목으로 만듭니다(`ingest(vault): React Suspense`). git 저장소가 아니면 커밋을 건너뛰고 목차와 점검만 합니다.
- 검색은 Claude Code의 Grep으로 볼트 전체를 훑습니다. 한국어는 형태소 분석을 하지 않으므로 Claude가 검색어를 여러 형태로 넓혀서 찾습니다. 그 규칙은 [`search-expansion.md`](skills/wiki-schema/references/search-expansion.md)에 있습니다.
- research는 채널이 없거나 막혀도 멈추지 않습니다. 그 채널을 빼고 끝까지 조사하고 빠진 채널을 결과에 적습니다. 채널 목록은 [`docs/research-channels.md`](docs/research-channels.md)에, 웹 페이지를 가져오지 못했을 때 브라우저 도구로 넘어가는 순서는 [`docs/browser-fallback.md`](docs/browser-fallback.md)에 있습니다.

## 하지 않는 것

- 검색 인덱스를 만들지 않습니다. 그래서 의미가 비슷한 글을 찾는 검색이나 결과 재정렬은 없습니다.
- `index.md`의 표시 사이는 손으로 고쳐도 다음 기록 때 다시 써집니다.
- 볼트 규칙을 플러그인이 정하지 않습니다. 페이지 종류, 필수 필드, 태그를 바꾸려면 `SCHEMA.md`를 고칩니다.
- 유료 서비스를 쓰지 않습니다. research의 채널은 모두 무료입니다.

## 왜 이렇게 만들었나요

**검색 인덱스는 왜 없나요?**
지은이의 볼트는 마크다운이 8.5MB인데 전체를 `rg`로 훑어도 0.02초면 끝납니다. 인덱스를 두려면 macOS·Linux·Windows마다 따로 설치할 것이 생깁니다. 118문항으로 다시 평가했을 때 Grep 검색의 MRR은 0.955로 먼저 써 보고 버린 하이브리드 검색보다 낮지 않았습니다. → [평가 기록](../../docs/research/2026-08-17-recall-grep-eval.md)

**규칙을 왜 플러그인이 아니라 볼트에 두나요?**
볼트마다 다루는 분야와 태그가 다릅니다. 규칙이 플러그인에 있으면 규칙을 바꿀 때마다 플러그인을 고쳐야 하고 규칙과 볼트가 서로 다른 곳에서 따로 바뀝니다. `SCHEMA.md` 한 곳을 고치면 Claude의 작성 절차와 점검 스크립트가 함께 따라갑니다.

**커밋은 왜 `log.md`에 쓸 때 하나요?**
Claude는 작업 하나를 마칠 때마다 `log.md` 끝에 한 줄을 남깁니다. 그 순간에 커밋하면 커밋 하나가 작업 하나와 맞아떨어집니다. 커밋을 Claude가 기억해서 하게 두었을 때는 자주 빠졌습니다.

## 개발

플러그인 구성:

```
plugins/llm-wiki/
├── commands/   # capture · recall · research · setup-channels
├── skills/     # wiki-schema(볼트 쓰기 절차) · ingest-book(도서 변환)
├── docs/       # research-channels.md · browser-fallback.md
├── hooks/      # 세션 시작 동기화 · log.md 통째 읽기 거절 · log.md 기록 뒤 정비와 커밋
└── scripts/    # lint · vault-git · research-channels · setup-channels · ingest-book · surya-guard
```

`scripts/`는 `node:` 내장 모듈만 쓰는 `.mjs`입니다. `scripts/surya-guard/sitecustomize.py`만 파이썬인데 도서 변환 때 marker의 파이썬이 읽어 들이는 파일이라 따로 설치할 것은 없습니다.

저장소 루트에서 테스트합니다.

```bash
node --test "plugins/llm-wiki/**/*.test.mjs"
bash plugins/llm-wiki/scripts/surya-guard/sitecustomize.test.sh    # python3 필요
```

로컬 폴더를 바로 불러 보려면 `claude --plugin-dir ./plugins/llm-wiki`로 실행합니다.
