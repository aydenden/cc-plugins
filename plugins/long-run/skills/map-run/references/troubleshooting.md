# 가드가 이상할 때

`status` 가 기대와 다르거나, 가드가 되밀어야 할 때 안 되밀거나, `claim` 이 거부될 때 읽는다. 명령의 `{루트}` 는
SKILL.md 가 알려 준 플러그인 루트다.

```bash
node "{루트}/scripts/frontier-guard.mjs" status
```

## status 읽기

인자 없이 불러도 이 세션의 컨텍스트를 잰다 — 세션 id 는 Claude Code 가 Bash 에 싣는 `CLAUDE_CODE_SESSION_ID` 로
알고, 값은 mod 가 남긴 측정(없으면 트랜스크립트)이다. 출력의 `source` 가 `session`·`transcript` 면 잰 값이고,
`measured: false`(`source: none`)일 때만 «계측 불가» 다.

마커는 **지금 위치의 worktree 별로** 갈린다(`$HOME/.claude/long-run/frontier-guard/<키>.json`,
`LONG_RUN_STATE_ROOT` 로 옮긴다). 그래서 병렬 worktree 의 세션들은 서로를 건드리지 않고, 같은
worktree 에서는 주인 세션 하나만 판정된다.

## 증상별

- **`frontier` 가 `null` — bd 를 못 읽었다.** 가드는 되밀지 않고 사람에게 토스트로 알리며 선언은 남긴다
  (상태줄에는 `밀기 ? · 막힘 ? · 질문 ?`). 실패 사유와 소요 시간은 상태 루트의 `logs/bd-read.log` 에 쌓인다.
  이때 게이트는 거부하지 못한다. bd 가 돌아오면 다음 멈춤부터 다시 판정한다. 동시 조회 셋 중 하나만 시한에
  걸려도 `null` 이 되므로, bd 가 그 worktree 에서 단독으로 답하는데 `status` 만 `null` 이면 환경을 고치기 전에
  `status` 를 한 번 더 돌린다 — 첫 회만 `null` 이고 다음 회에 서는 경우가 있다
- **`claim` 이 `bd schema` 에 칸이 없다며 거부한다 — bd 가 바뀌었다.** 그 bd 로는 가드가 틀리게 민다 —
  메시지의 빠진 칸을 사용자에게 알리고 멈춘다. 손으로 판정을 흉내 내며 밀지 않는다. `bd-read.log` 에 `shape`
  줄이 쌓이는 것도 같은 고장이다(schema 에는 있지만 그 명령의 출력에 칸이 없다)
- 🚨 **`measured: false` — 컨텍스트를 못 쟀다.** 이 동안 가드는 인계를 지시하지 못한다. 여유로 읽지 않는다. 세션이
  응답을 하나 더 마친 뒤 `status` 를 다시 돌리고, 그래도 같으면 사용자에게 알린다
- **맵을 미는 세션이 갑자기 안 막힌다 — 주인이 아니다.** `status --session <id>` 의 `owner` 와
  `marker.session.id` 를 본다 — 다른 세션이 claim 해 주인이 넘어갔거나, 인계 뒤 claim 을 건너뛴 것이다. 그
  세션에서 `claim` 을 다시 하면 된다. 상태줄에는 `다른 세션이 주인` 으로 나온다
- **`bd close` 가 `assignee is "X", actor is "Y"` 로, 또는 claim 이 `already claimed by X` 로 거부된다.** 담당자는 그 일을 잡은
  worktree 이름이다. 닫을 때는 `--actor X` 를 준다(`--force` 로 넘기지 않는다). 이어받을 때는 X 에서 돌고 있는 세션이 없는 것을
  확인하고 `bd update {id} --claim --assignee {이 worktree} --actor X` 로 옮긴다 — worktree 를 옮긴 인계와, 담당자가 사람
  계정인 옛 티켓이 이 경우다
- **선언을 못 찾는다 — cwd 가 git 저장소 밖이다.** 키가 cwd 로 떨어져, 그 상태로 폴더를 옮겨 다니면 가드가
  **아무것도 안 하는 쪽**으로 고장난다(막는 쪽이 아니다). `status` 의 `markerPath` 로 확인한다
- **훅을 고쳤는데 그대로다.** 훅은 세션이 뜰 때 읽힌다. `hooks/hooks.json` 을 고쳤으면 새 세션부터 적용된다
  (`--plugin-dir` 로 띄운 세션의 mod 는 저장하면 다시 읽힌다)
