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

## 레이트리밋 (2026-12 실측, 인증된 gh)

| 자원 | 한도 |
|---|---|
| core REST | 5000/시간 |
| GraphQL | 5000/시간 |
| search | 30/분 |
| code_search | 10/분 |

`--pr` 은 파일 100개마다 core 요청 1번을 쓴다.

## 상태 표기

`A` 추가 · `M` 수정 · `D` 삭제 · `R` 이름 변경(`from` 에 이전 경로). GitHub 의 `copied` 는 `A`, `changed`·`unchanged` 는 `M` 으로 접는다. 모르는 상태값이 오면 조용히 넘기지 않고 오류로 멈춘다.

삭제된 파일도 model.json 의 글롭으로 그룹에 배정되어 그림에 반영된다. 어느 그룹에도 안 맞거나 exclude 된 변경 파일은 stderr 의 "off the map" 줄에 따로 나온다.
