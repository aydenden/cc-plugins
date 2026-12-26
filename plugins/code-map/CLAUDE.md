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
