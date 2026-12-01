# 맵을 닫는다 — 닫기 전 검증

SKILL.md 6단계에서 프론티어가 비어 가드가 검증을 지시하면 읽는다. 명령의 `{루트}` 는 SKILL.md 가 알려 준 플러그인
루트다 — Bash 환경에는 `CLAUDE_PLUGIN_ROOT` 가 없으므로 경로를 그대로 붙여 부른다.

열린 자식이 0 이라는 것은 「다 했다」일 수도, 「티켓을 안 만들었다」일 수도 있다. 그래서 가드는 놓아주지 않고
닫기 전 검증을 지시한다.

## 검증

1. **새 컨텍스트의 서브에이전트 하나**에게 헌장(Destination·완료 조건·확정된 결정)과 이 맵의 변경 범위를
   주고, **완료 조건 각 줄을 실제로 돌려 참/거짓과 출력**을 받는다. 일한 세션이 자기 일을 참이라고 읽는
   것은 자기 보고라서 판정하는 쪽을 갈아 끼운다. 서브에이전트는 하나다 — 팬아웃하지 않는다
2. 헌장의 **「아직 규정 못 한 것」이 비었는지** 본다
3. 거짓인 줄과 남은 안개는 **티켓으로 만든다** — 프론티어가 다시 차고 가드가 평소대로 민다
4. **「확정된 결정」을 뒤집는 지적은 반영하지 않는다.** 리뷰어는 의도를 모른 채 방향을 바꿀 수 있다.
   SKILL.md 4단계처럼 `--labels human` 질문으로 주차한다

## 남의 스킬을 쓰는 두 경우

해당할 때만 그 스킬의 설치 위치를 찾는다. 출력의 `use:` 줄이 쓰는 법을, `MISSING` 이면 `install:` 줄이 설치
방법을 말한다:

```bash
node "{루트}/scripts/resolve-skill.mjs" pstack:benchmark-checklist --install "claude plugin marketplace add cursor/plugins 후 claude plugin install pstack@cursor-plugins"
node "{루트}/scripts/resolve-skill.mjs" pstack:correct --install "claude plugin marketplace add cursor/plugins 후 claude plugin install pstack@cursor-plugins"
```

- **완료 조건에 성능 수치가 있으면**(시간·처리량·메모리·크기) 그 줄은 숫자가 나온 것만으로 참이 되지 않는다 —
  한 번 잰 숫자, 한쪽만 튜닝한 비교, 일이 실제로는 돌지 않은 측정이 그대로 통과한다. 1번 서브에이전트의
  브리프에 `benchmark-checklist` 를 싣는다: `use: Read` 면 「`path:` 의 파일을 읽고 그 질문들에 답한 뒤
  판정하라」고 적는다. `MISSING` 이면 그 줄의 관측에 「측정 검증 없이 읽은 숫자」라고 적고 `install:` 을 알린다
- **같은 원인의 재작업이 두 번 이상 있었으면**(같은 종류의 실수로 티켓을 다시 열었거나 같은 이유로 되밀렸다)
  맵을 닫으며 사용자에게 `pstack:correct` 를 권한다. 그 실수를 저장소의 구조·타입·검사로 못 하게 만드는
  일이고, 이 맵의 완료 조건이 아니다 — 맵 안에서 직접 하지 않는다. 사용자가 이어서 하자고 하면 `use:` 줄대로 한다

## 위임 보고서

**위임으로 답한 질문이 있으면 먼저 보고서를 만든다.** 게이트는 그 전부를 담은 보고서가 없거나 close 명령에
경로가 없으면 맵을 닫지 못하게 한다. 맵을 닫고 나면 보고서 경로를 사용자에게 알린다:

```bash
node "{루트}/scripts/frontier-guard.mjs" delegation-report
```

## 닫기

전부 참이면 맵을 닫는다. 가드는 **맵이 닫힌 것을 보고서야** 마커를 지운다:

```bash
bd close {맵id} --reason "{완료 조건 줄마다의 관측. 다음 맵의 출발점이 될 표·경로, 위임 보고서 경로를 여기 남긴다}"
```
