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

| 저장소 | 새 링크 | 본 것 | 틀린 것 | 원인 |
|---|---|---|---|---|
| SigNoz | 703 | 30 | 24 | A 20, B 4 |
| dspace-angular | 46 | 30 | 0 | |
| angular-spotify | 10 | 10 | 1 | C |
| bitwarden-server | 0 | 30 | 0 | |
| ErsatzTV | 0 | 30 | 0 | |
| bulletproof-react | 174 | 30 | 2 | D |
| actual | 426 | 30 | 1 | A |
| social-app | 995 | 30 | 2 | A |
| dub | 172 | 30 | 2 | E |
| tensorboard | 187 | 30 | 0 | |
| ngrx-platform | 24 | 24 | 0 | |
| Kavita | 441 | 30 | 0 | |
| fullstackhero | 209 | 30 | 0 | |
| SimplCommerce | 14 | 14 | 0 | |
| super-productivity | 2,890 | 30 | 0 | |
| spartacus | 620 | 30 | 0 | |
| Practical.CleanArchitecture | 247 | 30 | 1 | F |
| novu | 921 | 30 | 0 | |

CleanArchitecture, mattermost, Sonarr, Squidex 는 새 링크가 없다.

## 틀린 원인

- **A. 테스트의 상태는 그 테스트 안에만 있다.** 키 없이 부른 `refetchQueries()`·`invalidateQueries()` 가 앱의 모든
  쿼리에 이어진다. 테스트 파일이 부르면 그 테스트가 만든 클라이언트에만 닿는다. SigNoz 에서 두 줄이 418건을 만든다.
  서로 다른 두 테스트 파일 사이의 링크도 같은 이유로 틀리다. 5개 저장소에 147건 있다.
- **B. 배열 키의 칸 경계를 잃는다.** 키가 `` [`/api/v1/x/${id}`] `` 처럼 한 칸이면 `` [`/api/v1/x/${id}/keys`] `` 의
  앞부분이 아니다. TanStack Query 는 칸 단위로 견준다. code-map 은 칸 안의 `/` 로도 나눠 이었다.
- **C. `this.select` 는 전역 store 가 아니다.** `ComponentStore` 를 상속한 클래스가 자기 상태를 고르는 것이다.
- **D. 객체 칸과 값 칸을 같은 것으로 본다.** `['discussions', discussionId]` 가 `['discussions', { page }]` 에 이어진다.
- **E. 글자 뒤에 붙은 값을 경로로 본다.** `` `/api/folders/count${queryString}` `` 가 `folders/count` 를 두고
  `folders/[folderId]` 에 이어진다.
- **F. 다른 서버의 URL 이 포괄 라우트에 걸린다.** Angular 앱이 API 서버로 보내는 PUT·DELETE 가 옆에 있는 Next.js 앱의
  `api/[...path]` 에 이어진다.

## 남겨 둔 저장소의 합계 변화

- bitwarden-server 의 `http base-unknown` 72 → 36: 라우트 그룹을 받는 확장 메서드의 접두사가 풀렸다. 남은 것은
  `[Route]` 없이 관례 라우팅을 쓰는 컨트롤러다.
- ErsatzTV 의 `http dynamic-key` 1 → 0: `[HttpGet(ChannelLogoGenerator.GetRoute)]` 의 상수가 풀렸다.
- SigNoz 의 `http dynamic-key` 3 → 4: 실행할 때 정하는 주소로 보내는 요청이 이유와 함께 남았다.
- SigNoz 의 `event fact` 0 → 1: 다른 파일의 상수로 쓴 이벤트 이름이고, 맞다.
- dspace-angular 의 상태 링크 16 → 62: 새 46건 중 30건을 보았고 모두 맞다.
