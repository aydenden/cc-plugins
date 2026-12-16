# states 렌즈 — 모델 작성 규칙

`code-map.mjs check <이름>.model.mjs` 는 XState v5 statechart 하나를 너비 우선(BFS)으로 끝까지 탐색한다. 이벤트 하나가 무엇을 하는지(중첩·병렬 상태, `always`, `raise`, 가드, context)는 XState 가 정하고, 어떤 상태가 있는지·어느 규칙이 깨지는지·가장 짧은 경로가 무엇인지는 검사기가 정한다. 규칙을 깨는 상태를 처음 만났을 때 그 경로가 **가장 짧은 반례**다. 탐색은 깨진 상태 뒤로도 계속되므로, 한 번 실행으로 모든 규칙을 본다. Java·TLA+ 없이 node 만 쓴다.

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
  maxStates: 50000,                                // 선택, 기본 50,000
  view: {                                          // 선택 — 그림을 독자의 말로
    title: 'Checkout',
    state: (s) => ({ cart: 'Cart', paying: 'Paying', paid: 'Paid', timedOut: 'Gave up' })[s.value],
    step: (event, from, to) => ({ PAY: 'you press pay', OK: 'the bank confirms', RETRY: 'the request retries' })[event],
  },
});
```

규칙·`view` 함수가 받는 `s` 는 XState snapshot 이다. `s.value`, `s.context`, `s.matches('paying')` 를 쓴다.

## 상태와 이벤트

- 상태는 `{value, context}` 다. context 는 **JSON 으로 표현되는 값**(객체·배열·문자열·숫자·불리언·null)만 쓴다. 키 순서가 달라도 같은 상태로 친다(canonical JSON).
- 탐색하는 이벤트는 머신이 받는 이벤트 전부(`machine.root.events`)다. `after` 지연도 여기 들어가며, 보고에는 `after 30000ms` 로 나온다. 처리되지 않는 상태에서 보낸 이벤트는 무시된다.
- 가드가 이벤트의 값을 읽으면(`event.amount`) `events: { PAY: [{ amount: 2 }, { amount: 3 }] }` 처럼 후보 값을 적는다. 적힌 값마다 한 번씩 보낸다. 적지 않은 이벤트는 `{ type }` 만 보낸다.
- `raise` 로만 쓰는 내부 이벤트도 바깥에서 올 수 있는 것으로 탐색된다. 바깥에서 오면 안 되는 이벤트라면 이름을 따로 두거나 가드로 막는다.
- 지원하지 않는 것: history 상태(상태를 JSON 으로 되돌릴 때 기록이 남지 않는다), invoke·spawn 한 자식 액터와 `sendTo`(자식은 움직이지 않는다). 여러 컴포넌트가 주고받는 흐름은 병렬 영역과 `raise` 로 한 머신 안에 쓴다.
- 상태 수가 폭발하지 않게 상수를 작게 둔다(사용자 2명, 재시도 2번). 카운터처럼 끝없이 커지는 값에는 상한 가드를 단다. 상한에 닿으면 보고에 "stopped at the limit"이 나온다. 그때는 탐색한 상태 안에서만 규칙이 성립한다는 뜻이다.

## 규칙

- 독자가 동의한 문장 하나를 invariant 하나로 쓴다. 모델에 그 규칙을 표현할 변수가 없으면 context 에 추가한다. **규칙이 성립하게 만들려고 규칙을 약하게 고치지 않는다.**
- 나갈 길이 없는 상태는 `NoDeadlock` 위반이다. 정상적인 끝은 `type: 'final'` 로 표시한다. 교착을 아예 검사하지 않으려면 `checkDeadlock: false` 를 쓴다.

## 그림(view)

- `state(s)` 는 문자열을 돌려준다. 생략하면 들어가 있는 말단 상태(`paying`, 병렬이면 `A.a2 / B.b4`)가 라벨이다. 라벨은 독자가 보거나 신경 쓰는 것으로 짓는다("Paying", "Lease held, write pending"). 변수 이름은 넣지 않는다.
- 라벨이 같은 모델 상태는 상자 하나로 합쳐진다. 그 상자 뒤의 모델 상태가 **전부** 규칙을 깨면 `breaks`(빨강), **일부만** 깨면 `mayBreak`(주황)다. 서로 다른 규칙을 깨는 상태는 합치지 않는다. 합치면 독자가 어디서 무엇이 깨지는지 볼 수 없다.
- `step(event, from, to)` 은 사용자가 보는 일로 적는다("you press play"). 이벤트 이름을 그대로 쓰지 않는다. 일부 조건에서만 일어나는 일이면 끝에 `[파일을 읽는 동안]` 처럼 조건을 붙인다. `null` 을 돌려주면 그 화살표를 숨기고, `undefined` 면 이벤트 이름(지연은 `after 30000ms`)이 라벨이 된다.
- **화살표는 20개 이하**로 둔다. 넘으면 먼저 `state()` 를 거칠게 만들고, 그래도 많으면 독자에게 필요 없는 단계를 `step()` 에서 null 로 숨긴다. 숨길 때 지킬 것:
  - 모든 상자가 시작 상태에서 화살표로 닿아야 한다.
  - 모델에서 나갈 길이 있는 상자는 화살표가 하나 이상 남아 있어야 한다.
  - 한 화살표의 단계를 일부만 숨기지 않는다.
  - 무엇을 숨겼는지 답에 적는다.
- 모델 상태가 500개를 넘으면 그림에는 깨진 규칙까지의 경로만 그린다(`bugPath` 파랑 테두리).

## 출력

stdout 은 `stateDiagram-v2` Mermaid 이고, stderr 는 보고다(규칙별 holds/BREAKS, 번호 붙은 경로, 저장 위치). 결과는 `<cache>/<repo-key>/states/<이름>/chart.mmd`·`report.txt` 에도 남는다. 종료코드는 깨진 규칙이 있으면 1, 없으면 0 이다. `machine` 이 없는 모델은 종료코드 2, 플러그인 설치에 xstate 가 없으면 종료코드 3 으로 멈춘다(플러그인을 다시 설치하거나 업데이트한다).

## 버그 경로 확인

모델이 코드를 설명한다면, 보고의 경로를 실제 코드에서 한 이벤트에 한 단계씩 재생한다(테스트나 재현). 재현되지 않으면 코드가 아니라 모델을 의심한다. 반대로 증명할 수 있을 때까지 그렇게 본다. 코드가 이미 XState 머신이면 그 설정을 그대로 `machine` 에 옮긴다.

## 더 큰 모델

- **FizzBee** (`fizz`, Go 바이너리, Java 불필요): BFS 로 최단 반례를 찾고 `error-graph.json`·`graph.dot` 을 낸다. 자체 Claude 스킬은 `fizz install-skills` 로 설치한다.
- **`/pstack:statechart`** (TLA+/TLC, Java): 정식 TLA+ 가 필요할 때 쓴다. 위임 호출이 막혀 있어서 사용자에게 실행을 안내한다.
