# 통합 링크 — import 가 잇지 않는 연결

import 가 잇지 않는 파일 사이의 연결 — 프론트 호출과 그 요청을 받는 서버 라우트, RPC·이벤트 발행과 구독, 같은 테이블을 쓰는 ORM 엔티티·쿼리, 같은 키를 쓰고 읽는 프론트 상태 — 를 `graph.json` 의 `links` 에 따로 둔다.

## 링크 한 줄

각 링크는 양 끝 파일·줄, 종류(`http`·`rpc`·`event`·`table`·`state`), 키, 신뢰도(`fact`: 키가 코드에 적혀 있음, `inferred`: 규약으로 채움)를 갖고, 받는 쪽이 둘 이상이면 `ambiguous` 다. 짝을 못 찾은 지점은 이유와 함께 `unresolved` 에, 문법이 못 읽어 지점을 놓쳤을 수 있는 파일은 종류별 `coverage` 의 gaps 에 남는다.

## 그림과 명령

- path 와 focus --file 은 import 간선과 통합 링크를 함께 건너간다. Mermaid 에서 import 는 `-->`, 확인된 링크는 `==>`, 추정 링크는 `-.->` 이고 라벨은 `종류 키`(동점이면 끝에 `?`)다. 따라갈 종류는 `--kinds` 로 고른다. map·hubs 는 의존 간선만 본다.
- `extract --env VITE_API=/api,…` 는 URL·키를 만드는 환경 변수 값을 준다. `.env` 파일은 읽지 않는다. 준 값은 `graph.json` 에 남아 다음 실행이 그대로 쓰고, 값이 바뀌면 그래프를 다시 만든다.
- `skeleton --from <파일> --out flow.model.mjs` 는 그 파일에서 `--depth` 홉 안에 건너는 링크마다 `SEND_…`·`RECEIVE_…` 이벤트를 model.json 그룹별 병렬 영역에 넣은 states 모델을 쓴다. 규칙은 비워 둔다 — 쓰는 법은 `states-model.md` "통합 지점에서 시작하기".

## 잇지 않는 것

무엇과도 맞아 버리는 것은 잇지 않는다: 경로가 매개변수뿐인 라우트(prefix 를 못 찾은 `/:id`, 루트 `/`)는 `no-literal` 로 unresolved 에 남고, 런타임이 모든 객체에 주는 이벤트(`close`·`error`·`data`·`exit` 등)는 이름이 같아도 잇지 않으며, 클라이언트를 모르는 `x.get('key')` 는 문자열에 `/` 가 있을 때만 HTTP 호출로 본다. EF 가 마이그레이션마다 쓰는 스냅샷 파일의 테이블 매핑은 읽지 않는다.

지원하는 라이브러리·프레임워크 목록과 행 형식은 `scripts/lib/point-packs.mjs` 머리 주석이 정한다.
