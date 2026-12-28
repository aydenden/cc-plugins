# code-map 통합 링크 표본 판정

2026-12-28. 저장소마다 새로 생긴 링크를 30개씩 뽑아 양쪽 소스를 읽고 맞는지 판정했다. 새 링크가 30개보다 적으면
전부 보았다. 규칙을 만드는 동안 열지 않은 저장소 5곳(SigNoz, dspace-angular, angular-spotify, bitwarden-server,
ErsatzTV)도 여기서 처음 열었다.

## 방법

- «새 링크»는 라우트와 키를 다른 파일까지 따라가기 전의 결과에 없던 것이다. 저장소 커밋은 `link-corpus.json` 에 있다.
- 씨앗을 고정해 섞은 뒤 키가 서로 다른 것부터 뽑았다. 같은 키가 표본을 채우지 않게 하려는 것이다.
- bitwarden-server 와 ErsatzTV 는 새 링크가 없어, 지금 있는 링크에서 뽑았다.
- 이은 두 줄이 실행 중에 같은 요청, 같은 액션, 같은 캐시 항목을 가리키면 맞는 것으로 보았다. `?` 가 붙은 링크는
  후보 가운데 하나라는 뜻이므로, 후보로 타당하면 맞는 것으로 보았다.

## 결과

| 저장소 | 새 링크 | 본 것 | 틀린 것 | 원인 | 고친 뒤 새 링크 | 고친 뒤 틀린 것 | 더 본 것 |
|---|---|---|---|---|---|---|---|
| SigNoz | 703 | 30 | 24 | A 20, B 4 | 217 | 0 | 24 |
| dspace-angular | 46 | 30 | 0 | | 46 | 0 |  |
| angular-spotify | 10 | 10 | 1 | C | 9 | 0 | 0 |
| bitwarden-server | 0 | 30 | 0 | | 0 | 0 |  |
| ErsatzTV | 0 | 30 | 0 | | 0 | 0 |  |
| bulletproof-react | 174 | 30 | 2 | D | 119 | 0 | 2 |
| actual | 426 | 30 | 1 | A | 413 | 0 | 1 |
| social-app | 995 | 30 | 2 | A | 872 | 0 | 2 |
| dub | 172 | 30 | 2 | E | 176 | 0 | 2 |
| tensorboard | 187 | 30 | 0 | | 187 | 0 |  |
| ngrx-platform | 24 | 24 | 0 | | 24 | 0 |  |
| Kavita | 441 | 30 | 0 | | 442 | 0 |  |
| fullstackhero | 209 | 30 | 0 | | 204 | 0 |  |
| SimplCommerce | 14 | 14 | 0 | | 14 | 0 |  |
| super-productivity | 2,890 | 30 | 0 | | 2,890 | 0 |  |
| spartacus | 620 | 30 | 0 | | 616 | 0 |  |
| Practical.CleanArchitecture | 247 | 30 | 1 | F | 251 | 0 | 1 |
| novu | 921 | 30 | 1 | D | 918 | 0 | 1 |

CleanArchitecture, mattermost, Sonarr, Squidex 는 새 링크가 없다.

«고친 뒤»는 아래 원인을 모두 고친 다음 같은 표본을 다시 대조한 값이다. 틀린 것 34건이 모두 사라졌고 맞는 것은 그대로다.
사라진 자리는 고친 뒤의 새 링크에서 같은 씨앗으로 뽑아 채웠고(«더 본 것»), 33건이 모두 맞다. novu 의 1건은 처음에 맞다고 잘못 판정했고, 뒤에 «표본 밖에서 찾은 것»을 살피다 드러났다. angular-spotify 는 남은
9건을 처음에 다 보아 채울 것이 없다. 고치면서 새로 생긴 링크 24건(dub 10, Practical.CleanArchitecture 12, Kavita 1,
novu 1)도 모두 읽었고 맞다.

## 틀린 원인

여섯 모두 고쳤다. 각 항목의 끝에 지금 어떻게 하는지를 적는다.

- **A. 테스트의 상태는 그 테스트 안에만 있다.** 키 없이 부른 `refetchQueries()`·`invalidateQueries()` 가 앱의 모든
  쿼리에 이어진다. 테스트 파일이 부르면 그 테스트가 만든 클라이언트에만 닿는다. SigNoz 에서 두 줄이 418건을 만든다.
  서로 다른 두 테스트 파일 사이의 링크도 같은 이유로 틀리다. 5개 저장소에 147건 있다.
  → 둘 다 잇지 않는다. 테스트가 키를 적어 제품 코드에 잇는 것은 그대로 둔다.
- **B. 배열 키의 칸 경계를 잃는다.** 키가 `` [`/api/v1/x/${id}`] `` 처럼 한 칸이면 `` [`/api/v1/x/${id}/keys`] `` 의
  앞부분이 아니다. TanStack Query 는 칸 단위로 견준다. code-map 은 칸 안의 `/` 로도 나눠 이었다.
  → 칸 단위로 견준다.
- **C. `this.select` 는 전역 store 가 아니다.** `ComponentStore` 를 상속한 클래스가 자기 상태를 고르는 것이다.
  → 상태를 읽는 곳으로 치지 않는다.
- **D. 객체 칸과 값 칸을 같은 것으로 본다.** `['discussions', discussionId]` 가 `['discussions', { page }]` 에 이어진다.
  → 객체로 적은 칸과 이름이 id 인 값의 칸은 잇지 않는다. 이름으로 알 수 없는 값은 무엇과도 맞는 것으로 둔다.
- **E. 글자 뒤에 붙은 값을 경로로 본다.** `` `/api/folders/count${queryString}` `` 가 `folders/count` 를 두고
  `folders/[folderId]` 에 이어진다.
  → 글자 부분과 똑같이 끝나는 라우트가 있으면 그쪽에 잇는다. 없으면 칸 전체를 값으로 본다.
- **F. 밖에서 채우는 필드의 빈 초기값을 상수로 읽는다.** `@Input() roleId = ""` 의 빈 글자가 그대로 들어가
  `roles/${this.roleId}/users/${id}` 가 `roles//users/…` 가 된다. 맞는 라우트를 놓치고, 옆에 있는 Next.js 앱의
  `api/[...path]` 와 `roles/{id}` 에 이어진다.
  → `private`, `readonly`, `#` 이 아닌 필드의 빈 초기값은 알 수 없는 값으로 둔다.

## 표본 밖에서 찾은 것

표본을 고친 뒤 다른 씨앗으로 90건을 더 뽑아 보았고, 원인 D 와 같은 것이 social-app 에 27건 더 있었다.
`['profile', did]` 가 테스트의 `['profile', { did }, …]` 에 이어졌다. id 로 보는 이름에 `did`·`uuid` 등을 더하고
`did ?? ''` 처럼 대신할 값이 붙은 것도 id 로 보아 모두 없앴다.

모르는 값의 칸이 객체 칸에 이어진 링크는 저장소 22곳에 117건 있었다. social-app 의 9건은 양쪽이 같은 키 함수를 쓴다.
novu 의 108건 중 104건은 자동 생성된 한 파일 안에서 자기 키를 쓰는 짝이라 맞는 것으로 보았다(하나씩 읽지는 않았다).
나머지 4건은 틀렸다. `agentsIntegrationsList.ts` 와 `subscribersTopicsList.ts` 의 `[…, 'list', ...queryKeyBase]` 가
`integrationsList.ts` 와 `topicsList.ts` 의 `[…, 'list', { … }]` 에 이어졌다. 매개변수의 타입에
`[identifier: string, …]` 로 적힌 튜플을 읽어 첫 칸이 글자인 것을 알게 하자 4건만 사라졌다.

## 남겨 둔 저장소의 합계 변화

- bitwarden-server 의 `http base-unknown` 72 → 36: 라우트 그룹을 받는 확장 메서드의 접두사가 풀렸다. 남은 것은
  `[Route]` 없이 관례 라우팅을 쓰는 컨트롤러다.
- ErsatzTV 의 `http dynamic-key` 1 → 0: `[HttpGet(ChannelLogoGenerator.GetRoute)]` 의 상수가 풀렸다.
- SigNoz 의 `http dynamic-key` 3 → 4: 실행할 때 정하는 주소로 보내는 요청이 이유와 함께 남았다.
- SigNoz 의 `event fact` 0 → 1: 다른 파일의 상수로 쓴 이벤트 이름이고, 맞다.
- dspace-angular 의 상태 링크 16 → 62: 새 46건 중 30건을 보았고 모두 맞다.
