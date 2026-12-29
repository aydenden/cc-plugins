# 설계 문서

구현 전에 판단을 적어두고, 구현 후에는 그 판단이 맞았는지 확인할 수 있게 남긴다.
현재 동작의 정본은 언제나 코드와 각 플러그인 README이며, 이 문서들은 **왜 그렇게 됐는지**를 담당한다.

## 살아있는 설계

| 문서 | 상태 |
|---|---|
| [`2026-08-16-book-ingest-pipeline-design.md`](2026-08-16-book-ingest-pipeline-design.md) | 구현 완료 → `plugins/llm-wiki` 의 `ingest-book` |
| [`2026-12-26-code-map-di-design.md`](2026-12-26-code-map-di-design.md) | 설계 완료, 구현 전 → 맵 `ccp-5ok` |
| [`2026-12-28-code-map-key-resolution-design.md`](2026-12-28-code-map-key-resolution-design.md) | 구현 완료 → `plugins/code-map` 의 통합 링크 |
| [`2026-12-28-code-map-link-test-plan.md`](2026-12-28-code-map-link-test-plan.md) | 구현 완료. 위 설계의 0단계 |
| [`2026-12-28-code-map-dotnet-routes-design.md`](2026-12-28-code-map-dotnet-routes-design.md) | 구현 완료 → `plugins/code-map` 의 통합 링크 |
| [`2026-12-29-code-map-library-packs-design.md`](2026-12-29-code-map-library-packs-design.md) | 구현 완료 → `plugins/code-map` 의 `packs`. 선언이 키인 상태는 재고 나서 만들지 않았다 |

## 접은 설계

[`archived/`](archived/) — 폐기·이관한 설계와 그 이유.
