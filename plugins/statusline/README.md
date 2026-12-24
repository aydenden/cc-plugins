# statusline

**프롬프트 아래에 모델·git·컨텍스트·사용량을 띄우는 상태줄입니다.** 줄과 항목은 `/sl` 명령이나 JSON 설정으로 바꾸고, ccstatusline 설정과 위젯 86종을 그대로 가져옵니다.

Claude Code의 `statusLine` 설정은 상태줄을 다시 그릴 때마다 명령을 새로 실행합니다. 이 플러그인은 Claude Code 안에서 도는 확장(mod)으로 그립니다. Claude Code가 이미 아는 값은 그대로 받아 쓰고, git처럼 바깥 값이 필요할 때만 명령을 실행합니다.

![statusline이 그린 상태줄 3줄](../../docs/images/statusline.png)

설치 직후에는 이 내용이 한 줄로 나옵니다. 그림은 `/sl`로 3줄로 나눈 예입니다. 1줄은 모델·노력 수준·버전, 2줄은 레포·브랜치, 3줄은 컨텍스트와 5시간·주간 사용량입니다.

## 설치

```bash
/plugin marketplace add aydenden/cc-plugins
/plugin install statusline@aydenden-plugins
```

다시 시작할 필요는 없습니다. Claude Code 안에서 `/plugin install`로 설치하면 Claude Code가 플러그인을 바로 다시 읽습니다. 셸에서 설치했다면 열려 있는 세션에서 `/reload-plugins`를 한 번 입력합니다.

Claude Code v2.1.287 이상이 필요합니다. 그보다 오래된 버전에는 mod가 없습니다.

## 처음 해 볼 것

쓰던 `statusLine` 설정이 있으면 먼저 지웁니다. 이 플러그인은 `settings.json`을 건드리지 않으므로, 지우지 않으면 두 상태줄이 함께 나옵니다.

그다음 `/sl`을 입력하면 지금 배치가 나옵니다. 설정 파일이 없을 때 실제로 나오는 앞부분입니다(경로는 줄였습니다).

```
설정: ~/.claude/statusline/settings.json (없음 — 기본 설정으로 그리는 중, `/sl init` 으로 만든다)
powerline on · 테마 nord · minimal on

1번 줄
  1.1  ● model  merge=true
  1.2  ● thinking-effort
  1.3  ● git-root-dir
  1.4  ● git-branch  merge=true
  1.5  ● git-changes
  1.6  ● flex-separator
  1.7  ● context-bar
  1.8  ● session-usage  merge=true
  1.9  ● reset-timer
  1.10  ● weekly-usage
```

그 아래에 명령 전체의 사용법이 이어집니다. `1.3`처럼 줄 번호와 항목 번호를 점으로 이은 것이 항목의 주소입니다. 둘 다 1부터 셉니다.

레포와 브랜치를 둘째 줄로 내려 보겠습니다.

```
/sl line add        → 2번 줄 추가
/sl move 1.3 2      → `git-root-dir` 을(를) 2.1 로 옮김
/sl move 1.3 2      → `git-branch` 을(를) 2.2 로 옮김
```

`git-root-dir`가 빠지면서 `git-branch`가 1.3으로 당겨지므로 같은 명령을 두 번 씁니다. 바꾼 내용은 바로 설정 파일에 저장되고 상태줄에 반영됩니다. 파일이 없었다면 이때 만들어집니다.

구간을 잇는 화살표 자리가 깨진 글자로 보이면 글꼴에 powerline 글리프가 없는 것입니다. `/sl powerline off`로 끄면 글자 구분자로 잇습니다.

[ccstatusline](https://github.com/sirmalloc/ccstatusline)을 쓰고 있었다면 `/sl import` 한 번으로 그 설정(`~/.config/ccstatusline/settings.json`)을 옮겨 옵니다.

## 알아 둘 점

- mod가 뜨지 않는 세션에서는 아무것도 그리지 않습니다. 구버전, 조직 정책으로 mod를 막은 경우, `--safe-mode`가 그렇습니다. `/sl`을 모르는 명령이라고 하면 mod가 뜨지 않은 것입니다. 그리는 자리가 프롬프트 아래 힌트 줄이라 이 줄이 있는 터미널과 데스크톱 앱에서만 보입니다.
- 화살표 모양 구분(powerline)은 기본으로 켜져 있고, Nerd Font처럼 powerline 글리프가 든 글꼴이 있어야 제대로 보입니다.
- 꺼진 위젯의 값은 모으지 않습니다. 네트워크를 쓰거나 명령을 실행하는 위젯도 켜 두었을 때만 돕니다(아래 "값을 어디서 가져오나요").

## 설정

설정 파일은 `~/.claude/statusline/settings.json`입니다. 없으면 위의 기본 배치(한 줄)로 그립니다. `/sl init`이 기본 배치를 파일로 만들어 주고, 손으로 고친 파일은 다음 프롬프트에서 반영됩니다.

```json
{
  "version": 1,
  "powerline": { "enabled": true, "separator": "" },
  "theme": "nord",
  "minimal": true,
  "lines": [
    {
      "enabled": true,
      "items": [
        { "type": "model", "merge": true },
        { "type": "thinking-effort" },
        { "type": "flex-separator" },
        { "type": "claude-session-id", "enabled": false }
      ]
    }
  ]
}
```

| 키 | 뜻 |
|---|---|
| `lines[].enabled`, `items[].enabled` | 줄·항목을 끕니다. 꺼도 순서와 옵션은 남습니다 |
| `powerline` | 구간마다 배경을 칠하고 화살표로 잇습니다. 끄면 `separator`로 잇습니다 |
| `theme` | `nord`, `nord-aurora`, `null`. 구간마다 색을 돌려쓰고, 색 순서는 줄을 넘어 이어집니다 |
| `minimal` | 라벨 없이 값만 보입니다 (`Model: Opus 5.5` → `Opus 5.5`) |
| `refresh` | 값을 다시 모으는 주기(초). `gitSeconds` 5, `apiSeconds` 180, `ghSeconds` 120, `statusSeconds` 300, `clockSeconds` 30, `customSeconds` 30 |

항목마다 줄 수 있는 옵션입니다. `/sl set <주소> 키=값`으로도 바꿉니다.

| 옵션 | 뜻 |
|---|---|
| `color`, `bg` | 글자 색·배경색 (`#RRGGBB`). 테마보다 우선합니다 |
| `bold`, `dim` | 굵게·흐리게 |
| `merge` | 다음 항목과 한 구간으로 묶습니다. 화살표나 구분자 없이 같은 테마 색을 씁니다 |
| `raw`, `label` | 라벨을 떼거나 바꿉니다. `label`은 `minimal`에서도 보입니다 |
| `maxWidth` | 넘으면 `…`로 자릅니다. `current-working-dir`는 라벨을 남기고 경로 앞쪽 폴더를 빼서 끝 폴더를 지킵니다 (`cwd: …/plugins/statusline`) |
| `showZero` | 0이라서 숨는 값을 보이게 합니다 |
| `text`, `symbol`, `url` | `custom-text`, `custom-symbol`, `link`에 넣을 내용 |
| `id`, `command` | `custom-command`의 이름과 실행할 명령(argv 배열). 셸을 거치지 않고 실행하며 출력의 첫 줄만 씁니다 |
| `width` | `context-bar`의 칸수(기본 16) |
| `ttlMinutes` | `cache-timer`가 쓰는 캐시 유지 시간 |
| `format` | 위젯마다 뜻이 다릅니다. `context-bar`에 `percent`를 주면 토큰 수 없이 막대와 퍼센트만, `git-review`에 `number`를 주면 PR 제목 없이 번호만 보입니다 |

설정에 틀린 곳이 있어도 상태줄은 뜹니다. 모르는 위젯과 틀린 옵션만 버리고, 버린 이유는 `/sl` 목록 아래에 나옵니다.

## 값을 어디서 가져오나요

위젯 타입 이름은 ccstatusline의 것을 그대로 씁니다. 전체 목록은 `/sl widgets`로 봅니다.

| 위젯 | 가져오는 곳 |
|---|---|
| 모델, 버전, 세션 id, 작업 디렉터리, 컨텍스트, 5시간·주간 사용량, 비용 | Claude Code가 mod에 넘겨주는 값. 네트워크 호출이 없습니다 |
| 토큰 합계, 캐시, 속도, 압축 횟수 | 세션 기록(트랜스크립트)에서 이어 온 값에 턴마다 더합니다 |
| 노력 수준, 세션 이름, 출력 스타일, 음성, 샌드박스, 원격 제어 | 훅 입력, 세션 기록, Claude Code 설정 |
| 계정 이메일 | `~/.claude.json` |
| git 위젯 | `git status` 한 번으로 대부분을 채웁니다. 변경 줄 수·원격·worktree는 그 위젯이 켜졌을 때만 `git`을 더 부릅니다 |
| `git-review`, `git-ci-status` | `gh pr view` |
| jj 위젯 | `jj log`, `jj diff` |
| `free-memory` | `vm_stat`, `sysctl` (macOS) |
| `custom-command` | 설정에 적은 명령 |
| 모델별 주간 사용량, 추가 사용량 | `api.anthropic.com`의 사용량 API. 로그인 정보는 Claude Code가 요청에 직접 넣고 mod에는 넘어오지 않습니다 |
| `claude-status` | `status.claude.com`의 상태 API |

## ccstatusline과 다른 점

| 위젯 | 차이 |
|---|---|
| `vim-mode` | 지금이 INSERT인지 NORMAL인지는 mod가 읽을 곳이 없습니다. 편집기가 vim 모드로 설정됐는지만 보입니다 |
| `worktree-mode`, `worktree-name`, `worktree-branch` | 세션을 `--worktree`로 열었는지는 보지 않습니다. 현재 디렉터리가 linked worktree면 worktree로 봅니다 |
| `worktree-original-branch`, `jj-workspace` | 없습니다. 앞의 것은 값을 얻을 곳이 없고, 뒤의 것은 jj로 실제 확인하지 못했습니다 |
| `input-speed`, `output-speed`, `total-speed` | 토큰 수를 턴 길이로 나눕니다. 도구 실행 시간이 섞인 턴 평균입니다 |
| `cache-timer` | 캐시 유지 시간이 밖으로 드러나지 않아 `ttlMinutes`(기본 5)로 정합니다 |
| `session-clock` | 세션이 꺼져 있던 시간도 셉니다 |
| `link` | 글자만 그립니다. 눌리지 않습니다 |
| 값이 없을 때 | 자리 표시 없이 숨습니다. 0인 개수는 `showZero`를 줘야 보입니다 |
| 테마 | `nord`, `nord-aurora` 둘뿐입니다. 그라디언트와 줄 사이 자동 정렬은 없습니다 |

## 하지 않는 것

- `settings.json`의 `statusLine` 설정을 지우거나 고치지 않습니다.
- 프로젝트마다 다른 배치를 두지 않습니다. 설정 파일은 `~/.claude/statusline/settings.json` 하나입니다.
- jj 위젯은 출력 해석만 테스트했고 실제 jj로 돌려 보지 않았습니다.

## 왜 이렇게 만들었나요

**`statusLine` 설정 대신 왜 mod로 그리나요?**
`statusLine`은 다시 그릴 때마다 명령 하나를 통째로 실행하고, 그 명령은 모델이나 컨텍스트처럼 Claude Code가 이미 아는 값도 매번 입력으로 받아 다시 계산합니다. mod는 그 값을 이벤트로 받습니다. 프로세스는 git처럼 Claude Code 밖에 있는 값이 필요할 때만 띄웁니다.

**상태줄용으로 보이는 `$.ui.status`는 왜 쓰지 않나요?**
직접 띄워 보니 플러그인 하나에 글자 한 줄만 쓸 수 있었습니다. ANSI 색과 줄바꿈은 깨진 글자로 찍혔고, 앞에 `⚠ <플러그인>:`이 붙었습니다. 상태줄이 아니라 알림용입니다.

**왜 힌트 줄 아래에 그리나요?**
프롬프트 아래 힌트 줄(`PromptHint`)은 여러 줄과 색을 그릴 수 있는 자리입니다. Claude Code의 힌트는 그대로 두고 그 아래에 줄을 더하므로 원래 안내를 가리지 않습니다.

## 개발

저장소 루트에서 실행합니다.

```bash
node --test "plugins/statusline/**/*.test.mjs"
claude plugin validate plugins/statusline
```

`scripts/lib/`는 파일시스템을 만지지 않는 순수 함수입니다. 설정 다듬기와 ccstatusline 설정 옮기기(`config.mjs`), 배치(`layout.mjs`), 위젯(`widgets/`), `/sl` 인자 해석(`command.mjs`), git·gh·jj 출력과 세션 기록 해석(`parse-*.mjs`)이 여기 있고 테스트도 여기만 합니다. 값 모으기, 이벤트 연결, 그리기는 어댑터 `hooks/register.mjs` 하나가 맡습니다. 어댑터는 실측으로 확인할 대상이라 단위 테스트는 하지 않고, `claude plugin validate`가 읽어 내는 훅·호출 목록으로 확인합니다.
