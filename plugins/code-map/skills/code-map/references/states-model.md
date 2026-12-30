# states 렌즈 — 모델 작성 규칙

`code-map.mjs check <이름>.model.mjs` 는 XState v5 statechart 하나(또는 `sendTo` 로 서로 메시지를 보내는 여러 개)를 너비 우선(BFS)으로 끝까지 탐색한다. 이벤트 하나가 무엇을 하는지(중첩·병렬 상태, `always`, `raise`, 가드, context)는 XState 가 정하고, 어떤 상태가 있는지·어느 규칙이 깨지는지·가장 짧은 경로가 무엇인지는 검사기가 정한다. 규칙을 깨는 상태를 처음 만났을 때 그 경로가 **가장 짧은 반례**다. 탐색은 깨진 상태 뒤로도 계속되므로, 한 번 실행으로 모든 규칙을 본다. Java·TLA+ 없이 node 만 쓴다.

```js
// checkout.model.mjs — ES 모듈, default export 하나
// 모델 파일에서 xstate 를 import 하지 않는다. 함수로 export 하면 assign·raise 같은 도우미를 인자로 받는다
export default ({ assign }) => ({
  machine: {                                       // createMachine 에 넘길 설정 그대로
    initial: 'cart',
    context: { charges: 0 },
    states: {
      cart: { on: { PAY: { target: 'paying', actions: assign({ charges: ({ context }) => context.charges + 1 }) } } },
      paying: {
        on: {
          RETRY: { guard: 'canRetry', actions: assign({ charges: ({ context }) => context.charges + 1 }) },
          OK: 'paid',
        },
        after: { 30000: 'timedOut' },              // 지연은 아무 때나 끝날 수 있는 이벤트로 탐색한다
      },
      paid: { type: 'final' },                     // final 은 정상적인 끝 — 교착이 아니다
      timedOut: { type: 'final' },
    },
  },
  implementations: { guards: { canRetry: ({ context }) => context.charges < 2 } },  // 선택, createMachine 둘째 인자
  events: { PAY: [{}] },                           // 선택 — 데이터를 싣는 이벤트의 후보 값들
  invariants: { ChargedOnce: (s) => s.context.charges <= 1 },   // 독자가 동의한 규칙 — 이름은 그대로 보고에 나온다
  alwaysReachable: { CanStop: (s) => s.status === 'done' },     // 선택 — 어느 상태에서든 이 상태로 갈 길이 남아 있는가
  premises: { ChargedOnce: (s) => s.context.charges > 0 },      // 선택 — 규칙이 말하는 일이 실제로 일어나는가(공허한 통과 검사)
  maxStates: 50000,                                // 선택, 기본 50,000
  view: {                                          // 선택 — 그림을 독자의 말로
    title: 'Checkout',
    state: (s) => ({ cart: 'Cart', paying: 'Paying', paid: 'Paid', timedOut: 'Gave up' })[s.value],
    step: (event, from, to) => ({ PAY: 'you press pay', OK: 'the bank confirms', RETRY: 'the request retries' })[event],
  },
});
```

규칙·전제·`view` 함수가 받는 `s` 는 XState snapshot 이다. `s.value`, `s.context`, `s.matches('paying')` 를 쓴다.

## 상태와 이벤트

- 상태는 `{value, context}` 다. context 는 **JSON 으로 표현되는 값**(객체·배열·문자열·숫자·불리언·null)만 쓴다. 키 순서가 달라도 같은 상태로 친다(canonical JSON).
- 탐색하는 이벤트는 머신이 받는 이벤트 전부(`machine.root.events`)다. `after` 지연도 여기 들어가며, 보고에는 `after 30000ms` 로 나온다. 처리되지 않는 상태에서 보낸 이벤트는 무시된다.
- 가드가 이벤트의 값을 읽으면(`event.amount`) `events: { PAY: [{ amount: 2 }, { amount: 3 }] }` 처럼 후보 값을 적는다. 적힌 값마다 한 번씩 보낸다. 적지 않은 이벤트는 `{ type }` 만 보낸다.
- `raise` 로만 쓰는 내부 이벤트도 바깥에서 올 수 있는 것으로 탐색된다. 바깥에서 오면 안 되는 이벤트라면 이름을 따로 두거나 가드로 막는다.
- 모듈을 건너는 흐름이라면 아래 "통합 지점에서 시작하기"의 `skeleton` 으로 영역·이벤트 뼈대부터 만든다.
- 지원하지 않는 것: history 상태(상태를 JSON 으로 되돌릴 때 기록이 남지 않는다), invoke·spawn 한 자식 액터(자식은 움직이지 않는다), `sendParent`. 한 머신 안에서는 병렬 영역과 `raise` 로 주고받는다. 머신끼리 `sendTo` 로 주고받는 흐름은 아래 "모듈 사이의 메시지"처럼 `machines` 로 쓴다.
- 상태 수가 폭발하지 않게 상수를 작게 둔다(사용자 2명, 재시도 2번). 카운터처럼 끝없이 커지는 값에는 상한 가드를 단다. 상한에 닿으면 보고에 "stopped at the limit"이 나오고, 깨지지 않은 규칙은 holds 가 아니라 `not broken in the N state(s) explored — not proven` 이다. 상한 도달은 교착이 아니다.

## 규칙

- 독자가 동의한 문장 하나를 invariant 하나로 쓴다. 모델에 그 규칙을 표현할 변수가 없으면 context 에 추가한다. **규칙이 성립하게 만들려고 규칙을 약하게 고치지 않는다.**
- 나갈 길이 없는 상태는 `NoDeadlock` 위반이다. 정상적인 끝은 `type: 'final'` 로 표시한다. 교착을 아예 검사하지 않으려면 `checkDeadlock: false` 를 쓴다.
- 교착은 이유와 함께 나온다(`stuck:` 줄). **전이가 정의돼 있지 않음**(`no transition is defined out of this state`)은 모델에서 빠뜨린 전이를 의심하고, **모든 전이가 가드에 막힘**(`every transition out of it is blocked by a guard`)은 가드 조건의 조합을 의심한다. XState 의 `getNextTransitions`(가드를 평가하지 않음)와 `snapshot.can`(가드를 평가함)으로 가른다. `machines` 모델에서 **메시지를 기다리는데 전송 중인 것이 없음**(`every way out waits for a message, and none is in flight`)은 잃은 메시지나 보내지 않은 응답을 의심한다.
- 규칙에 전제가 있으면("요청이 오면 응답이 맞다") `premises: { 규칙이름: (s) => 전제 }` 를 적는다. 탐색한 어느 상태에서도 전제가 참이 아니면 그 규칙의 통과는 `holds — vacuously: its premise never held in any state explored` 로 나온다.

## 목표로 갈 길이 남아 있는가 (`alwaysReachable`)

`NoDeadlock` 은 나갈 길이 하나도 없는 상태만 잡는다. 병렬 영역이나 다른 머신이 계속 움직이면, 정작 할 일이 멈춰 버려도 통과한다. 이럴 때 `alwaysReachable: { 규칙이름: (s) => 목표 }` 를 적는다. 닿을 수 있는 모든 상태에서 목표가 참인 상태로 가는 길이 남아 있어야 성립한다. 지금 목표가 참인 상태는 그대로 성립한다.

```js
// job.model.mjs — 재시도를 다 쓴 작업은 멈추지만 옆의 시계는 계속 간다
export default ({ assign }) => ({
  machine: {
    type: 'parallel',
    context: { tries: 0 },
    states: {
      job: {
        initial: 'idle',
        states: {
          idle: { on: { START: 'running' } },
          running: { on: { OK: 'done', FAIL: 'retrying' } },
          retrying: { on: { RETRY: { guard: ({ context }) => context.tries < 2, target: 'running', actions: assign({ tries: ({ context }) => context.tries + 1 }) } } },
          done: {},
        },
      },
      clock: { initial: 'fresh', states: { fresh: { on: { TICK: 'old' } }, old: { on: { TICK: 'fresh' } } } },
    },
  },
  alwaysReachable: { CanFinish: (s) => s.matches({ job: 'done' }) },
});
```

```text
- CanFinish: BREAKS in 6 step(s)
  0. start → job.idle / clock.fresh
  1. START → job.running / clock.fresh
  2. FAIL → job.retrying / clock.fresh
  3. RETRY → job.running / clock.fresh
  4. FAIL → job.retrying / clock.fresh
  5. RETRY → job.running / clock.fresh
  6. FAIL → job.retrying / clock.fresh
  trapped: 2 state(s) can still be reached from here, and none meets the goal
  also: job.retrying / clock.old in 7 step(s)
  2 breaking state(s) in all
```

`retrying` 에 `GIVE_UP: 'idle'` 을 더하면 성립한다.

- 목표도 규칙처럼 독자에게 받는다. 검사기는 기본 목표를 두지 않는다. 이름은 invariants 와 겹치지 않게 짓고 `NoDeadlock` 은 쓰지 않는다.
- `trapped:` 줄의 수는 첫 갇힌 상태에서 더 갈 수 있는 상태의 수다(자기 포함). 그 상태가 교착이면 이 줄 대신 `stuck:` 이유가 나온다.
- `goal: no state explored meets it` 이 나오면 목표 식부터 확인한다. 상태 이름을 잘못 적었을 때 흔히 나온다.
- 상한에서 멈추면 탐색하지 못한 쪽에 길이 있을 수 있는 상태는 판정하지 않는다. 그 뒤를 전부 탐색하고도 목표가 없던 상태만 BREAKS 로 나오고, 그런 상태가 없으면 `not proven` 이다.
- 할 일을 마치고 쉬는 상태까지 교착으로 잡히는 모델이면 `checkDeadlock: false` 로 끄고, 돌아와야 할 상태를 목표로 적는다.
- 재생(`--replay`)에서는 `not judged` 로 나온다. 경로 하나만 보고는 다른 길이 남았는지 알 수 없다.

## 모델이 증거가 되려면

검사기는 모델이 말하는 것만 검사한다. 아래를 어기면 "holds" 도 "BREAKS" 도 코드에 대해 아무것도 말하지 않는다.

- **코드를 그대로 옮긴 모델의 반례는 독립 증거가 아니다.** 코드의 분기를 옮긴 모델에 코드에서 읽은 규칙을 걸면, 반례는 "코드가 이렇게 짜여 있다"를 다시 말할 뿐이다. 규칙은 코드가 아닌 출처(독자가 동의한 문장, 요구서, 티켓의 완료 조건)에서 받는다. 모델은 그 규칙에 필요한 것만 남기고 나머지는 뺀다 — 생략이 기본이다.
- **문장과 식의 범위를 맞춘다.** 규칙을 식으로 옮긴 뒤 문장으로 다시 읽어 독자에게 보인다. "결제는 한 번만"이 `charges <= 1` 이면 "한 주문에서"인지 "한 세션에서"인지, 실패한 시도도 세는지가 식에 드러나야 한다. 식이 문장보다 좁으면 holds 는 문장에 대해 아무것도 말하지 않고, 넓으면 BREAKS 가 독자에게는 버그가 아니다. 어긋남을 찾으면 식을 고치되 규칙이 성립하게 만들려고 약하게 고치지 않는다.
- **holds 는 안전 증명이 아니다.** 탐색한 모델 안에서, 적은 상수(사용자 2명, 재시도 2번) 안에서 깨지는 경로가 없다는 뜻이다. 상한에 닿았으면 그만큼도 아니다. 답에는 "이 모델·이 상수에서 반례 없음"으로 적는다.
- **공허한 통과를 의심한다.** "요청이 오면 응답이 맞다"는 요청이 한 번도 오지 않는 모델에서도 성립한다. 규칙에 전제가 있으면 `premises` 에 적어 그 전제가 참인 상태에 실제로 닿는지 검사기가 보게 한다. `vacuously` 가 나오면 규칙이 아니라 모델이 그 일을 일으키지 못하는 것이다.
- **원자 액션을 쪼갠다.** 코드에서 여러 단계(읽기 → 계산 → 쓰기, 받기 → 적용 → 정리)인 일을 이벤트 하나로 두면 그 사이에 끼어드는 경쟁이 모델에서 사라진다. 다른 쪽이 끼어들 수 있는 지점마다 이벤트를 나눈다.
- **불법적 전역 지식을 쓰지 않는다.** 한 구성요소의 가드·액션이 다른 구성요소의 상태를 직접 읽으면, 실제로는 메시지로만 알 수 있는 것을 원자적으로 아는 모델이 된다. 구성요소마다 "실제로 무엇을 볼 수 있나"를 한 번 훑고, 볼 수 없는 것은 메시지(context 의 전송 중 값)로 옮긴다.
- **진행 성질에는 공정성이 필요하다.** 이 검사기는 불변식과 교착, 목표로 **갈 수 있는지**(`alwaysReachable`)만 본다. 길이 남아 있어도 그 길로 **반드시 간다**는 뜻은 아니다. "결국 응답한다" 같은 성질은 아무것도 안 하는 동작이 반례가 되므로 공정성 가정이 있는 도구(TLA+ 의 WF/SF, FizzBee)로 넘긴다.

## 시간

- 현실의 시간 제약("응답은 30초 안에", "타이머는 요청 뒤에만 시작")은 **가드나 이벤트 순서**로 쓴다. 시계 값은 상태를 무한히 늘린다.
- 지연(`after`)은 아무 때나 끝날 수 있는 이벤트로 탐색된다. 그래서 반례가 말하는 것은 "이 순서로 이벤트가 오면 이 상태에 닿는다"이지 "얼마나 자주·얼마나 오래"가 아니다. BREAKS 를 기간이나 확률로 읽지 않는다. 시간에 상한을 두면 그 상한 안에서 나타나는 오류만 찾는다.
- 반례 경로에 타이머가 끼어 있으면 보고에 `timer: this path needs after 30000ms to fire …` 줄이 붙는다. 실제 시간으로는 그 순서가 일어날 수 없다면("서버는 늘 30초 안에 답한다") 규칙을 약하게 하지 말고 그 시간 가정을 가드나 이벤트 순서로 모델에 쓴다.
- "타임아웃"이라는 말은 세 가지로 갈린다. 모델에 옮길 때 어느 것인지 고른다.

  | 뜻 | 모델에서 |
  |---|---|
  | 기다리던 쪽이 포기한다("30초 기다리다 포기") | 그 머신의 `after` |
  | 네트워크가 메시지를 잃는다("응답이 끝내 안 온다") | `machines` 모델의 `lossy: true` |
  | 배달에 기한이 있다("응답은 30초 안에 반드시 온다") | 시계가 없으므로 가드나 이벤트 순서로 쓴다 |

## 요청·응답·취소 템플릿

요청 발사와 응답 도착은 **서로 다른 이벤트**로 쓰고, 응답은 **보낼 때의 요청 번호를 들고 온다.** 둘을 한 이벤트로 묶으면 "늦은 응답이 새 상태를 덮는다"가 모델에서 사라진다. 요청자와 처리자의 타이머는 각자 따로 끝날 수 있는 이벤트로 두고, 처리 단계마다 오류를 던지는지(오류 응답) 삼키는지(응답 없음)를 상수로 둔다.

```js
// request.model.mjs — 이 모양에서 시작해 단계·플래그·규칙을 대상에 맞게 바꾼다
const SWALLOWS = { save: true };              // 처리자가 save 단계의 오류를 삼키면 true(응답 없음), 던지면 false(오류 응답)
const MAX_REQUESTS = 2;

export default ({ assign }) => ({
  machine: {
    type: 'parallel',
    context: { req: 0, request: null, working: null, reply: null, shown: null, stale: false },
    states: {
      client: {
        initial: 'idle',
        states: {
          idle: { on: { SEND: { guard: ({ context }) => context.req < MAX_REQUESTS, target: 'waiting', actions: assign(({ context }) => ({ req: context.req + 1, request: context.req + 1 })) } } },
          waiting: { on: { CLIENT_TIMEOUT: 'idle' } },  // 요청자 타이머 — 응답을 기다리다 포기
        },
        // 응답 도착은 발사와 다른 이벤트이고, 보낼 때의 번호(reply.id)를 들고 온다
        on: { DELIVER: { guard: ({ context }) => context.reply !== null, target: '.idle', actions: assign(({ context }) => ({ shown: context.reply.id, stale: context.stale || context.reply.id !== context.req, reply: null })) } },
      },
      server: {
        initial: 'free',
        states: {
          free: { on: { RECEIVE: { guard: ({ context }) => context.request !== null, target: 'save', actions: assign(({ context }) => ({ working: context.request, request: null })) } } },
          save: {
            on: {
              SAVE_OK: { target: 'free', actions: assign(({ context }) => ({ reply: { id: context.working, ok: true }, working: null })) },
              SAVE_FAIL: { target: 'free', actions: assign(({ context }) => (SWALLOWS.save ? { working: null } : { reply: { id: context.working, ok: false }, working: null })) },
              SERVER_TIMEOUT: { target: 'free', actions: assign({ working: null }) },  // 처리자 타이머 — 응답 없이 끝
            },
          },
        },
      },
    },
  },
  // 요청 상한에서 모두 쉬는 상태는 탐색의 끝이지 교착이 아니다
  checkDeadlock: false,
  invariants: {
    // 독자의 문장: "화면에 들어오는 결과는 마지막으로 보낸 요청의 것이다" — stale 은 그것을 보려고 둔 관측 변수
    LateReplyDoesNotOverwrite: (s) => !s.context.stale,
  },
  // 결과가 한 번도 화면에 들어오지 않는 모델이면 위 규칙은 공허하게 성립한다
  premises: { LateReplyDoesNotOverwrite: (s) => s.context.shown !== null },
});
```

이 템플릿 그대로는 규칙이 6단계에서 깨진다(보내기 → 요청자 타임아웃 → 처리자가 받기 → 다시 보내기 → 첫 요청 저장 완료 → 도착). `DELIVER` 가드에 `context.reply.id === context.req` 를 더하면 성립한다 — 그다음 일은 실제 코드가 그 비교를 하는지 확인하는 것이다.

규칙을 "보이는 결과의 번호 = 현재 번호"(`shown === req`)로 쓰지 않는다. 새 요청을 보낸 순간 지난 결과가 화면에 남아 있는 정상 상태까지 깨진 것으로 본다 — 문장과 식의 범위가 어긋난 예다.

## 모듈 사이의 메시지 (`machines`)

구성요소가 서로의 상태를 볼 수 없고 메시지로만 아는 흐름(화면 ↔ 서버, 서비스 ↔ 서비스)은 머신을 따로 쓰고 `sendTo('<상대 이름>', 이벤트)` 로 주고받는다. 보내기는 메시지를 네트워크에 올려 둘 뿐이고, **도착과 유실은 각각 따로 일어나는 단계**로 탐색된다. 그래서 위 템플릿처럼 발사와 도착을 손으로 나누지 않아도 그 사이에 끼어드는 일이 모두 탐색되고, "불법적 전역 지식"도 생기지 않는다.

```js
// search.model.mjs — 화면(client)과 서버(server)가 메시지로만 주고받는다
export default ({ assign, sendTo }) => ({
  machines: {
    client: {
      outside: ['SEARCH'],                                   // 바깥(사용자)에서 오는 이벤트. 나머지는 메시지로만 도착한다
      machine: {
        initial: 'idle',
        context: { req: 0, shown: null, stale: false },
        states: { idle: {}, waiting: {} },
        on: {
          SEARCH: {
            guard: ({ context }) => context.req < 2,
            target: '.waiting',
            actions: [assign({ req: ({ context }) => context.req + 1 }), sendTo('server', ({ context }) => ({ type: 'QUERY', id: context.req }))],
          },
          // 응답은 보낼 때의 요청 번호를 들고 온다
          RESULT: { target: '.idle', actions: assign(({ context, event }) => ({ shown: event.id, stale: context.stale || event.id !== context.req })) },
        },
      },
    },
    server: {
      machine: { initial: 'up', states: { up: { on: { QUERY: { actions: sendTo('client', ({ event }) => ({ type: 'RESULT', id: event.id })) } } } } },
    },
  },
  ordering: 'unordered',                                     // 선택 — 'ordered' 는 보내는 쪽·받는 쪽 쌍마다 보낸 순서대로 도착
  lossy: false,                                              // 선택 — true 면 전송 중인 메시지를 아무거나 잃을 수 있다
  checkDeadlock: false,
  invariants: { ShowsLatest: (s) => !s.client.context.stale },  // 규칙은 머신 이름으로 각 스냅샷을, net 으로 전송 중인 메시지를 읽는다
  premises: { ShowsLatest: (s) => s.client.context.shown !== null },
});
```

```text
- ShowsLatest: BREAKS in 4 step(s)
  0. start → client.idle / server.up {client.stale: false}
  1. client: SEARCH → client.waiting / server.up | in flight: client→server QUERY {"id":1} {client.stale: false}
  2. client: SEARCH → client.waiting / server.up | in flight: client→server QUERY {"id":1}, client→server QUERY {"id":2} {client.stale: false}
  3. client→server QUERY {"id":1} → client.waiting / server.up | in flight: server→client RESULT {"id":1}, client→server QUERY {"id":2} {client.stale: false}
  4. server→client RESULT {"id":1} → client.idle / server.up | in flight: client→server QUERY {"id":2} {client.stale: true}
```

깨진 규칙마다 같은 경로가 `sequence-<규칙>.mmd` 에 머신별 레인으로도 나온다. 보낸 곳에는 메모, 도착한 곳에는 화살표, 잃은 곳에는 `-x` 화살표가 그려진다.

```mermaid
sequenceDiagram
  participant L0 as client
  participant L1 as server
  Note over L0: 1. SEARCH — sends QUERY {#quot;id#quot;:1} to server
  Note over L0: 2. SEARCH — sends QUERY {#quot;id#quot;:2} to server
  L0->>L1: 3. QUERY {#quot;id#quot;:1}
  Note over L1: 3. sends RESULT {#quot;id#quot;:1} to client
  L1->>L0: 4. RESULT {#quot;id#quot;:1}
```

`RESULT` 에 `guard: ({ context, event }) => event.id === context.req` 를 더하면 성립한다.

- **바깥 이벤트는 `outside` 에 적은 것뿐이다.** 적지 않은 이벤트는 다른 머신이 보낸 메시지로만 도착한다. `after` 타이머는 적지 않아도 늘 아무 때나 끝날 수 있다.
- **도착 순서**: `ordering: 'unordered'`(기본)는 전송 중인 메시지가 아무 순서로나 도착한다. `'ordered'` 는 같은 보내는 쪽 → 받는 쪽 쌍 안에서 보낸 순서를 지킨다(TCP 연결 하나, 순서 보장 큐). 다른 쌍끼리는 순서가 없다.
- **늦게 보내기**(`sendTo(…, { delay, id })`)는 `ordered` 에서도 뒤에 보낸 메시지에 추월당할 수 있다. 도착하기 전에 `cancel(id)` 가 실행되면 네트워크에서 빠진다.
- 받는 쪽이 지금 상태에서 처리하지 않는 메시지도 도착하면 네트워크에서 빠진다(XState 처럼 무시된다).
- 규칙·전제·`view` 함수는 `{ client: 스냅샷, server: 스냅샷, net: [{ from, to, event }] }` 를 받는다. 그래서 "서버가 저장했으면 화면도 저장됨을 보인다"처럼 **머신을 건너는 규칙**을 바로 쓸 수 있다. 머신 이름으로 `net` 은 쓰지 못한다.
- 상대는 `machines` 의 이름으로 가리킨다. 없는 이름으로 보내면 탐색이 오류로 멈춘다. `sendParent` 는 쓰지 않는다.
- `--replay` 의 단계는 보고에 나온 단계 이름(`{ "action": "client: SEARCH" }`, `{ "action": "client→server QUERY {\"id\":1}" }`)으로 적는다.

## 그림(view)

- `state(s)` 는 문자열을 돌려준다. 생략하면 들어가 있는 말단 상태(`paying`, 병렬이면 `A.a2 / B.b4`)가 라벨이다. 라벨은 독자가 보거나 신경 쓰는 것으로 짓는다("Paying", "Lease held, write pending"). 변수 이름은 넣지 않는다.
- 라벨이 같은 모델 상태는 상자 하나로 합쳐진다. 그 상자 뒤의 모델 상태가 **전부** 규칙을 깨면 `breaks`(빨강), **일부만** 깨면 `mayBreak`(주황)다. 서로 다른 규칙을 깨는 상태는 합치지 않는다. 합치면 독자가 어디서 무엇이 깨지는지 볼 수 없다.
- `step(event, from, to)` 은 사용자가 보는 일로 적는다("you press play"). 이벤트 이름을 그대로 쓰지 않는다. 일부 조건에서만 일어나는 일이면 끝에 `[파일을 읽는 동안]` 처럼 조건을 붙인다. `null` 을 돌려주면 그 화살표를 숨기고, `undefined` 면 이벤트 이름(지연은 `after 30000ms`)이 라벨이 된다.
- **화살표는 20개 이하**로 둔다. 넘으면 먼저 `state()` 를 거칠게 만들고, 그래도 많으면 독자에게 필요 없는 단계를 `step()` 에서 null 로 숨긴다. 숨길 때 지킬 것:
  - 모든 상자가 시작 상태에서 화살표로 닿아야 한다.
  - 모델에서 나갈 길이 있는 상자는 화살표가 하나 이상 남아 있어야 한다.
  - 한 화살표의 단계를 일부만 숨기지 않는다.
  - 무엇을 숨겼는지 답에 적는다.
- 모델 상태가 너무 많으면 그림에는 깨진 규칙까지의 경로만 그린다(`bugPath` 파랑 테두리). 그렇게 했으면 보고가 알린다.
- 병렬 영역이 여럿이면 영역 조합마다 상자가 생겨 그림이 커진다. `--region` 은 탐색은 그대로 두고 **그 영역의 상태만** 상자로, 그 영역을 움직이는 단계만 화살표로 그린다. 화살표가 많으면 보고 끝에 영역마다 `--region` 명령을 제안한다 — 그림은 한 번에 한 장이다.
- 깨진 규칙의 경로는 영역(또는 머신)별 레인의 `sequenceDiagram` 으로도 나온다(`sequence-<규칙>.mmd`). `skeleton` 뼈대처럼 `SEND_<키>`·`RECEIVE_<키>` 이벤트를 쓰면 `RECEIVE_` 가 그 앞의 같은 키 `SEND_` 영역에서 오는 화살표로 그려진다. 앞에 짝이 없으면 `(no send on this path)` 메모다.

## 출력

stdout 은 `stateDiagram-v2` Mermaid 이고, stderr 는 보고다. 보고는 규칙마다 판정 한 줄로 시작한다. 깨진 규칙에는 가장 짧은 반례의 번호 붙은 경로가 붙고, 각 줄은 `2. the request retries → Paying {charges: 2}` 처럼 상태 라벨(`view.state`, 없으면 말단 상태)과 **그 규칙이 읽은 context 키의 값만** 보인다. 같은 규칙을 다른 라벨의 상태에서도 깨면 라벨마다 가장 짧은 것을 `also: <라벨> in N step(s)` 한 줄로 더하고, 위반 상태가 여럿이면 총수(`N breaking state(s) in all`)를 적는다. 규칙당 반례 수는 `--per-rule` 로 정한다.

맨 위 checkout 모델의 보고:

```text
Explored 7 state(s).
- ChargedOnce: BREAKS in 2 step(s)
  0. start → Cart {charges: 0}
  1. you press pay → Paying {charges: 1}
  2. the request retries → Paying {charges: 2}
  also: Paid in 3 step(s)
  also: Gave up in 3 step(s)
  3 breaking state(s) in all
- CanStop: holds
```

결과 파일이 어디에 무엇으로 남는지와 종료코드는 `check --help` 가 정한다. 다음 작업이 다시 돌려 볼 근거로 남길 때는 `--out DIR` 로 폴더를 정한다. `report.txt` 첫 줄과 그림의 선언 다음 줄에는 출처 머리줄(`code-map@<판> check <인자> | HEAD <커밋>(dirty) | graph none | at <시각>`)이 붙는다. xstate 가 없다며 멈추면 플러그인을 다시 설치하거나 업데이트한다.

## 모델을 회귀 테스트로 (`--expect`)

규칙별 판정을 파일에 적어 두면 모델이 회귀 테스트가 된다. 알려진 버그를 담은 모델도 "이 규칙은 깨진다"로 적어 둘 수 있다.

```json
{ "ChargedOnce": "breaks", "NoDeadlock": "holds" }
```

`check flow.model.mjs --expect flow.expect.json` 은 판정이 다른 규칙을 `expect: ChargedOnce should hold but breaks` 처럼 적는다. 적어 둔 대로 깨지는 규칙은 실패가 아니다. 모델에 없는 규칙 이름은 어긋남이다. 상한에서 멈춰 판정하지 못한 규칙은 `holds` 와도 `breaks` 와도 맞지 않는다. 버그를 고친 뒤에는 파일의 `breaks` 를 `holds` 로 바꾼다.

## 버그 경로 확인 (`--replay`)

모델이 코드를 설명한다면, 보고의 경로를 실제 코드에서 한 이벤트에 한 단계씩 재생한다(테스트나 재현). 재현되지 않으면 코드가 아니라 모델을 의심한다. 반대로 증명할 수 있을 때까지 그렇게 본다. 코드가 이미 XState 머신이면 그 설정을 그대로 `machine` 에 옮긴다.

반대 방향도 있다. 실제 시스템에서 본 이벤트 순서(로그·재현 기록)를 JSON 배열로 적어 `check flow.model.mjs --replay trace.json` 으로 모델에 재생한다. 이벤트는 `{ "type": "PAY", "amount": 4 }` 처럼 페이로드를 그대로 싣는다 — `events` 에 적은 후보 값과 상관없다. 탐색 대신 그 순서만 밟고, 단계마다 상태 라벨과 규칙이 읽은 값, 규칙별 `BREAKS at step N` 또는 `holds along the trace` 를 적는다. 모델이 밟을 수 없는 단계에서는 `step N left the model: …` 로 멈춘다 — 실제로 일어난 순서를 모델이 허락하지 않는다는 뜻이므로 모델을 고칠 근거다.

## 통합 지점에서 시작하기 (`skeleton`)

여러 모듈을 건너는 흐름(화면의 호출 → 서버 라우트 → 테이블, 응답 → 화면 상태)은 `skeleton --from <파일> --out flow.model.mjs` 로 뼈대부터 만든다. 그 파일에서 import 와 통합 링크를 따라 `--depth` 홉 앞으로 걸으며 건넌 키마다 보내는 쪽 `SEND_<종류>_<키>`, 받는 쪽 `RECEIVE_<종류>_<키>` 이벤트를 만들고, model.json 그룹(없으면 맨 위 폴더)마다 병렬 영역 하나에 넣는다. 다시 내보내기만 하는 파일(barrel)은 건너뛰어, 실제로 가져온 이름의 파일로만 걷는다(`--keep-barrels` 로 끈다. 시작 파일이 barrel 이면 스스로 꺼진다). 발사와 도착이 처음부터 다른 이벤트라 위 요청·응답 템플릿의 원칙을 그대로 따른다.

- 뼈대에는 영역마다 `idle` 상태 하나와 이벤트만 있다. 규칙은 비어 있다 — **코드가 아닌 출처에서 받아 채운다**("모델이 증거가 되려면"). 상태·가드·context 는 그 규칙에 필요한 것만 더한다. 쓰지 않는 이벤트는 지운다.
- 한 영역에서 같은 키를 보내는(받는) 곳이 여럿이어도 이벤트는 하나다. 나머지 위치는 바로 아래 `// also` 줄에 있다. 규칙에 걸린 곳이 그 가운데 일부면 이벤트를 손으로 나눈다.
- 여러 영역이 같은 키를 보내거나 받으면 이름 끝에 `__<영역>` 이 붙는다. 이 꼬리를 지워 이름을 같게 만들지 않는다. 병렬 영역에서 이름이 같은 이벤트는 한꺼번에 처리되어, 한쪽에 먼저 도착하는 순서가 탐색에서 사라진다.
- 상태를 채우면 뼈대의 `checkDeadlock: false` 를 지운다.
- 머리 주석의 "Points no link joined" 는 흐름이 지나는 파일에서 짝을 찾지 못한 지점(환경 변수 값 없음, 동적 키 등)이다. 그 지점이 규칙에 걸리면 손으로 이벤트를 더하고, 환경 변수 때문이면 `extract --env NAME=value` 로 다시 뽑는다.
- 어느 링크를 건너는지 먼저 보려면 `path --from <화면> --to <테이블 파일>` 이나 `focus --file <서버 파일>` 을 본다. 둘 다 통합 링크를 건너가며 확인된 링크는 굵은 선, 추정 링크는 점선으로 그린다. `--kinds http,state` 로 좁힌다.

### 반례를 코드에서 재생하기

보고의 반례는 이벤트 순서다. 뼈대에서 나온 이벤트는 옆 주석에 코드 위치(`web/api.ts:1 http GET /api/users`)를 달고 있으므로, 반례를 위에서부터 한 줄씩 다음처럼 옮긴다.

1. `SEND_…` 줄은 그 위치의 호출을 일으키는 동작이다 — 화면 조작, 테스트에서 그 함수 호출, 상태 키라면 그 액션 발행.
2. `RECEIVE_…` 줄은 받는 쪽이 그 요청을 처리하기 시작하는 시점이다. 처리 완료·실패·타임아웃처럼 모델에서 나눈 단계는 각각 받는 쪽에서 일어나게 할 방법(지연·오류 주입)을 정한다.
3. 응답 도착 순서가 반례의 핵심이면(늦은 응답이 새 결과를 덮는 경우) 요청 순서만으로는 재현되지 않는다. 테스트의 네트워크 가로채기나 서버 쪽 지연으로 **응답을 붙잡아 두었다가 반례의 순서대로 풀어 준다.**
4. 끝 상태에서 규칙이 말하는 값을 실제 화면·저장소에서 읽어 비교한다.

재현되면 그 순서를 테스트로 남긴다. 재현되지 않으면 모델을 의심한다 — 모델이 허락한 순서를 실제 시스템이 막는다면 막는 장치를 모델에 더한다. 거꾸로 실제로 본 순서를 모델에 넣어 보려면 `--replay` 를 쓴다.

### 응답이 화면 상태가 되는 곳

- **문자열 키로 쓰고 읽는 상태**(Redux·NgRx 액션 type, RTK Query 태그, TanStack Query 키, GraphQL 캐시)는 `state` 링크로 이어진다. `path`·`focus --kinds state` 와 뼈대의 `SEND_STATE_…`/`RECEIVE_STATE_…` 가 그것이다.
- **참조로 잇는 상태**(Pinia·Zustand 스토어 훅, Jotai atom, Angular 서비스 주입)는 키 문자열이 없어 링크가 되지 않는다. 대신 스토어를 import 하는 간선이 있으므로 `focus --file <스토어 파일>` 이 "이 컴포넌트가 이 스토어를 쓴다"까지 보여 준다. 그 안에서 어느 필드를 읽고 쓰는지는 코드를 읽어 모델에 옮긴다.
- **지역 대입**(`this.items = res`, 컴포넌트 지역 상태)은 추적하지 않는다. 모델에서는 화면 영역의 context 값으로 직접 쓴다.

## 더 큰 모델

- **FizzBee** (`fizz`, Go 바이너리, Java 불필요): BFS 로 최단 반례를 찾고 `error-graph.json`·`graph.dot` 을 낸다. 자체 Claude 스킬은 `fizz install-skills` 로 설치한다.
- **`/pstack:statechart`** (TLA+/TLC, Java): 정식 TLA+ 가 필요할 때 쓴다. 위임 호출이 막혀 있어서 사용자에게 실행을 안내한다.
