/**
 * Integration point patterns — framework knowledge as data, one row per way a library writes a
 * call, a route, a table mapping or a state key. points.mjs reads sites from the syntax tree and
 * turns the sites a row matches into points; link.mjs joins them.
 *
 * A row:
 * - `langs` the grammar families it reads (points.mjs FAMILIES)
 * - `kind`, `role` the point it makes (link.mjs KINDS)
 * - `match` which sites it takes — the field kinds are capped (MATCH_FIELDS) so a row stays a pattern
 *   rather than a program:
 *   - `site` call | ann (decorator, attribute, annotation) | member (class field or property) |
 *     export (a name a JS module exports, `default` for its default export) | var (a JS variable
 *     given a value, the value its one argument; a `.replace` on it is looked through) | key (a
 *     property of a JS object literal; `type` what its value is, `within` the key of its object)
 *   - `callee` regex on the callee as written, receiver included (`axios.get`, `router.get`); on an
 *     export, its name
 *   - `file` regex on the file's path; its `path` and `verb` groups are what `$file` takes
 *   - `from` rules one of which bound the receiver's name in this file (`const app = express()`)
 *   - `on` class | member — what an annotation sits on; method | field — what a member is (a C#
 *     method only when public)
 *   - `within` regex on the enclosing class's name; `type` regex on a member's type name
 *   - `args` regex on the names passed, joined by `,` (an argument that is not a name is empty)
 * - `take` where the point's pieces are:
 *   - `key` argument index, or the name(s) of a named argument or option; absent for an empty key;
 *     `$file` the URL the file's path spells, an `index` file naming its directory; any other
 *     `$`-text spells the key from the site's names `$name`, `$cls`, `$fn` (`$cls.$name`) and
 *     `$tail`, the receiver past its root with `/` between; a missing name drops the row.
 *   - `segments` the key is an array, one segment per element; a name past the first, an object or
 *     anything else is a parameter
 *   - `selector` the key is the path the function passed returns, past its parameter and without a
 *     method called at the end (`(s) => s.todos.items` → `todos/items`); anything but a function
 *     drops the row
 *   - `named` the key is what the name passed stands for (`A.load.fulfilled`), or the call, the class or the
 *     object with a `type` passed makes (`dispatch(A.load())`), wherever it is declared; anything else drops the row
 *   - `ref` the key is the name of a document passed by name, its last name only (`ops.GetTodos` →
 *     `GetTodos`); anything but a name drops the row
 *   - `each` a point for every element of an array key (or of the one a function returns); an object
 *     element is keyed by the fields named, in order
 *   - `options` where the key is not written, the first argument may be options made elsewhere: a call, an
 *     object they are spread into, or a name if the callee comes from a package this regex takes
 *   - `prefix` a state write reaches every key under its own: `true`, the name of an option that
 *     turns it off when `true` (`exact`), or `partial` — an `each` element naming fewer fields
 *   - `nest` regex on the names of the calls around this one whose first argument is a key it
 *     sits under (a nested route config)
 *   - `unsaid` the site gives a key it does not write out, so what is based on it has none either: a
 *     repository's own route attribute
 *   - `optional` a missing key is an empty one (`@Get()`); `literal` the key must have written
 *     text, not be a bare name — keeps `map.get(k)` out; `tail` the key starts at its first written
 *     text, dropping a base computed before it
 *   - `follow` beside `literal`: a bare name is followed to the text it stands for in another file;
 *     `'text'` one that leads to none makes no point
 *   - `over` the options of the call that give the base in place of the client's
 *   - `written` the key is the first argument with written text, wherever it stands: a repository's own
 *     overload may take the handler first. A handler alone has an empty key; `key` says where to look
 *     when nothing is written
 *   - `beside` regex on the annotations of the same member: one written without arguments takes its key
 *     from each of them, a point per key; `besideOf` the other side of it, dropping the row where an
 *     annotation without arguments takes this one's key
 *   - `method` a fixed method, `$name` the callee's name, `$verb` the HTTP verb the name carries,
 *     `$file` the `verb` group of the file pattern (any method without one), or `opt:<name>|<default>`
 *   - `in` the name of a function option, or the index of a function passed, whose return value holds the key and method
 *   - `id`, `base`, `onto` `$as` the bound name, `$recv` the receiver, `$cls` the class, `$argN` a name
 *     passed, `$opt:<name>` a name passed as an option, `$outer:<regex>` the nearest call around this
 *     one with a matching callee — its receiver, or else its bound name; a list takes the
 *     first found. A row needing `$argN`, `$opt:` or `$outer:` does not apply where that
 *     name is missing
 *     `$group` the route group a call makes, `$builder` what a call registers routes on, `$extension` the
 *     router a method handed a builder of routes is, `$mount` what a call hands on and `$mounted` the router it
 *     is handed to (route-groups.mjs)
 *   - `schema` the argument, named argument or list of either naming the schema a table is in
 *   - `entity` a table mapping's class: `$cls`, `$typeArg0` a member type's first type argument
 *     (`DbSet<User>`), `$recvType` the type argument on the receiver (`Entity<Order>()`)
 * - `library` whose call it is (LIBRARIES): its `name`, its `packages`, and `only` the ways from what they export to it where
 *   another thing of theirs has the name as well. A call of anything else is no point of the row. One whose origin no file says
 *   is, where the name is `distinct`; else only if its key turns out to be one of the library's (origins.mjs, graph.mjs)
 * - `apart` the call is read once for each argument, as if it were the only one: `all` of them, or `front`,
 *   all but the last — the function they are handled by. Every row that could take the call says the same
 * - `anyCase` a route that takes a URL in any case
 * - `also` the site is a point of this row besides the one it is of another
 * - `mounted` a prefix reached only through its mounts — a router
 * - `tokens` `aspnet`: route tokens and rooted templates, those of a class prefix left for routes.mjs; `sveltekit`: a rest parameter that also
 *   matches no segment; `snake`: Spring Boot's default table naming (`UserAccount` → `user_account`); `graphql`: an operation document keyed by its root type and first root field
 * - `conf` inferred when a convention, not the code, supplies the key
 * - `scope` the first segment of a state key, so one library's keys never meet another's; a point
 *   under a base takes its base's
 * - role `schema` is the default schema of the tables around it (schemas.mjs)
 * - role `escape` marks where a kind's keys leave the code (raw SQL, conventional routing, a mediator
 *   dispatch): it is keyed by the callee's name, makes
 *   no link but keeps the kind's coverage from claiming an absence
 *
 * A site becomes the point of the first row that matches it and finds its key, so a specific row
 * goes before a general one.
 */

import { EF_GENERATED } from './ef-generated.mjs';

export const MATCH_FIELDS = ['site', 'callee', 'from', 'on', 'within', 'type', 'file', 'args'];

const JS = ['js'];
const CS = ['cs'];
const JVM = ['java', 'kt'];
const PY = ['py'];
const VERBS = 'get|post|put|patch|delete|head|options';

const EXPRESS = ['express-app', 'express-router'];
const FASTAPI = ['fastapi-app', 'fastapi-router'];
const ROUTE_KEY = { key: [0, 'value', 'path'], optional: true };
const ASPNET_VERB = '^Http(Get|Post|Put|Patch|Delete|Head|Options)$';
/** The controller classes of ASP.NET itself, which have no route of their own. */
export const CONTROLLER_BASE = /^(Controller|ControllerBase|ApiController|ODataController)$/;
const TRPC_ROUTER = '^([\\w$]+\\.)?(router|createTRPCRouter)$';
const GQL_ROOT = '^(Query|Mutation|Subscription)$';
/** The first segment of a key that is an array, compared cell by cell. */
export const CELL_SCOPE = 'query';
/** A slash within a cell of such a key, which parts no cells. */
export const INNER = '\u0004';
const LIBRARIES = {
  query: { name: 'tanstack-query', packages: ['@tanstack/react-query', '@tanstack/query-core', '@tanstack/vue-query', '@tanstack/solid-query', '@tanstack/svelte-query', '@tanstack/angular-query-experimental', 'react-query', '@lukemorales/query-key-factory'] },
  swr: { name: 'swr', packages: ['swr'] },
  redux: { name: 'redux', packages: ['@reduxjs/toolkit', 'react-redux', 'redux', 'redux-thunk', '@ngrx/store', '@ngrx/effects', '@ngrx/signals'] },
  graphql: { name: 'graphql', packages: ['@apollo/client', '@apollo/react-hooks', 'apollo-angular', 'urql', '@urql/core'] },
};
const distinct = (library) => ({ library: { ...library, distinct: true } });
/** Every package of the libraries above. */
export const LIBRARY_PACKAGES = new Set(Object.values(LIBRARIES).flatMap((l) => l.packages));
/** What a call on an object imported from a package is a request of; of another package it may be anything. */
export const HTTP_CLIENTS = /^(axios|ky|ofetch|got|superagent|needle|undici|wretch|k6\/http|jquery|@angular\/common\/http)(\/|$)/;
const QUERY = { langs: JS, kind: 'state', scope: CELL_SCOPE, ...distinct(LIBRARIES.query) };
/** What another library calls `useQuery` takes a document by its name. */
const OPTIONS = { key: 'queryKey', segments: true, options: '^(@tanstack/|react-query$)' };
/** The first segment of an action's key. */
export const ACTION_SCOPE = 'action';
const ACTION = { langs: JS, kind: 'state', scope: ACTION_SCOPE, ...distinct(LIBRARIES.redux) };
/** The first segment of a key SWR compares whole, its query string included. */
export const WHOLE_SCOPE = 'swr';
const SWR = { langs: JS, kind: 'state', scope: WHOLE_SCOPE };
const STORE = { langs: JS, kind: 'state', scope: 'store', ...distinct(LIBRARIES.redux) };
const DOCUMENT = { langs: JS, kind: 'state', scope: 'document', conf: 'inferred', ...distinct(LIBRARIES.graphql) };
/** Names many other things have as well. */
const SHARED = { library: LIBRARIES.redux };
const DISPATCH = '(^|\\.)dispatch$';
const EF_SOURCE = `^(?!.*${EF_GENERATED})`;
const ESCAPE = { kind: 'table', role: 'escape', take: {} };

/** The rule of a verb called on any object. */
export const CLIENT_CALL = 'client-call';

/** The rule of a call that may be of an extension method registering routes. */
export const ROUTES_CALL = 'aspnet-routes-call';
/** The rules of what registers routes on a builder, which is the application where nothing else is known of it. */
export const ON_BUILDER = new Set([ROUTES_CALL, 'aspnet-group']);

/** The rules of FastEndpoints: a route, a group of them, and the application. */
export const FAST = { route: 'fast-route', group: 'fast-group', app: 'fast-app' };

/** What axios, ofetch and ky call the base of a URL. */
const BASES = ['baseURL', 'prefixUrl'];

export const ROWS = [
  // --- Annotated routes: a class prefix, method routes under it ---
  { rule: 'nest-controller', langs: JS, kind: 'http', role: 'prefix', match: { site: 'ann', callee: '^Controller$', on: 'class' }, take: { key: [0, 'path'], optional: true, id: '$cls' } },
  { rule: 'nest-route', langs: JS, kind: 'http', role: 'serve', match: { site: 'ann', callee: '^(Get|Post|Put|Patch|Delete|Head|Options|All)$', on: 'member' }, take: { key: 0, optional: true, method: '$verb', base: '$cls' } },
  { rule: 'aspnet-controller', langs: CS, kind: 'http', role: 'prefix', tokens: 'aspnet', match: { site: 'ann', callee: '^Route$', on: 'class' }, take: { key: 0, id: '$cls' } },
  { rule: 'aspnet-own-route', langs: CS, kind: 'http', role: 'prefix', tokens: 'aspnet', match: { site: 'ann', callee: '^(?!(Api|Non)?Controller$|Route$)\\w*(Route|RoutePrefix|Controller)$', on: 'class' }, take: { unsaid: true, id: '$cls' } },
  { rule: 'aspnet-action', langs: CS, kind: 'http', role: 'serve', anyCase: true, tokens: 'aspnet', match: { site: 'ann', callee: ASPNET_VERB, on: 'member' }, take: { key: 0, optional: true, beside: '^Route$', method: '$verb', base: '$cls' } },
  { rule: 'aspnet-route', langs: CS, kind: 'http', role: 'serve', anyCase: true, tokens: 'aspnet', match: { site: 'ann', callee: '^Route$', on: 'member' }, take: { key: 0, besideOf: ASPNET_VERB, method: '*', base: '$cls' } },
  { rule: 'spring-controller', langs: JVM, kind: 'http', role: 'prefix', match: { site: 'ann', callee: '^RequestMapping$', on: 'class' }, take: { ...ROUTE_KEY, id: '$cls' } },
  { rule: 'spring-route', langs: JVM, kind: 'http', role: 'serve', match: { site: 'ann', callee: '^(Get|Post|Put|Patch|Delete)Mapping$', on: 'member' }, take: { ...ROUTE_KEY, method: '$verb', base: '$cls' } },
  { rule: 'spring-request', langs: JVM, kind: 'http', role: 'serve', match: { site: 'ann', callee: '^RequestMapping$', on: 'member' }, take: { ...ROUTE_KEY, method: 'opt:method|*', base: '$cls' } },

  // --- FastEndpoints; its call on the application comes before any that may hand routes on ---
  { rule: FAST.route, langs: CS, kind: 'http', role: 'serve', anyCase: true, match: { site: 'call', callee: '^(Get|Post|Put|Patch|Delete|Head|Options|Routes)$' }, take: { endpoint: true, key: 0, method: '$verb', base: '$endpoint' } },
  { rule: FAST.group, langs: CS, kind: 'http', role: 'prefix', match: { site: 'call', callee: '^Configure$' }, take: { key: 0, id: '$endpointGroup', base: '$endpointParent' } },
  { rule: FAST.app, langs: CS, kind: 'http', role: 'prefix', match: { site: 'call', callee: '\\.(Use|Map)FastEndpoints$' }, take: { appPrefix: true } },

  // --- ASP.NET Minimal API; conventional routing is noticed, not read ---
  { rule: 'aspnet-group', langs: CS, kind: 'http', role: 'prefix', match: { site: 'call', callee: '\\.MapGroup$' }, take: { key: 0, id: '$group', base: '$builder' } },
  { rule: 'aspnet-map', langs: CS, kind: 'http', role: 'serve', anyCase: true, match: { site: 'call', callee: '\\.Map(Get|Post|Put|Patch|Delete)$' }, take: { key: [0, 'pattern'], written: true, method: '$verb', base: '$builder' } },
  { rule: 'aspnet-conventional', langs: CS, kind: 'http', role: 'escape', match: { site: 'call', callee: '\\.(MapControllerRoute|MapDefaultControllerRoute|MapAreaControllerRoute)$' }, take: {} },
  // a method handed a builder of routes is a router, mounted wherever it is called
  { rule: 'aspnet-extension', langs: CS, kind: 'http', role: 'prefix', mounted: true, match: { site: 'member', on: 'extension' }, take: { id: '$extension' } },
  { rule: ROUTES_CALL, langs: CS, kind: 'http', role: 'mount', match: { site: 'call', callee: '(^|\\.)(Map(?!(From|Hub|HealthChecks|RazorPages|RazorComponents|Controllers|Fallback|GrpcService|OpenApi)\\b)[A-Z]\\w*|(Use|Add|Register)\\w*(Endpoint|Route)s?)$|(^|\\.)[A-Z]\\w*\\.Map$' }, take: { base: '$mount', onto: '$mounted' } },

  // --- FastAPI ---
  { rule: 'fastapi-app', langs: PY, kind: 'http', role: 'prefix', match: { site: 'call', callee: '^(fastapi\\.)?FastAPI$' }, take: { id: '$as' } },
  { rule: 'fastapi-router', langs: PY, kind: 'http', role: 'prefix', mounted: true, match: { site: 'call', callee: '^(fastapi\\.)?APIRouter$' }, take: { key: 'prefix', optional: true, id: '$as' } },
  { rule: 'fastapi-route', langs: PY, kind: 'http', role: 'serve', match: { site: 'ann', callee: `\\.(${VERBS})$`, from: FASTAPI }, take: { key: [0, 'path'], method: '$verb', base: '$recv' } },
  { rule: 'fastapi-include', langs: PY, kind: 'http', role: 'mount', match: { site: 'call', callee: '\\.include_router$', from: FASTAPI }, take: { key: 'prefix', optional: true, base: '$recv', onto: '$arg0' } },

  // --- Express ---
  { rule: 'express-app', langs: JS, kind: 'http', role: 'prefix', match: { site: 'call', callee: '^express$' }, take: { id: '$as' } },
  { rule: 'express-router', langs: JS, kind: 'http', role: 'prefix', mounted: true, match: { site: 'call', callee: '^(express\\.)?Router$' }, take: { id: '$as' } },
  { rule: 'express-use', langs: JS, kind: 'http', role: 'mount', match: { site: 'call', callee: '\\.use$', from: EXPRESS }, take: { key: 0, base: '$recv', onto: '$arg1' } },
  { rule: 'express-route', langs: JS, kind: 'http', role: 'serve', match: { site: 'call', callee: `\\.(${VERBS}|all)$`, from: EXPRESS }, take: { key: 0, method: '$name', base: '$recv' } },

  // --- File routes: the file's path is the URL ---
  { rule: 'next-route', langs: JS, kind: 'http', role: 'serve', match: { site: 'export', callee: `^(${VERBS.toUpperCase()})$`, file: '(^|/)app/(?<path>(.+/)?)route\\.[jt]sx?$' }, take: { key: '$file', method: '$verb' } },
  { rule: 'next-api', langs: JS, kind: 'http', role: 'serve', match: { site: 'export', callee: '^default$', file: '(^|/)pages/(?<path>api(/.+)?)\\.[jt]sx?$' }, take: { key: '$file', method: '$file' } },
  { rule: 'nuxt-api', langs: JS, kind: 'http', role: 'serve', match: { site: 'export', callee: '^default$', file: `(^|/)server/(?<path>api(/.+?)?)(\\.(?<verb>${VERBS}))?\\.[jt]s$` }, take: { key: '$file', method: '$file' } },
  { rule: 'nuxt-route', langs: JS, kind: 'http', role: 'serve', match: { site: 'export', callee: '^default$', file: `(^|/)server/routes/(?<path>.+?)(\\.(?<verb>${VERBS}))?\\.[jt]s$` }, take: { key: '$file', method: '$file' } },
  { rule: 'sveltekit-server', langs: JS, kind: 'http', role: 'serve', tokens: 'sveltekit', match: { site: 'export', callee: `^(${VERBS.toUpperCase()}|fallback)$`, file: '(^|/)src/routes/(?<path>(.+/)?)\\+server\\.[jt]s$' }, take: { key: '$file', method: '$verb' } },

  { rule: 'react-router-route', langs: JS, kind: 'http', role: 'serve', match: { site: 'call', callee: '^route$', file: '(^|/)app/routes\\.[jt]s$' }, take: { key: 0, literal: true, method: '*', nest: '^(route|prefix)$' } },
  { rule: 'react-router-index', langs: JS, kind: 'http', role: 'serve', match: { site: 'call', callee: '^index$', file: '(^|/)app/routes\\.[jt]s$' }, take: { method: '*', nest: '^(route|prefix)$' } },

  // --- RTK Query: endpoints under the API whose base query is a prefix ---
  { rule: 'rtk-base', langs: JS, kind: 'http', role: 'prefix', match: { site: 'call', callee: '^fetchBaseQuery$' }, take: { key: 'baseUrl', optional: true, id: ['$as', '$outer:^createApi$'] } },
  { rule: 'rtk-api', langs: JS, kind: 'http', role: 'prefix', match: { site: 'call', callee: '^createApi$' }, take: { id: '$as', base: '$opt:baseQuery' } },
  { rule: 'rtk-endpoint', langs: JS, kind: 'http', role: 'call', match: { site: 'call', callee: '\\.(query|mutation|infiniteQuery)$' }, take: { in: 'query', key: [0, 'url'], method: 'opt:method|GET', base: '$outer:^(createApi|[\\w$.]+\\.injectEndpoints)$' } },

  // --- Generated clients: the path is written out, the base comes at run time ---
  { rule: 'openapi-fetch-client', langs: JS, kind: 'http', role: 'prefix', match: { site: 'call', callee: '^createClient$' }, take: { key: 'baseUrl', id: '$as' } },
  { rule: 'openapi-fetch-call', langs: JS, kind: 'http', role: 'call', match: { site: 'call', callee: `^[\\w$.]+\\.(${VERBS.toUpperCase()}|TRACE)$` }, take: { key: 0, method: '$name', base: '$recv', literal: true } },
  { rule: 'openapi-generator-path', langs: JS, kind: 'http', role: 'call', conf: 'inferred', match: { site: 'var', callee: '^localVarPath$' }, take: { key: 0, literal: true } },
  { rule: 'nswag-url', langs: JS, kind: 'http', role: 'call', conf: 'inferred', match: { site: 'var', callee: '^url_$' }, take: { key: 0, literal: true, tail: true } },

  // --- Events and hubs: the name is the key ---
  { rule: 'event-emit', langs: [...JS, ...PY], kind: 'event', role: 'emit', match: { site: 'call', callee: '\\.emit$' }, take: { key: 0, literal: true, follow: 'text' } },
  { rule: 'event-on', langs: JS, kind: 'event', role: 'on', match: { site: 'call', callee: '\\.(on|once)$' }, take: { key: 0, literal: true, follow: 'text' } },
  { rule: 'event-on-decorator', langs: PY, kind: 'event', role: 'on', match: { site: 'ann', callee: '\\.on$' }, take: { key: 0, literal: true } },
  { rule: 'signalr-invoke', langs: JS, kind: 'rpc', role: 'call', match: { site: 'call', callee: '\\.invoke$' }, take: { key: 0, literal: true, follow: 'text' } },
  { rule: 'signalr-hub-method', langs: CS, kind: 'rpc', role: 'serve', conf: 'inferred', match: { site: 'member', on: 'method', within: 'Hub$' }, take: { key: '$name' } },
  { rule: 'signalr-send', langs: CS, kind: 'event', role: 'emit', match: { site: 'call', callee: '(^|\\.)Clients\\..+\\.SendAsync$' }, take: { key: 0, literal: true } },

  // --- tRPC: procedure keys of a router object, a client by its property path ---
  { rule: 'trpc-router', langs: JS, kind: 'rpc', role: 'prefix', match: { site: 'call', callee: TRPC_ROUTER }, take: { id: '$as' } },
  { rule: 'trpc-procedure', langs: JS, kind: 'rpc', role: 'serve', match: { site: 'key', type: '^(query|mutation|subscription)$' }, take: { key: '$name', base: `$outer:${TRPC_ROUTER}` } },
  { rule: 'trpc-mount', langs: JS, kind: 'rpc', role: 'mount', match: { site: 'key', type: '^name$' }, take: { key: '$name', base: `$outer:${TRPC_ROUTER}`, onto: '$arg0' } },
  { rule: 'trpc-client', langs: JS, kind: 'rpc', role: 'call', conf: 'inferred', match: { site: 'call', callee: '^[\\w$]+(\\.[\\w$]+)+\\.(useQuery|useSuspenseQuery|useInfiniteQuery|useSuspenseInfiniteQuery|useMutation|useSubscription|query|mutate|subscribe|queryOptions|mutationOptions)$' }, take: { key: '$tail' } },

  // --- Connect: a client for a generated service descriptor, methods called on it ---
  { rule: 'connect-client', langs: JS, kind: 'rpc', role: 'prefix', match: { site: 'call', callee: '^create(Promise|Callback)?Client$', args: '^([\\w$]+\\.)*[\\w$]+Service,' }, take: { key: 0, ref: true, id: '$as' } },
  { rule: 'connect-call', langs: JS, kind: 'rpc', role: 'call', match: { site: 'call', callee: '^[\\w$]+\\.[\\w$]+$', from: ['connect-client'] }, take: { key: '$name', base: '$recv' } },

  // --- GraphQL: Type.field ---
  { rule: 'graphql-operation', langs: JS, kind: 'rpc', role: 'call', tokens: 'graphql', match: { site: 'call', callee: '^(gql|graphql)$' }, take: { key: 0, literal: true } },
  { rule: 'graphql-resolver-map', langs: JS, kind: 'rpc', role: 'serve', match: { site: 'key', within: GQL_ROOT }, take: { key: '$cls.$name' } },
  { rule: 'graphql-resolver-decorator', langs: JS, kind: 'rpc', role: 'serve', match: { site: 'ann', callee: GQL_ROOT, on: 'member' }, take: { key: '$name.$fn' } },

  // --- ORM tables: a written name is a fact, a convention's is inferred ---
  { rule: 'ef-dbset', langs: CS, kind: 'table', role: 'map', conf: 'inferred', match: { site: 'member', on: 'field', type: '^DbSet$' }, take: { key: '$name', entity: '$typeArg0' } },
  { rule: 'ef-table', langs: CS, kind: 'table', role: 'map', match: { site: 'ann', callee: '^Table$', on: 'class' }, take: { key: [0, 'Name'], schema: 'Schema', entity: '$cls' } },
  // not in the snapshots EF writes beside each migration, told by their names since a project may keep them
  // in any folder: generated history repeats every table
  { rule: 'ef-to-table', langs: CS, kind: 'table', role: 'map', match: { site: 'call', callee: '\\.ToTable$', file: EF_SOURCE }, take: { key: 0, literal: true, schema: ['schema', 1], entity: '$recvType' } },
  { rule: 'ef-default-schema', langs: CS, kind: 'table', role: 'schema', match: { site: 'call', callee: '\\.HasDefaultSchema$', file: EF_SOURCE }, take: { key: 0 } },
  { rule: 'jpa-table', langs: JVM, kind: 'table', role: 'map', match: { site: 'ann', callee: '^Table$', on: 'class' }, take: { key: 'name', entity: '$cls' } },
  { rule: 'jpa-entity-named', langs: JVM, kind: 'table', role: 'map', conf: 'inferred', tokens: 'snake', match: { site: 'ann', callee: '^Entity$', on: 'class' }, take: { key: 'name', entity: '$cls' } },
  { rule: 'jpa-entity', langs: JVM, kind: 'table', role: 'map', conf: 'inferred', tokens: 'snake', match: { site: 'ann', callee: '^Entity$', on: 'class' }, take: { key: '$cls', entity: '$cls' } },
  { rule: 'sqlalchemy-tablename', langs: PY, kind: 'table', role: 'map', match: { site: 'member', callee: '^__tablename__$' }, take: { key: 0, entity: '$cls' } },
  { rule: 'sqlalchemy-table', langs: PY, kind: 'table', role: 'map', match: { site: 'call', callee: '^(sa\\.|sqlalchemy\\.)?Table$' }, take: { key: 0, literal: true } },
  { rule: 'typeorm-entity', langs: JS, kind: 'table', role: 'map', match: { site: 'ann', callee: '^Entity$', on: 'class' }, take: { key: [0, 'name'], entity: '$cls' } },
  { rule: 'drizzle-table', langs: JS, kind: 'table', role: 'map', match: { site: 'call', callee: '^(pg|mysql|sqlite)Table$' }, take: { key: 0, literal: true } },

  // --- Escapes: SQL written as text reaches tables no mapping names; a mediator reaches handlers no call names ---
  { rule: 'ef-raw-sql', ...ESCAPE, langs: CS, match: { site: 'call', callee: '\\.(FromSql|SqlQuery|ExecuteSql)(Raw|Interpolated)?(Async)?$' } },
  { rule: 'ado-raw-sql', ...ESCAPE, langs: CS, match: { site: 'call', callee: '\\.(ExecuteNonQuery|ExecuteReader|ExecuteScalar)(Async)?$|(^|\\.)_?[cC]onn(ection)?\\w*\\.(Query|Execute)\\w*$' } },
  { rule: 'mediatr-send', ...ESCAPE, kind: 'rpc', langs: CS, match: { site: 'call', callee: '(^|\\.)_?[mM]ediator\\.(Send|Publish)$|(^|\\.)_?[sS]ender\\.Send$' } },
  { rule: 'jdbc-raw-sql', ...ESCAPE, langs: JVM, match: { site: 'call', callee: '(^|\\.)\\w*[jJ]dbc\\w*\\.(query\\w*|update|batchUpdate|execute)$' } },
  { rule: 'jpa-native-sql', ...ESCAPE, langs: JVM, match: { site: 'call', callee: '\\.createNative\\w*Query$' } },
  { rule: 'py-raw-sql', ...ESCAPE, langs: PY, match: { site: 'call', callee: '^(sa\\.|sqlalchemy\\.)?text$|(^|\\.)cur(sor)?\\.(execute|executemany)$|\\.objects\\.raw$' } },
  { rule: 'js-raw-sql', ...ESCAPE, langs: JS, match: { site: 'call', callee: '\\.\\$(queryRaw|executeRaw)(Unsafe)?$|^(?!String\\.)[\\w$.]*\\.raw$|(^|\\.)sequelize\\.query$|^sql(\\.raw|\\.unsafe)?$|(^|\\.)([dD]ataSource|[mM]anager|queryRunner)\\.query$' } },

  // --- FE state: TanStack Query keys, read by hooks and filled or invalidated through the client ---
  { rule: 'tanstack-read', ...QUERY, role: 'read', match: { site: 'call', callee: '^(useQuery|useSuspenseQuery|useInfiniteQuery|useSuspenseInfiniteQuery|queryOptions|infiniteQueryOptions)$' }, take: OPTIONS },
  { rule: 'tanstack-get', ...QUERY, role: 'read', match: { site: 'call', callee: '(^|\\.)(getQueryData|getQueryState)$' }, take: { key: 0, segments: true } },
  { rule: 'tanstack-set', ...QUERY, role: 'write', match: { site: 'call', callee: '(^|\\.)setQueryData$' }, take: { key: 0, segments: true } },
  { rule: 'tanstack-fetch', ...QUERY, role: 'write', match: { site: 'call', callee: '(^|\\.)(fetchQuery|prefetchQuery|ensureQueryData|fetchInfiniteQuery|prefetchInfiniteQuery)$' }, take: { ...OPTIONS, options: '' } },
  { rule: 'tanstack-filter', ...QUERY, role: 'write', match: { site: 'call', callee: '(^|\\.)(invalidateQueries|refetchQueries|resetQueries|removeQueries|setQueriesData)$' }, take: { key: ['queryKey', 0], segments: true, optional: true, prefix: 'exact' } },

  // --- FE state: SWR keys, which are the URL asked for; the `mutate` a hook gives takes data and no key ---
  { rule: 'swr-read', ...SWR, role: 'read', also: true, ...distinct(LIBRARIES.swr), match: { site: 'call', callee: '^(useSWR|useSWRImmutable)$' }, take: { key: 0, segments: true } },
  { rule: 'swr-mutate', ...SWR, role: 'write', match: { site: 'call', callee: '^mutate$' }, take: { key: 0, segments: true }, library: { ...LIBRARIES.swr, only: ['mutate', 'useSWRConfig().mutate'] } },

  // --- FE state: RTK Query cache tags, `type` then `id` ---
  { rule: 'rtkq-provides', langs: JS, kind: 'state', scope: 'tag', role: 'read', match: { site: 'key', callee: '^providesTags$' }, take: { key: 0, each: ['type', 'id'] } },
  { rule: 'rtkq-invalidates', langs: JS, kind: 'state', scope: 'tag', role: 'write', match: { site: 'key', callee: '^invalidatesTags$' }, take: { key: 0, each: ['type', 'id'], prefix: 'partial' } },

  // --- FE state: Redux and NgRx action types, handled and sent by the creator, whose type value-packs.mjs tells ---
  { rule: 'redux-thunk', ...ACTION, role: 'write', match: { site: 'call', callee: '^createAsyncThunk$' }, take: { key: 0, literal: true, follow: true, prefix: true } },
  { rule: 'action-case-type', ...ACTION, role: 'read', apart: 'front', match: { site: 'call', callee: '(^|\\.)addCase$' }, take: { key: 0, literal: true } },
  { rule: 'action-case', ...ACTION, role: 'read', apart: 'front', match: { site: 'call', callee: '(^|\\.)addCase$' }, take: { key: 0, named: true } },
  { rule: 'action-on-type', ...ACTION, ...SHARED, role: 'read', apart: 'front', match: { site: 'call', callee: '^on$' }, take: { key: 0, literal: true } },
  { rule: 'action-on', ...ACTION, ...SHARED, role: 'read', apart: 'front', match: { site: 'call', callee: '^on$' }, take: { key: 0, named: true } },
  { rule: 'action-filter-type', ...ACTION, role: 'read', apart: 'all', match: { site: 'call', callee: '^ofType$' }, take: { key: 0, literal: true } },
  { rule: 'action-filter', ...ACTION, role: 'read', apart: 'all', match: { site: 'call', callee: '^ofType$' }, take: { key: 0, named: true } },
  { rule: 'action-any-of', ...ACTION, role: 'read', apart: 'all', match: { site: 'call', callee: '^isAnyOf$' }, take: { key: 0, named: true } },
  { rule: 'dispatch-type', ...ACTION, ...SHARED, role: 'write', match: { site: 'call', callee: DISPATCH }, take: { key: 'type', literal: true } },
  { rule: 'dispatch', ...ACTION, ...SHARED, role: 'write', match: { site: 'call', callee: DISPATCH }, take: { key: 0, named: true, prefix: true } },

  // --- FE state: store paths, owned by a slice or feature name and read by selectors ---
  { rule: 'store-slice', ...STORE, role: 'write', match: { site: 'call', callee: '^(createSlice|createFeature)$' }, take: { key: 'name', literal: true, follow: true, prefix: true } },
  { rule: 'store-feature', ...STORE, role: 'write', match: { site: 'call', callee: '^(StoreModule\\.forFeature|provideState)$' }, take: { key: [0, 'name'], literal: true, follow: 'text', prefix: true } },
  { rule: 'store-feature-selector', ...STORE, role: 'read', match: { site: 'call', callee: '^createFeatureSelector$' }, take: { key: 0, literal: true, follow: true } },
  { rule: 'store-select', ...STORE, role: 'read', match: { site: 'call', callee: '^use\\w*Selector$' }, take: { key: 0, selector: true } },
  { rule: 'store-select-on', ...STORE, ...SHARED, role: 'read', match: { site: 'call', callee: '^(.*\\.)?select$' }, take: { key: 0, selector: true } },
  { rule: 'store-selector-var', ...STORE, role: 'read', conf: 'inferred', match: { site: 'var', callee: '^select[A-Z]' }, take: { key: 0, selector: true } },

  // --- FE state: GraphQL client caches, keyed by the name of the document a query reads ---
  { rule: 'gql-cache-read', ...DOCUMENT, role: 'read', match: { site: 'call', callee: '^(useQuery|useLazyQuery|useSuspenseQuery|useBackgroundQuery|useSubscription)$|(^|\\.)(readQuery|watchQuery)$' }, take: { key: [0, 'query'], ref: true } },
  { rule: 'gql-cache-write', ...DOCUMENT, role: 'write', match: { site: 'call', callee: '(^|\\.)(writeQuery|updateQuery)$' }, take: { key: [0, 'query'], ref: true } },

  // --- FE HTTP clients ---
  { rule: 'fetch', langs: JS, kind: 'http', role: 'call', match: { site: 'call', callee: '^(fetch|\\$fetch|ofetch|useFetch|useLazyFetch)$' }, take: { key: 0, method: 'opt:method|GET', over: BASES } },
  { rule: 'swr', langs: JS, kind: 'http', role: 'call', match: { site: 'call', callee: '^(useSWR|useSWRImmutable|useSWRInfinite)$' }, take: { key: 0, method: 'GET', literal: true } },
  { rule: 'axios-config', langs: JS, kind: 'http', role: 'call', match: { site: 'call', callee: '^axios(\\.request)?$' }, take: { key: 'url', method: 'opt:method|GET', over: BASES } },
  { rule: 'http-resource', langs: JS, kind: 'http', role: 'call', match: { site: 'call', callee: '^httpResource(\\.(text|blob|arrayBuffer))?$' }, take: { in: 0, key: ['url', 0], method: 'opt:method|GET' } },
  { rule: 'client-instance', langs: JS, kind: 'http', role: 'prefix', match: { site: 'call', callee: '^(axios|ofetch|\\$fetch)\\.create$' }, take: { key: 'baseURL', id: '$as' } },
  { rule: 'ky-instance', langs: JS, kind: 'http', role: 'prefix', match: { site: 'call', callee: '^ky\\.(create|extend)$' }, take: { key: ['prefixUrl', 'prefix', 'baseUrl'], id: '$as' } },
  { rule: 'client-direct', langs: JS, kind: 'http', role: 'call', match: { site: 'call', callee: `^(axios|ky|ofetch)\\.(${VERBS})$` }, take: { key: 0, method: '$name', over: BASES } },
  // any object has a `get`: graph.mjs drops one whose receiver leads to no client and whose key is no URL
  { rule: CLIENT_CALL, langs: JS, kind: 'http', role: 'call', match: { site: 'call', callee: `^[\\w$.]+\\.(${VERBS})$` }, take: { key: 0, method: '$name', base: '$recv', literal: true, over: BASES } },
];

/** The rules of routes that take a URL in any case. */
export const ANY_CASE = new Set(ROWS.filter((r) => r.anyCase).map((r) => r.rule));
