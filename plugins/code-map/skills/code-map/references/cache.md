# 캐시

## 위치

```
CODE_MAP_CACHE_DIR                    설정돼 있으면 여기
${CLAUDE_CONFIG_DIR:-~/.claude}/code-map/cache   기본

<root>/<repo-key>/        repo-key = 저장소 루트 realpath 의 sha256 앞 16자
  meta.json               { repoPath, lastUsed }
  graph.json              사실 층 — HEAD 가 같고 트리가 깨끗하고 추출기 표식(salt)이 같으면 재사용
  facts.json              파일별 사실 — 파일의 git blob id 가 같으면 다시 파싱하지 않는다
  model.json              의미 층 — 네가 쓴 그룹
  changes.json            마지막 changes 결과 — 변경 파일과 변경 전후의 그래프
  map.mmd                 마지막 map 그림
  states/<이름>/chart.mmd, report.txt   check --out DIR 을 주면 그 폴더에 대신 쓴다
```

## 파일별 사실

graph.json 을 다시 만들어야 할 때(HEAD 가 바뀌었거나 트리가 더러울 때)도 내용이 그대로인 파일은 facts.json 에서 꺼낸다.

- 키는 파일 내용의 git blob id 다. 수정되지 않은 tracked 파일은 `git ls-files -s` 가 준 id 를 쓰므로 읽지도 않는다. 수정·untracked 파일과 git 밖 저장소는 내용을 읽어 같은 방식으로 계산한다.
- facts.json 과 graph.json 에는 그것을 쓴 추출기의 표식(salt)이 함께 들어 있다. `scripts/lib/*.mjs` 의 내용과 web-tree-sitter·tree-sitter-wasm 판으로 만든 값이다. 표식이 다르면 graph.json 을 다시 만들고 파일 전부를 다시 파싱한다. 같은 소스라도 추출기가 바뀌면 사실과 간선이 달라지기 때문이다 — 플러그인을 업데이트한 뒤 같은 커밋에서 돌려도 옛 그래프를 쓰지 않는다.
- extract 출력의 `factCache: {parsed, reused}` 가 이번에 파싱한 파일 수와 꺼내 쓴 파일 수다. graph.json 을 통째로 재사용했으면 `null` 이다.
- 파싱은 파일이 100개를 넘으면 worker thread 여러 개로 나눠 돌린다(코어 수 − 1 까지).

대상 저장소에는 아무것도 쓰지 않는다. `CLAUDE_PLUGIN_DATA` 는 쓰지 않는다. 훅에는 그 변수가 주어지지만, 스킬이 부르는 Bash 에서도 주어진다는 보장이 없기 때문이다. 경로가 실행 맥락마다 달라지면 캐시가 둘로 갈라진다.

## 용량

- 상한은 `CODE_MAP_CACHE_MAX` 다. 기본 `2G` 이고 `500M`·`10G`·`1.5g`·바이트 수를 받는다. 형식이 틀리면 기본값으로 넘어가지 않고 종료코드 2 로 멈춘다.
- extract·check·cache 명령이 끝날 때마다 정리한다. 저장소 폴더 합이 상한을 넘으면 `lastUsed` 가 가장 오래된 저장소부터 폴더째 지운다(LRU).
- 지금 작업 중인 저장소는 지우지 않는다. 그 하나만으로 상한을 넘으면 `overCap: true` 로 알린다.
- 지우기 전에 대상 경로가 캐시 루트 안인지 확인한다. 동시 실행은 `<root>/.evict.lock`(mkdir) 로 막는다. 락이 10분보다 오래됐으면 죽은 세션이 남긴 것으로 보고 넘겨받는다.

정리되면 model.json 도 사라진다. 다음 실행 때 의미 층을 다시 써야 한다(토큰 비용). 그래프 JSON 은 보통 저장소 하나에 MB 단위라 2G 에서 정리가 일어나는 일은 드물다.

`node code-map.mjs cache` 는 현재 위치·상한·합계를 보여 주고, 즉시 정리한다.
