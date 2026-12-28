/**
 * Where the extractor knowingly differs from link-forms.mjs, each difference with its reason and the
 * planned work that removes it.
 *
 * The test asserts the difference is exactly the one listed, so a fixed form fails until its entry is
 * shortened or removed, and a new miss fails until it is fixed.
 * - `missing`, `extra` links and unresolved points expected and not made, made and not expected
 * - `vanished` sites that ended in neither, with no reason given
 * - `ticket` one of TICKETS, or null where no planned work covers the form
 */

export const TICKETS = {
  K2: 'K2 `* as`, 이름을 바꾼 import, on(a, b) 의 모든 액션',
  K4: 'K4 values.mjs, 키 상수·키 함수·팩토리 객체',
  K5: 'K5 URL 상수와 클래스 필드의 base',
  K6: 'K6 value-packs.mjs, 액션·thunk·slice·그룹',
  K7: 'K7 NgRx 클래스 액션, isAnyOf, 액션이 아닌 dispatch 빼기',
  K8: 'K8 queryOptions 와 createQueryKeys',
  K9: 'K9 SWR mutate 와 NgRx Signals 이벤트',
  K10: 'K10 감싼 HTTP 호출',
  F1: 'F1 HTTP 오탐, cy.get 과 params.get',
  N1: 'N1 섞인 경로 칸, 순서가 바뀐 MapPost, EF 스냅샷',
  N2: 'N2 메서드의 [Route] 를 [Http…] 와 합친다',
  N3: 'N3 물려받은 [Route] 와 [controller]',
  N4: 'N4 다른 파일의 접두사 상수',
  N5: 'N5 라우트 그룹을 받는 확장 메서드',
};

const IMPORTED = 'a name standing for a key is not followed to the file declaring it';

/** @type {Record<string, {missing?: string[], extra?: string[], vanished?: string[], why: string, ticket: string|null}>} */
export const FORM_GAPS = {
  'tanstack-constant': {
    missing: ['write.ts:3 -> read.tsx:3 state query/todo/list fact'],
    extra: ['read.tsx:3 state dynamic-key', 'write.ts:3 state dynamic-key'],
    why: IMPORTED,
    ticket: TICKETS.K4,
  },
  'tanstack-first-element': {
    missing: ['write.ts:3 -> read.tsx:3 state query/todo/:param fact'],
    extra: ['read.tsx:3 state dynamic-key', 'write.ts:3 state dynamic-key'],
    why: IMPORTED,
    ticket: TICKETS.K4,
  },
  'tanstack-function': {
    missing: ['write.ts:3 -> read.tsx:3 state query/todo/detail/:param fact'],
    extra: ['read.tsx:3 state dynamic-key', 'write.ts:3 state dynamic-key'],
    why: IMPORTED,
    ticket: TICKETS.K4,
  },
  'tanstack-conditional': {
    missing: ['write.ts:3 -> read.tsx:3 state query/todo/done inferred', 'write.ts:3 -> read.tsx:3 state query/todo/open inferred'],
    extra: ['read.tsx:3 state dynamic-key'],
    vanished: ['write.ts:3 state'],
    why: 'a key function is not followed into what it returns, so neither of its keys is known',
    ticket: TICKETS.K4,
  },
  'tanstack-factory': {
    missing: ['write.ts:3 -> read.tsx:3 state query/todos/list/:param fact'],
    extra: ['read.tsx:3 state dynamic-key', 'write.ts:3 state dynamic-key'],
    why: IMPORTED,
    ticket: TICKETS.K4,
  },
  'tanstack-options': {
    missing: ['write.ts:3 -> def.ts:2 state query/todo/:param fact', 'write.ts:3 -> read.tsx:3 state query/todo/:param fact'],
    extra: ['write.ts:3 state dynamic-key'],
    vanished: ['def.ts:2 state', 'read.tsx:3 state'],
    why: 'the value queryOptions returns is unknown: a hook given it whole has no key and is dropped, and its queryKey is a name',
    ticket: TICKETS.K8,
  },
  'query-key-factory': {
    missing: ['write.ts:3 -> read.tsx:3 state query/todos/detail/:param fact'],
    extra: ['read.tsx:3 state dynamic-key', 'write.ts:3 state dynamic-key'],
    why: 'the keys createQueryKeys makes are unknown',
    ticket: TICKETS.K8,
  },
  'rtk-slice-actions': {
    missing: ['write.ts:2 -> read.ts:4 state action/todos/added fact'],
    extra: ['read.ts:4 state base-unknown', 'write.ts:2 state base-unknown'],
    why: 'the actions createSlice makes are unknown',
    ticket: TICKETS.K6,
  },
  'rtk-thunk-namespace': {
    missing: ['def.ts:2 -> read.ts:2 state action/todos/fetch/fulfilled fact', 'write.ts:2 -> read.ts:2 state action/todos/fetch/fulfilled fact'],
    extra: ['read.ts:2 state base-unknown', 'write.ts:2 state base-unknown'],
    vanished: ['def.ts:2 state'],
    why: 'the first name of `A.fetchTodos` is taken for the action, and it is the module',
    ticket: TICKETS.K2,
  },
  'rtk-any-of': {
    missing: ['write.ts:2 -> read.ts:3 state action/todos/loaded fact', 'write.ts:3 -> read.ts:3 state action/todos/failed fact'],
    vanished: ['read.ts:3 state', 'write.ts:2 state', 'write.ts:3 state'],
    why: 'addMatcher is no action case, so the actions isAnyOf names are not read',
    ticket: TICKETS.K7,
  },
  'redux-function-thunk': {
    extra: ['write.ts:2 state base-unknown'],
    why: 'every dispatch is taken for an action, a function thunk included',
    ticket: TICKETS.K7,
  },
  'swr-mutate': {
    missing: ['write.ts:2 -> read.tsx:2 state swr/api/todos fact'],
    vanished: ['read.tsx:2 state', 'write.ts:2 state'],
    why: 'SWR keys are read as URLs only, and mutate not at all',
    ticket: TICKETS.K9,
  },
  'fetch-constant': {
    missing: ['call.ts:2 -> server.js:3 http GET /api/todos fact'],
    extra: ['call.ts:2 http dynamic-key'],
    vanished: ['server.js:3 http'],
    why: IMPORTED,
    ticket: TICKETS.K5,
  },
  'fetch-wrapped': {
    missing: ['call.ts:2 -> server.js:3 http GET /api/todos inferred'],
    vanished: ['call.ts:2 http', 'server.js:3 http'],
    why: 'a function of the repository is not known to reach fetch, so calling it is no HTTP call',
    ticket: TICKETS.K10,
  },
  'map-get': {
    extra: ['read.ts:2 http base-unknown', 'read.ts:4 -> server.js:3 http GET /users/:param inferred'],
    why: 'any `x.get(key)` whose key has a slash or whose receiver is imported passes for an HTTP call',
    ticket: TICKETS.F1,
  },
  'ngrx-namespace': {
    missing: ['write.ts:3 -> read.ts:3 state action/[Todo] Load fact'],
    extra: ['read.ts:3 state base-unknown', 'write.ts:3 state base-unknown'],
    why: 'the first name of `A.load` is taken for the action, and it is the module',
    ticket: TICKETS.K2,
  },
  'ngrx-renamed': {
    missing: ['write.ts:3 -> read.ts:3 state action/[Todo] Load fact'],
    extra: ['read.ts:3 state base-unknown', 'write.ts:3 state base-unknown'],
    why: 'a renamed import is looked up by its local name',
    ticket: TICKETS.K2,
  },
  'ngrx-on-several': {
    missing: ['write.ts:3 -> read.ts:3 state action/[Todo] Reload fact'],
    vanished: ['read.ts:3 state', 'write.ts:3 state'],
    why: 'only the first action passed to `on` is read',
    ticket: TICKETS.K2,
  },
  'ngrx-group': {
    missing: ['write.ts:3 -> read.ts:3 state action/[Todo] Load Todos fact'],
    extra: ['read.ts:3 state base-unknown', 'write.ts:3 state base-unknown'],
    why: 'the actions createActionGroup makes are unknown',
    ticket: TICKETS.K6,
  },
  'ngrx-destructured': {
    missing: ['write.ts:3 -> read.ts:3 state action/[Todo] Load Done fact'],
    extra: ['read.ts:3 state base-unknown', 'write.ts:3 state base-unknown'],
    why: "a call of the repository's own factory, and names destructured from it, are not followed",
    ticket: TICKETS.K6,
  },
  'ngrx-wrapped': {
    missing: ['write.ts:3 -> read.ts:3 state action/[Todo] Load inferred'],
    extra: ['write.ts:3 state base-unknown'],
    vanished: ['read.ts:3 state'],
    why: 'a function returning an action is not followed to the creator it calls',
    ticket: TICKETS.K6,
  },
  'ngrx-class': {
    missing: ['write.ts:3 -> read.ts:3 state action/[Todo] Load fact'],
    extra: ['read.ts:3 state base-unknown'],
    vanished: ['write.ts:3 state'],
    why: 'a class action has no creator call: its type constant is not followed, and `new` in a dispatch is not read',
    ticket: TICKETS.K7,
  },
  'ngrx-signals-events': {
    missing: ['write.ts:3 -> read.ts:3 state action/[Todo Page] opened fact'],
    extra: ['read.ts:3 state base-unknown', 'write.ts:3 state base-unknown'],
    why: 'the events eventGroup makes are unknown',
    ticket: TICKETS.K9,
  },
  'dispatch-not-action': {
    extra: ['write.ts:3 state base-unknown'],
    why: 'every dispatch is taken for an action, whatever the receiver',
    ticket: TICKETS.K7,
  },
  'angular-field-url': {
    missing: ['call.ts:4 -> server.js:3 http GET /api/todos inferred'],
    vanished: ['call.ts:4 http', 'server.js:3 http'],
    why: 'a URL that is only a name is taken for no HTTP call, and the class field is not read',
    ticket: TICKETS.K5,
  },
  'angular-environment-base': {
    missing: ['call.ts:5 -> server.js:3 http GET /api/todos inferred'],
    extra: ['call.ts:5 http dynamic-key'],
    vanished: ['server.js:3 http'],
    why: 'a class field and the environment object it is set from are not followed',
    ticket: TICKETS.K5,
  },
  'angular-http-resource': {
    missing: ['call.ts:2 -> server.js:3 http GET /api/todos fact', 'call.ts:3 -> server.js:3 http GET /api/todos fact'],
    vanished: ['call.ts:2 http', 'call.ts:3 http', 'server.js:3 http'],
    why: 'httpResource is no row of point-packs.mjs, and no design step names it',
    ticket: null,
  },
  'get-not-http': {
    extra: ['call.ts:2 http no-literal', 'call.ts:5 http no-literal', 'call.ts:7 http no-literal'],
    why: 'any `x.get(key)` with a substituted key passes for an HTTP call',
    ticket: TICKETS.F1,
  },
  'aspnet-inherited-route': {
    missing: ['call.ts:1 -> UsersController.cs:3 http GET /api/Users/list fact', 'call.ts:2 -> UsersController.cs:4 http GET /api/Users fact'],
    vanished: ['UsersController.cs:3 http', 'UsersController.cs:4 http', 'call.ts:1 http', 'call.ts:2 http'],
    why: 'the prefix is looked for on the class itself only',
    ticket: TICKETS.N3,
  },
  'aspnet-outside-base': {
    missing: ['UsersController.cs:3 http base-unknown'],
    vanished: ['UsersController.cs:3 http'],
    why: 'a missing prefix is dropped instead of reported when the base class is not in the repository',
    ticket: TICKETS.N3,
  },
  'aspnet-split-attributes': {
    missing: ['call.ts:1 -> OrdersController.cs:3 http GET /api/orders/recent fact'],
    extra: ['call.ts:2 -> OrdersController.cs:3 http GET /api/orders fact'],
    vanished: ['call.ts:1 http'],
    why: "an action's own [Route] is not read, so the action seems to serve the bare prefix",
    ticket: TICKETS.N2,
  },
  'aspnet-constant-prefix': {
    missing: ['call.ts:1 -> UsersController.cs:4 http GET /api/users fact'],
    extra: ['UsersController.cs:4 http dynamic-key'],
    vanished: ['call.ts:1 http'],
    why: 'a constant of another file is not followed',
    ticket: TICKETS.N4,
  },
  'minimal-group-passed': {
    missing: ['call.ts:1 -> GetAudits.cs:4 http GET /api/audits/recent fact'],
    vanished: ['GetAudits.cs:4 http', 'call.ts:1 http'],
    why: 'an extension method is not joined to the group it is called on',
    ticket: TICKETS.N5,
  },
  'minimal-same-name': {
    missing: ['Orders.cs:4 http base-unknown', 'call.ts:1 -> Users.cs:4 http GET /api/users/list fact'],
    vanished: ['Orders.cs:4 http', 'Users.cs:4 http', 'call.ts:1 http'],
    why: 'an extension method is not joined to the group it is called on, and one nobody calls is dropped',
    ticket: TICKETS.N5,
  },
  'minimal-mixed-segment': {
    missing: ['call.ts:1 -> Program.cs:2 http GET /api/:param/users/list fact'],
    vanished: ['Program.cs:2 http', 'call.ts:1 http'],
    why: 'a segment mixing text and a variable is compared as written',
    ticket: TICKETS.N1,
  },
  'minimal-handler-first': {
    missing: ['call.ts:1 -> Items.cs:4 http PUT /api/items/:param/name fact', 'call.ts:2 -> Items.cs:5 http POST /api/items fact'],
    extra: ['Items.cs:4 http dynamic-key', 'Items.cs:5 http dynamic-key'],
    vanished: ['call.ts:1 http', 'call.ts:2 http'],
    why: 'the first argument is taken for the URL, whatever it is',
    ticket: TICKETS.N1,
  },
  'fast-endpoints': {
    missing: ['call.ts:1 -> GetUser.cs:4 http GET /api/users/:param fact'],
    vanished: ['GetUser.cs:4 http', 'call.ts:1 http'],
    why: 'FastEndpoints is no row of point-packs.mjs, and no design step names it',
    ticket: null,
  },
  'ef-snapshot-persistence': {
    extra: ['AppDb.cs:2 -> Persistence/1_Init.Designer.cs:2 table users inferred', 'AppDb.cs:2 -> Persistence/AppDbModelSnapshot.cs:2 table users inferred', 'Persistence/1_Init.Designer.cs:2 -> Persistence/AppDbModelSnapshot.cs:2 table users fact'],
    why: 'snapshots are told by the folder Migrations, not by their file names',
    ticket: TICKETS.N1,
  },
};
