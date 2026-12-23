# 질문의 답과 위임

사람이 주차한 질문에 답했거나, 묻지 말고 진행하라고 맡겼을 때 읽는다. 명령의 `{루트}` 는 SKILL.md 가 알려 준 플러그인 루트다.

## 사람이 답했다

그 말의 원문을 인용해 닫는다. AskUserQuestion 으로 받은 답이면 고른 선택지 라벨(직접 친 글이면 그 글)을 그대로 인용한다. 답이 아닌
말(「계속해」)을 답으로 인용하지 않는다:

```bash
node "{루트}/scripts/frontier-guard.mjs" answer {질문id} --quote "{사람이 친 원문}" --answer "{뜻}"
```

질문이 닫히면 막힌 티켓이 풀린다. 답은 헌장의 「확정된 결정」에 근거까지 옮긴다.

## 사람이 위임했다

「묻지 말고 진행해」, 「자러 가니 알아서 해」 같은 말의 원문으로 켠다. 위임은 **헌장의 목표대로** 푼다:

```bash
node "{루트}/scripts/frontier-guard.mjs" delegate --quote "{사람이 친 원문}"
node "{루트}/scripts/frontier-guard.mjs" delegate-answer {질문id} --choice "{고른 것}" --cite "{Destination·완료 조건 원문}" --why "{이유}"
```

- `--cite` 는 Destination·완료 조건의 원문이어야 한다. 근거를 못 대거나 위임을 켠 뒤 목표 절이 바뀌었으면 거부된다 — 그 질문은
  **사람 몫으로 남긴다.** 고르려고 목표를 고쳐 쓰지 않는다
- 위임 중에도 질문 티켓은 그대로 만들고 의존을 건다 — 그것이 맵을 닫기 전 보고서(`close.md`)에 실릴 기록이다
- 끌 때는 `delegate --off` 다
