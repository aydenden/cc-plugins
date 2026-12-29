# code-map 유지보수

저장소 공통 규칙은 루트 `CLAUDE.md` 에 있다. 여기에는 code-map 을 고칠 때만 필요한 것을 적는다.

## DI 정확도 테스트

`shared/test/di-corpus.test.mjs` 는 공개 저장소를 받아 둔 채로 돈다. 없으면 실패한다. 루트의 Tests 절에 있는
명령에 더해 처음 한 번 아래를 저장소 루트에서 실행한다. 받는 곳은 `~/.cache/code-map-accuracy` 다.

```bash
node shared/import-accuracy/spring-di.mjs   # spring-petclinic, mall, halo
node shared/import-accuracy/aspnet-di.mjs   # CleanArchitecture, eShop, jellyfin
```

추출 결과를 일부러 바꿨으면 해당 프레임워크의 명령에 `--update` 를 붙여 `di-baseline.json` 을 다시 쓰고,
새 항목마다 받아들이는 이유를 적는다. 같은 파일을 쓰므로 `--update` 는 한 번에 하나씩 돌린다.
teable 은 느려서 테스트에 없다. NestJS 쪽을 고쳤으면 `nest-di.mjs --repo teable` 로 따로 잰다.

## 통합 링크 테스트

`shared/test/link-corpus.test.mjs` 도 받아 둔 저장소로 돈다. 처음 한 번 아래를 저장소 루트에서 실행한다.

```bash
node shared/import-accuracy/link-measure.mjs --group guard   # 링크와 unresolved 의 합계, facts.json 크기
node shared/import-accuracy/state-measure.mjs                # 액션·쿼리 키를 TypeScript 심볼과 비교
node shared/import-accuracy/route-measure.mjs                # 라우트를 저장소의 OpenAPI 문서와 비교
```

합계를 일부러 바꿨으면 `link-measure.mjs --update` 로 `link-baseline.json` 을 다시 쓰고, `state-corpus.json` 과
`route-corpus.json` 의 `expect` 를 고친다. 이유는 커밋에 적는다. `--update` 는 `factsBytes` 를
바꾸지 않는다. 15% 는 처음 적은 크기에서 잰다. 링크를 하나씩 보려면 `--details FILE` 을 준다.

측정은 정답과 결과를 `~/.cache/code-map-accuracy-kept` 에 저장해 두고, 저장소 커밋·계산하는 코드·패키지·node 버전이 모두
같을 때만 다시 쓴다(`shared/import-accuracy/kept.mjs`). 모두 새로 계산하려면 `KEPT_RESULTS=off` 를 준다. 새 측정이 입력을
하나 더 읽게 되면 `keep` 의 `inputs` 에도 넣는다. 빠뜨리면 낡은 결과로 통과한다.

파일에서 뽑은 facts 도 같은 곳에 저장해 측정끼리 나눠 쓴다(`shared/import-accuracy/kept-facts.mjs`). 파일의 글자와 그
언어를 뽑는 코드가 같으면 다시 파싱하지 않는다.

- `graph.mjs`, `link.mjs`, `routes.mjs` 처럼 그래프 쪽만 고치면 아무 파일도 다시 읽지 않는다. 추출 쪽 모듈(`facts.mjs` 가
  import 하는 것)이 그래프 쪽 모듈을 import 하면 이 이점이 사라진다.
- `scripts/packs/*.json` 의 묶음과 그것을 읽는 모듈을 고치면 JS 만 다시 읽는다. `extract` 의 캐시는 이보다 좁게, 고친 묶음의 이름이나
  패키지가 적힌 파일만 다시 읽는다(`fact-cache.mjs`).
- `point-packs.mjs`·`di-packs.mjs` 의 행과 `injections-csharp.mjs`·`injections-nest.mjs`·`exprs.mjs`·`origins.mjs` 를 고치면 그 언어만 다시 읽는다.
  `points.mjs`·`syntax.mjs` 처럼 여러 언어가 쓰는 파일을 고치면 전부 다시 읽는다.
- 한 언어만 쓰는 새 모듈은 `kept-facts.mjs` 의 `READERS` 에, 언어별 행을 가진 새 표는 `TABLES` 에 적는다. 적지 않으면 모든
  언어의 것으로 친다.

저장소는 `link-corpus.json` 의 `group` 으로 나뉜다. `guard` 는 테스트가 지키고 `hand` 는 손으로 잰다. `held` 는 규칙이
본 저장소에만 맞는지 보려고 남겨 둔 것이라, 규칙을 만드는 동안 그 코드를 열지 않는다.
