# wf

**작업 흐름을 설명하면 그에 맞는 워크플로우 플러그인을 설계합니다.** 이렇게 만든 플러그인은 정의 문서에 빠진 항목이 있으면 `bd close`를 막습니다.

단계를 나누고 필요한 스킬을 조사하고 단계마다 걸 검사를 정하는 데까지가 wf의 일입니다. 플러그인 파일을 만들고 검증하는 일은 `plugin-dev:create-plugin`에 넘깁니다.

```mermaid
flowchart LR
  D["/wf:design<br/>단계·스킬·축·검사 설계"] --> C["plugin-dev:create-plugin<br/>플러그인 생성"]
  C --> U["만든 플러그인으로 작업<br/>빠진 축이 있으면 bd close 차단"]
  U -- "재작업·누락이 났을 때" --> R["/wf:retro<br/>원인을 찾아 축이나 검사를 스펙에 추가"]
  R --> U
```

## 설치

```bash
/plugin marketplace add aydenden/cc-plugins
/plugin install wf@aydenden-plugins
```

필수 의존은 여섯 가지입니다. 도구 `bd`(beads 이슈 트래커), `git`, `node`와 플러그인 plugin-dev, beads, long-run입니다. 빠진 것이 있으면 `/wf:design`이 처음에 알려 주고 설계를 시작하지 않습니다.

```bash
brew install beads git node      # bd, 축 저장소(git), 검사 hook 런타임(node)

/plugin marketplace add anthropics/claude-plugins-official
/plugin install plugin-dev@claude-plugins-official    # create-plugin 인계 대상
/plugin marketplace add steveyegge/beads
/plugin install beads@beads-marketplace               # 세션마다 bd 상태를 불러옴
/plugin install long-run@aydenden-plugins             # 세션 이관·여러 세션에 걸친 실행
```

<details><summary>있으면 쓰는 도구와 스킬</summary>

없으면 그 도구에 기대는 단계를 설계에서 뺍니다.

```bash
brew install --cask stablyai/orca/orca      # 세션 스폰·워크트리. 없으면 long-run이 있어도 세션 이관 단계가 빠짐
brew install agent-browser                  # 웹 화면 검증
npx skills add vercel-labs/skills@find-skills            # 설계 중 스킬 조사. 없으면 설치된 스킬만으로 설계
npx skills add vercel-labs/agent-browser@agent-browser   # 브라우저 조작
```

계획 압박, 스펙, 이슈 분해, 구현, 리뷰, 버그 진단 같은 일반적인 판단은 기존 스킬에 맡깁니다. 대부분 `mattpocock-skills` 플러그인 하나에 들어 있습니다. 어느 판단을 어느 스킬에 맡기는지는 [`references/stage-patterns.md`](references/stage-patterns.md)에 있습니다.

```bash
claude plugin marketplace add mattpocock/skills
claude plugin install mattpocock-skills@mattpocock
```

`pstack`에는 반복되는 실수를 검사로 바꾸는 일과 변경의 영향 범위 확인, 성능 수치 검증을 맡깁니다.

```bash
claude plugin marketplace add cursor/plugins
claude plugin install pstack@cursor-plugins
```

같은 스킬도 플러그인으로 설치했으면 `mattpocock-skills:tdd`처럼, `npx skills add`로 복사했으면 `tdd`처럼 불립니다. `/wf:design`이 이 기기에서 실제로 부르는 이름을 확인해 만든 플러그인에 그 이름을 적습니다.

</details>

## 처음 해 볼 것

`/wf:design`을 부르고 평소 일하는 순서를 말로 설명합니다. "기획서를 읽고 화면을 정의한 다음 TDD로 구현하고 PR을 올린다"처럼 쓰면 됩니다.

`/wf:design`은 다음 순서로 진행하고 중간마다 확인받습니다.

1. 필요한 도구가 있는지 점검합니다.
2. 설명과 저장소(테스트 러너, CI, 최근 커밋)를 보고 단계 목록 초안을 보여 줍니다.
3. 단계마다 직접 스킬로 만들지, 기존 스킬에 맡길지 정합니다. 사용자가 직접 쳐야 하는 단계가 있으면 이때 알려 줍니다.
4. 정의 문서를 어디에 둘지, 정의 단계에서 반드시 답해야 할 질문(축)이 무엇인지 정합니다.
5. 결과를 프로젝트의 `.claude/<이름>.spec.jsonc`에 적고 `plugin-dev:create-plugin`에 넘깁니다.

만든 플러그인을 쓰다 보면 처음 보게 될 것은 아마 아래 같은 차단 메시지입니다. 축이 셋(`behavior`, `style`, `error-state`)인 예시 프로젝트에서 `style` 행을 빼고 `error-state`를 사유 없이 "해당 없음"으로 둔 채 `bd close`를 실행했을 때 나온 실제 출력입니다. 검사는 축 셋에 `unlisted` 행(아래 「축과 커버리지」)을 더해 넷을 셉니다. 그중 `behavior`와 `unlisted` 둘이 통과했습니다.

```
glorp-flow: bd close blocked — a document that declares the ticket does not pass its checks.
[glorp-7 docs/issues/glorp-7-login.md coverage(define)]
UNADDRESSED style
INCOMPLETE error-state — "해당 없음"에 사유가 없다 — 찾아본 결과를 적는다
check-coverage: 2/4 axes addressed in docs/issues/glorp-7-login.md
An axis with no row is an axis nobody looked at; a row with no source is a verdict nobody can check.
Add the row, or mark it 해당 없음 with what was searched and not found.
Fix the document, then close again.
To bypass one target, say why: echo '<target>: <why>, <ticket>' >> .claude/wf-skip-checks (remove the line when done).
```

이 메시지는 Claude가 받습니다. 대개 Claude가 정의 문서에 빠진 행을 채우고 다시 닫습니다. 채울 내용을 Claude가 모르는 축이라면 사람이 출처를 알려 주거나 아래 「검사 우회」로 넘깁니다.

## 언제 무엇을 하나요

| 시점 | 하는 일 | 막나요? |
|---|---|---|
| `/wf:design` | 새 워크플로우를 설계해 스펙 파일을 쓰고 create-plugin에 넘깁니다 | 아니요 |
| `/wf:retro` | 재작업이나 누락이 난 뒤 원인 단계를 찾습니다. 스크립트로 가릴 수 있는 것은 검사로, 판단이 필요한 것은 축으로 스펙에 넣습니다. 축이 매번 "해당 없음"이거나 단계를 바꾸고 싶을 때도 부릅니다 | 아니요 |
| 만든 플러그인: 문서를 쓴 직후 | 문서가 인용한 경로가 실제로 있는지 봅니다 | 막습니다 |
| | "찾아봤는데 없었다"는 문장 옆에 검색 흔적이 있는지 봅니다 | 알리기만 합니다 |
| 만든 플러그인: `bd close` 직전 | 축이 모두 답해졌는지, 프리뷰가 있는지, 프로젝트 불변식을 통과하는지 봅니다 | 막습니다 |

문서를 쓴 직후의 차단은 쓰기를 되돌리지 않습니다. 실패 내용을 Claude에게 돌려줄 뿐입니다. `bd close` 직전의 차단은 닫기 자체를 실행하지 않습니다.

축을 더해도 플러그인을 다시 만들 필요는 없습니다. 검사가 실행할 때마다 스펙을 읽습니다. 단계나 맡길 스킬을 바꿨을 때만 `/wf:retro`가 고칠 파일을 보여 주고 확인받은 뒤 만든 플러그인에 반영합니다.

## 축과 커버리지

축은 정의 단계에서 답해야 할 질문 하나입니다. 아래는 이 플러그인에 씨앗으로 들어 있는 프런트엔드 축 가운데 하나를 그대로 옮긴 예시입니다(`templates/axis-store/frontend.axes.json`).

```jsonc
{
  "id": "style",
  "when": "화면에 렌더링되는가",              // 사람이 읽는 조건. 거짓이면 「해당 없음 — 사유」 행을 쓴다
  "ask": "시각 정의의 출처는 — 목업? 디자인 토큰? 기존 컴포넌트 재사용?",
  "closed_when": "치수·색·타이포·radius·간격이 **값마다 출처와 함께** 적혀 있다"
}
```

정의 문서의 frontmatter에는 `type: definition`과 `ticket: <bd 이슈 id>`를 적습니다. 본문에는 축마다 첫 칸이 축 id인 표 행을 둡니다. 검사는 그 행만 셉니다. 본문에서 축 이름을 언급한 것은 세지 않습니다.

```markdown
| 축 | 정의 | 출처 |
|---|---|---|
| behavior | 이메일과 비밀번호로 로그인하고 성공하면 홈으로 간다 | 기획서 2.1절 |
| style | 기존 디자인 토큰을 그대로 쓴다 | tokens.css |
| unlisted | 해당 없음 — 변경 파일 목록과 위 축을 대조했다 |
```

| 판정 | 뜻 | 결과 |
|---|---|---|
| `UNADDRESSED` | 그 축의 행이 없습니다 | 막습니다 |
| `INCOMPLETE` | 행은 있지만 뒤 칸이 비었거나 "해당 없음"에 사유가 없습니다 | 막습니다 |

스펙에 없는 관점은 검사에 들어 있는 `unlisted` 행이 문서마다 묻습니다. 행 판정 규칙은 [`references/axis-patterns.md`](references/axis-patterns.md)에 있습니다.

구현 전 프리뷰는 정의를 정적 HTML로 그려 빈 곳을 눈에 보이게 만듭니다. 정의되지 않은 값은 그럴듯하게 채우지 않고 비어 있다고 표시합니다.

## 검사 우회

검사가 잘못 막았거나 지금은 채울 수 없는 축이 있으면 대상 하나만 이유와 함께 우회합니다.

```bash
echo "style: 목업 미수령, proj-142" >> .claude/wf-skip-checks    # <대상>: <이유>, <티켓>
```

대상은 축 id, 인용 경로, 프리뷰 경로, 불변식 이름 가운데 하나입니다. 이유가 없는 줄은 받지 않습니다. 우회한 사실은 작업 폴더 밖의 로그에 남습니다. 일이 끝나면 그 줄을 지웁니다. 알리기만 하는 검사에는 우회가 없습니다. 자세한 규칙은 [`references/evidence-patterns.md`](references/evidence-patterns.md)에 있습니다.

## 알아 둘 점

- 폴백이 없습니다. 필수 도구가 빠지면 `/wf:design`이 멈춥니다. 있으면 좋은 도구가 빠지면 그 단계를 설계에서 뺍니다. 없는 도구를 있는 척 설계하면 만든 워크플로우가 실행 도중에 멈추기 때문입니다.
- 맡길 스킬 가운데 사용자만 부를 수 있는 것이 있습니다. 만든 워크플로우는 그 단계에서 멈추고 슬래시 명령을 직접 쳐 달라고 합니다. 어느 단계가 그런지는 설계할 때 알려 줍니다.
- 도메인별 기본 축은 `~/.cache/wf/axis-store`에 받아 둡니다. 원격 기본값은 wf를 배포하는 저장소(`aydenden/cc-plugins`)의 `refs/wf/axes`라 받기만 됩니다. 축을 직접 발행하려면 `WF_AXIS_REMOTE`를 내 저장소로 바꿉니다.

## 하지 않는 것

- 플러그인 디렉터리, 매니페스트, 컴포넌트를 만들거나 검증하지 않습니다. `plugin-dev:create-plugin`이 합니다.
- 기존 스킬을 부르기만 하는 스킬을 만들지 않습니다. 그 단계는 원래 스킬을 직접 부르게 합니다.
- 정의되지 않은 값을 프리뷰에 채워 넣지 않습니다.

## 왜 이렇게 만들었나요

**도구가 없을 때 대신할 경로를 왜 두지 않나요?**
선택지를 열어 두면 스킬마다 분기가 생깁니다. 그 분기를 Claude가 세션마다 다시 해석하면서 동작이 흔들립니다. 있는 도구만으로 설계하는 편이 매번 같은 결과를 냅니다.

**축과 프리뷰는 왜 있나요?**
정의 단계에서 검토할 관점이 통째로 빠지면 검토한 관점만 완벽하게 통과합니다. 빠진 것은 결과물이 나온 뒤에야 드러나 재작업이 됩니다. 축은 무엇을 정의해야 하는지를 목록으로 두고 스크립트가 셉니다. 프리뷰는 정의를 눈으로 보게 해서 빈 곳을 드러냅니다.

**행이 있기만 하면 왜 통과시키지 않나요?**
근거 없이 "해당 없음"이라고 적은 행은 검토한 것처럼 보이지만 검토가 아닙니다. 목록을 형식적으로 훑으면 이런 행이 생깁니다.

**막는 검사에 왜 우회 경로를 두나요?**
우회가 없으면 잘못된 차단 한 번에 검사를 통째로 끄게 됩니다. 우회를 대상 하나로 좁히고 이유와 기록을 남기게 하면 통과한 것과 끈 것을 나중에 가릴 수 있습니다.

**축 저장소는 왜 브랜치가 아니라 커스텀 ref에 있나요?**
축은 플러그인 배포와 상관없는 주기로 자라는 데이터입니다. `refs/wf/axes`는 브랜치도 태그도 아니어서 웹 브랜치 목록에 뜨지 않고 기본 clone도 가져오지 않습니다. 그래서 배포 브랜치 `main`과 섞이지 않습니다. 로컬 사본은 `~/.cache`에 둡니다. 플러그인 설치 캐시는 버전마다 새 폴더라 업데이트하면 사라집니다.

**만든 플러그인의 검사 스크립트는 왜 wf와 똑같나요?**
프로젝트마다 다른 것(축, 인용 해석 규칙, 부정 문구 패턴, 문서 위치)을 모두 스펙 파일의 데이터로 뺐습니다. 그래서 hook 스크립트와 `scripts/lib/`는 wf 원본을 그대로 복사합니다. 프로젝트마다 바뀌는 것은 스펙 파일뿐입니다.

## 개발

저장소 루트에서 실행합니다.

```bash
node --test "plugins/wf/scripts/test/*.test.mjs"
```

판정은 `scripts/lib/`와 `scripts/design/`의 순수 함수가 하고 파일, git, 프로세스는 어댑터 뒤에 있습니다. 테스트는 문서 텍스트와 스펙 값을 넣고 판정을 봅니다. 두 hook 진입점은 payload를 넣어 종료 코드를 확인합니다. `axis-sync.test.mjs`는 로컬 bare 저장소를 원격 삼아 push와 pull을 확인합니다.

```
skills/design/   설계 진입점
skills/retro/    회고 진입점
references/      단계·축·프리뷰·검사·스펙 변경 규칙의 정본
scripts/
  hook-post-edit.mjs   문서를 쓴 직후 hook
  hook-pre-close.mjs   bd close 직전 hook
  lib/                 판정과 어댑터. 위 두 hook과 함께 만든 플러그인에 복사됩니다
  resolve-skill.mjs    맡길 스킬의 설치 경로 찾기. 원본은 저장소의 shared/
  check-deps.mjs       의존성 점검 (design 0단계)
  axis-sync.mjs        축 저장소 동기화
  design/              설계 시점 전용. 복사하지 않습니다
templates/             스펙 형식, 기본 스펙, hooks.json, 축 저장소 씨앗
```

이 저장소를 clone했다면 축 저장소를 아래 명령으로 직접 다룹니다. 전체 명령은 [`references/axis-patterns.md`](references/axis-patterns.md)에 있습니다.

```bash
node plugins/wf/scripts/axis-sync.mjs pull             # 받기
node plugins/wf/scripts/axis-sync.mjs list             # 도메인 목록
node plugins/wf/scripts/axis-sync.mjs resolve <도메인>  # extends 병합 결과
node plugins/wf/scripts/axis-sync.mjs push "메시지"      # 커밋·발행
```
