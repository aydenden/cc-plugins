# change 렌즈 — 변경 파일 출처와 한도

`code-map.mjs changes` 가 쓰는 출처다. 위에서부터 먼저 쓴다.

| 옵션 | 내부 명령 | 한도 |
|---|---|---|
| `--range BASE...HEAD` | `git diff --name-status -M -z` + `git diff --numstat -M -z` | 없음(로컬 clone) |
| `--working` | 같은 명령 `HEAD` 대비. 새 파일은 인덱스 사본에 `git add -N` 으로 이름만 올려 함께 비교하므로, 스테이징하지 않은 이름 변경도 `R` 로 나온다. 저장소의 인덱스와 객체는 건드리지 않는다 | 없음 |
| `--pr N` | `gh api --paginate repos/{owner}/{repo}/pulls/N/files` | **최대 3000파일**, 페이지당 100 |

쓰지 않는 것:

- `gh pr view --json files`: gh 소스상 GraphQL `files(first: 100)` 고정이고 페이지를 넘기지 않아 **100개에서 잘린다**.
- REST compare(`repos/{o}/{r}/compare/A...B`): 전체 300파일, 커밋 250개 한도. 파일 목록은 첫 페이지에만 온다.
- diff/patch 미디어 타입: 페이지가 없고, 큰 diff 는 5xx 를 낼 수 있다.

`main..HEAD`(두 점)는 두 끝의 차이다. PR 처럼 "분기 이후 내 변경"을 보려면 `main...HEAD`(세 점, merge base 기준)를 쓴다.

## 전후 의존 비교

파일 목록을 만든 diff 와 같은 두 끝의 그래프를 비교한다. 커밋은 체크아웃하지 않고 git 객체에서 읽는다.

| 옵션 | 변경 전 | 변경 후 |
|---|---|---|
| `--range A...B` | A 와 B 의 merge base | B |
| `--range A..B` | A | B |
| `--pr N` | PR 의 base 와 head 의 merge base | PR 의 head |
| `--working` | `HEAD` | 작업 트리 |

- 비교하는 것은 import·템플릿 의존과 외부 패키지다. HTTP·이벤트 같은 통합 링크는 추정한 것이 섞여 있어 비교하지 않는다.
- 상자 사이의 차이는 두 조건을 모두 채울 때만 센다. 두 그림 중 한쪽에만 화살표가 있고, 그 뒤에서 import 가 실제로 생기거나 사라졌어야 한다. 그래서 파일을 다른 상자로 옮기기만 하면 0건이다.
- 이름 변경은 git 이나 GitHub 가 `R` 로 찾은 것만 안다. 내용을 많이 고치며 옮긴 파일은 삭제와 추가로 나오고, 의존도 사라졌다가 생긴 것으로 보인다.
- `--focus`·`--reaches` 는 이미 센 차이 가운데 무엇을 보일지만 고른다.
- `--fold-barrels` 를 쓰면 barrel 이던 파일이 barrel 이 아니게 된 변경도 의존의 차이로 보일 수 있다.

비교하지 못해도 파일 목록은 기록하고 종료코드는 0 이다. 이유와 할 일은 `deps.unavailable` 에 있다.

| 이유 | 할 일 |
|---|---|
| PR 의 커밋이 로컬에 없다 | 안내된 `git fetch <remote> <base> <head>` 를 실행하고 changes 를 다시 돌린다. 스스로 fetch 하지 않는다 |
| 얕은 복제라 PR 의 merge base 가 없다 | `git fetch --unshallow` |
| `--range` 에 `..` 이 없다 | `--range A...B` 로 쓴다 |

`--range A...B` 의 merge base 가 없으면 파일 목록도 만들 수 없어 종료코드 3 으로 멈춘다.

## 레이트리밋 (2026-12 실측, 인증된 gh)

| 자원 | 한도 |
|---|---|
| core REST | 5000/시간 |
| GraphQL | 5000/시간 |
| search | 30/분 |
| code_search | 10/분 |

`--pr` 은 파일 100개마다 core 요청 1번을 쓰고, 두 커밋을 알아내는 데 1번을 더 쓴다.

## 상태 표기

`A` 추가 · `M` 수정 · `D` 삭제 · `R` 이름 변경(`from` 에 이전 경로). GitHub 의 `copied` 는 `A`, `changed`·`unchanged` 는 `M` 으로 접는다. 모르는 상태값이 오면 조용히 넘기지 않고 오류로 멈춘다.

삭제된 파일도 model.json 의 글롭으로 그룹에 배정되어 그림에 반영된다. 어느 그룹에도 안 맞거나 exclude 된 변경 파일은 stderr 의 "off the map" 줄에 따로 나온다.
