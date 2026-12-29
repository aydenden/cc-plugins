import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { extractFacts } from '../lib/facts.mjs';
import { openGrammars } from '../lib/grammars.mjs';
import { MATCH_FIELDS, ROWS } from '../lib/point-packs.mjs';

const installed = fileURLToPath(new URL('../../node_modules', import.meta.url));
const needsInstall = fs.existsSync(`${installed}/web-tree-sitter`) ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

async function pointsOf(path, lines) {
  const grammars = await openGrammars(installed);
  const { facts } = await extractFacts([{ path, text: lines.join('\n') }], { grammars });
  return facts[0].points;
}

// a point in one line: `kind role METHOD key [extras]`, the key spelled from its parts
const spell = (parts) => parts.map((p) => p.lit ?? (p.param !== undefined ? `{${p.param}}` : p.env !== undefined ? `$${p.env}` : `<${p.name}>`)).join('');
const brief = (ps) => ps.map((p) => [
  p.kind, p.role, p.method, spell(p.parts), p.key && `key=${JSON.stringify(p.key)}`,
  p.id && `id=${p.id}`, p.base && `base=${p.base}`, p.onto && `onto=${p.onto}`, p.mounted && 'mounted',
  p.entity && `entity=${p.entity}`, p.match && `match=${p.match}`, p.maybe && 'maybe', p.conf !== 'fact' && p.conf, `@${p.line}`,
].filter(Boolean).join(' '));

test('a pattern row selects sites with at most eight kinds of match field, all of them known', () => {
  assert.ok(MATCH_FIELDS.length <= 8);
  const used = new Set(ROWS.flatMap((r) => Object.keys(r.match)));
  assert.deepEqual([...used].filter((f) => !MATCH_FIELDS.includes(f)), []);
  assert.deepEqual(ROWS.filter((r) => !r.match.site).map((r) => r.rule), []);
});

test('fetch: the URL is the first argument, the method an option defaulting to GET; a substitution is a parameter, a leading one a reference', needsInstall, async () => {
  const ps = await pointsOf('web/users.ts', [
    "const a = await fetch('/api/users');",
    'await fetch(`/api/users/${id}`, { method: "DELETE" });',
    'fetch(url);',
    'fetch(`${import.meta.env.VITE_API}/me` + "/x");',
  ]);
  assert.deepEqual(brief(ps), [
    'http call GET /api/users @1',
    'http call DELETE key={"tmpl":["/api/users/",{"ref":"id"}]} @2',
    'http call GET key={"ref":"url"} @3',
    'http call GET $VITE_API/me/x @4',
  ]);
});

test('a key kept as an expression holds only what may tell it: no object for a URL, no call past its start, no text that is no path', needsInstall, async () => {
  assert.deepEqual(brief(await pointsOf('web/a.ts', [
    "import { KEY, find } from './def';",
    'db.user.delete({ where: { id: KEY } });',
    'cache.get(`user:${KEY}`);',
    'fetch(`/api/${find(KEY).id}/${KEY}`);',
    "useQuery({ queryKey: ['todo', find(KEY).id, KEY] });",
    'cache.get(JSON.stringify(KEY));',
    'useQuery({ queryKey: KEY({ page: 1 }) });',
    'fetch(`${KEY}/a?b=${KEY}&c=${KEY}`);',
  ])), [
    'http call GET user:{KEY} base=cache @3',
    'http call GET key={"tmpl":["/api/",null,"/",{"ref":"KEY"}]} @4',
    'state read query key={"list":[{"text":"todo"},{"id":true},{"ref":"KEY"}]} @5',
    'state read query key={"call":"KEY"} @7',
    'http call GET key={"tmpl":[{"ref":"KEY"},"/a"]} @8',
  ]);
});

test('HTTP client libraries: a method call names the method, an instance is a prefix its calls sit under', needsInstall, async () => {
  const ps = await pointsOf('web/api.ts', [
    "const api = axios.create({ baseURL: '/api' });",
    "axios.get('/a');",
    "axios({ url: '/b', method: 'put' });",
    "api.post<User>('users', body);",
    "const k = ky.create({ prefixUrl: process.env.API });",
    "ky.get('c');",
    "const f = ofetch.create({ baseURL: '/f' });",
    "await $fetch('/d', { method: 'PATCH' });",
    "useSWR('/e', fetcher);",
    "useFetch('/g');",
    "this.http.delete(`/h/${id}`);",
    "cache.get(key);",
  ]);
  assert.deepEqual(brief(ps), [
    'http prefix /api id=api @1',
    'http call GET /a @2',
    'http call PUT /b @3',
    'http call POST users base=api @4',
    'http prefix $API id=k @5',
    'http call GET c @6',
    'http prefix /f id=f @7',
    'http call PATCH /d @8',
    'http call GET /e @9',
    'state read swr//e @9',
    'http call GET /g @10',
    'http call DELETE key={"tmpl":["/h/",{"ref":"id"}]} base=this.http @11',
    'http call GET key={"ref":"key"} base=cache maybe @12',
  ]);
});

test('NestJS: a controller decorator is a prefix for the route decorators on its methods', needsInstall, async () => {
  const ps = await pointsOf('srv/cats.controller.ts', [
    "@Controller('cats')",
    'export class CatsController {',
    "  @Get(':id') one() {}",
    '  @Post() create() {}',
    '}',
    '@Controller()',
    'export class RootController { @Get() home() {} }',
  ]);
  assert.deepEqual(brief(ps), [
    'http prefix cats id=CatsController @1',
    'http serve GET :id base=CatsController @3',
    'http serve POST base=CatsController @4',
    'http prefix id=RootController @6',
    'http serve GET base=RootController @7',
  ]);
});

test('ASP.NET: the controller route prefixes its actions, its tokens left for the class that serves them; those of an action take the class and method names, a rooted template stands alone', needsInstall, async () => {
  const ps = await pointsOf('Api/UsersController.cs', [
    '[Route("api/[controller]")]',
    'public class UsersController : ControllerBase {',
    '  [HttpGet("{id}")] public Task<User> GetAsync(int id) => null;',
    '  [HttpPost] public void Create() {}',
    '  [HttpGet("/health")] public void Health() {}',
    '  [HttpDelete("[action]/{id:int}")] public void RemoveAsync(int id) {}',
    '  [HttpGet(Routes.List)] public void List() {}',
    '}',
    'var g = app.MapGroup("/api/orders");',
    'g.MapGet("/{id}", (int id) => id);',
    'app.MapPost($"/api/{name}", () => 1);',
    'app.MapControllerRoute("default", "{controller=Home}/{action=Index}");',
  ]);
  assert.deepEqual(brief(ps), [
    'http prefix api/[controller] id=UsersController @1',
    'http serve GET {id} base=UsersController @3',
    'http serve POST base=UsersController @4',
    'http serve GET /health @5',
    'http serve DELETE Remove/{id:int} base=UsersController @6',
    'http serve GET <Routes.List> base=UsersController @7',
    'http prefix /api/orders id=g base=app @9',
    'http serve GET /{id} base=g @10',
    'http serve POST /api/{name} base=app @11',
    'http escape MapControllerRoute @12',
  ]);
});

test("ASP.NET: a bare verb attribute takes each [Route] of its action; one with a template or a name stands apart, and the [Route] then serves any method", needsInstall, async () => {
  const ps = await pointsOf('Api/OrdersController.cs', [
    '[Route("api/orders")]',
    'public class OrdersController : ControllerBase {',
    '  [HttpGet]',
    '  [Route("recent")]',
    '  public void Recent() {}',
    '  [Route("[action]/{id}"), HttpPut, HttpPatch] public void SaveAsync(int id) {}',
    '  [HttpPost, Route("a"), Route("/b")] public void Two() {}',
    '  [HttpGet("own")]',
    '  [Route("other")]',
    '  public void Apart() {}',
    '  [HttpGet(Name = "all")]',
    '  [Route("named")]',
    '  public void Named() {}',
    '  [Route("any")] public void Any() {}',
    '  [HttpDelete, Route(Routes.One)] public void Constant() {}',
    '}',
  ]);
  assert.deepEqual(brief(ps), [
    'http prefix api/orders id=OrdersController @1',
    'http serve GET recent base=OrdersController @3',
    'http serve PUT Save/{id} base=OrdersController @6',
    'http serve PATCH Save/{id} base=OrdersController @6',
    'http serve POST a base=OrdersController @7',
    'http serve POST /b @7',
    'http serve GET own base=OrdersController @8',
    'http serve * other base=OrdersController @9',
    'http serve GET base=OrdersController @11',
    'http serve * named base=OrdersController @12',
    'http serve * any base=OrdersController @14',
    'http serve DELETE <Routes.One> base=OrdersController @15',
  ]);
});

test('Spring: a class mapping prefixes method mappings; the method comes from the annotation or its method option', needsInstall, async () => {
  const ps = await pointsOf('src/main/java/a/UserApi.java', [
    '@RestController',
    '@RequestMapping("/api/users")',
    'class UserApi {',
    '  @GetMapping(value = "/{id}") User one() { return null; }',
    '  @PostMapping User add() { return null; }',
    '  @RequestMapping(path = {"/x", "/y"}, method = RequestMethod.PUT) void x() {}',
    '  @DeleteMapping("/" + ID) void del() {}',
    '}',
  ]);
  assert.deepEqual(brief(ps), [
    'http prefix /api/users id=UserApi @2',
    'http serve GET /{id} base=UserApi @4',
    'http serve POST base=UserApi @5',
    'http serve PUT /x base=UserApi @6',
    'http serve DELETE /{ID} base=UserApi @7',
  ]);
});

test('Kotlin: Spring mappings, JPA entities and raw SQL read as they do in Java, a class annotation the grammar parses as an expression included', needsInstall, async () => {
  assert.deepEqual(brief(await pointsOf('src/main/kotlin/a/UserApi.kt', [
    'package a',
    '@RestController',
    '@RequestMapping("/api/users")',
    'class UserApi(private val jdbcTemplate: JdbcTemplate) {',
    '  @GetMapping("/{id}") fun one(@PathVariable id: Long): User? = null',
    '  @PostMapping fun add() {}',
    '  @RequestMapping(path = ["/x", "/y"], method = [RequestMethod.PUT]) fun x() {}',
    '  @DeleteMapping("/${ID}/items") fun del() {}',
    '  fun raw() { jdbcTemplate.query("select 1", mapper) }',
    '}',
    '@Entity',
    '@Table(name = "app_users")',
    'class UserAccount',
    '@Entity class OrderLine',
  ])), [
    'http prefix /api/users id=UserApi @3',
    'http serve GET /{id} base=UserApi @5',
    'http serve POST base=UserApi @6',
    'http serve PUT /x base=UserApi @7',
    'http serve DELETE /{ID}/items base=UserApi @8',
    'table escape query @9',
    'table map user_account entity=UserAccount inferred @11',
    'table map app_users entity=UserAccount @12',
    'table map order_line entity=OrderLine inferred @14',
  ]);
});

test('FastAPI: a router prefix, decorated routes under it, and include_router mounting it under the app', needsInstall, async () => {
  const ps = await pointsOf('srv/users.py', [
    'app = FastAPI()',
    'router = APIRouter(prefix="/users")',
    '@router.get("/{user_id}")',
    'async def one(user_id: int): ...',
    '@app.post(f"/items/{item_id}")',
    'def item(item_id): ...',
    'app.include_router(router, prefix="/api")',
    '@cache.get("/nope")',
    'def other(): ...',
  ]);
  assert.deepEqual(brief(ps), [
    'http prefix id=app @1',
    'http prefix /users id=router mounted @2',
    'http serve GET /{user_id} base=router @3',
    'http serve POST /items/{item_id} base=app @5',
    'http mount /api base=app onto=router @7',
  ]);
});

test('Next.js: a route file serves its directory path with the methods it exports; a pages/api file serves any method', needsInstall, async () => {
  assert.deepEqual(brief(await pointsOf('web/src/app/api/(admin)/users/[id]/route.ts', [
    'export async function GET(req) {}',
    'export const POST = handler;',
    'export function helper() {}',
  ])), [
    'http serve GET /api/(admin)/users/[id] @1',
    'http serve POST /api/(admin)/users/[id] @2',
  ]);
  assert.deepEqual(brief(await pointsOf('web/pages/api/users/index.ts', [
    'export default function handler(req, res) {}',
  ])), ['http serve * /api/users @1']);
  assert.equal(await pointsOf('web/pages/about.tsx', ['export default function About() {}']), undefined);
});

test('Nuxt and SvelteKit: a server file serves its path, Nuxt with the method its name ends in, SvelteKit with the methods it exports', needsInstall, async () => {
  const one = async (path, lines) => brief(await pointsOf(path, lines));
  assert.deepEqual(await one('server/api/users/[id].get.ts', ['export default defineEventHandler(() => 1);']), ['http serve GET /api/users/[id] @1']);
  assert.deepEqual(await one('web/server/routes/health.ts', ['export default defineEventHandler(() => 1);']), ['http serve * /health @1']);
  assert.deepEqual(await one('server/api/index.post.js', ['export default defineEventHandler(() => 1);']), ['http serve POST /api @1']);
  // a SvelteKit rest parameter also matches no segment at all
  assert.deepEqual(await one('src/routes/api/(app)/[...rest]/+server.ts', [
    'export const GET = () => new Response();',
    'export async function fallback() {}',
  ]), ['http serve GET /api/(app)/[[...rest]] @1', 'http serve * /api/(app)/[[...rest]] @2']);
});

test('React Router: a route config serves each route path, nested ones under the paths of the routes and prefixes around them', needsInstall, async () => {
  const ps = await pointsOf('app/routes.ts', [
    'export default [',
    '  index("routes/home.tsx"),',
    '  route("products/:pid", "routes/product.tsx"),',
    '  ...prefix("admin", [route("users/:id", "routes/user.tsx", [index("routes/u.tsx")]), layout("routes/l.tsx", [route("x", "y.tsx")])]),',
    '];',
  ]);
  assert.deepEqual(brief(ps), [
    'http serve * @2',
    'http serve * products/:pid @3',
    'http serve * admin/users/:id @4',
    'http serve * admin/users/:id @4',
    'http serve * admin/x @4',
  ]);
  assert.equal(await pointsOf('src/lib/routes.ts', ['route("a", "b");', 'router.route("/c");']).then((p) => p && brief(p)), undefined);
});

test('RTK Query: fetchBaseQuery is the prefix of its API, an endpoint key is what its query returns', needsInstall, async () => {
  const ps = await pointsOf('web/api.ts', [
    'export const api = createApi({',
    "  baseQuery: fetchBaseQuery({ baseUrl: '/api' }),",
    '  endpoints: (builder) => ({',
    '    getPost: builder.query({ query: (id) => `post/${id}` }),',
    "    addPost: builder.mutation({ query: (body) => ({ url: 'posts', method: 'POST', body }) }),",
    '  }),',
    '});',
    "const baseQuery = fetchBaseQuery({ baseUrl: process.env.API });",
    'export const other = createApi({ baseQuery, endpoints: (b) => ({ x: b.query({ query: () => "/x" }) }) });',
    'export const more = api.injectEndpoints({ endpoints: (b) => ({ y: b.mutation({ query: () => { return { url: "/y", method: "DELETE" }; } }) }) });',
  ]);
  assert.deepEqual(brief(ps), [
    'http prefix /api id=api @2',
    'http call GET post/{id} base=api @4',
    'http call POST posts base=api @5',
    'http prefix $API id=baseQuery @8',
    'http prefix id=other base=baseQuery @9',
    'http call GET /x base=other @9',
    'http call DELETE /y base=api @10',
  ]);
});

test('generated clients: openapi-fetch calls by upper-case method under its client; generator path variables are inferred calls without their runtime base', needsInstall, async () => {
  const ps = await pointsOf('web/gen/api.ts', [
    'const client = createClient<paths>({ baseUrl: "https://api.example.com/v1" });',
    'const { data } = await client.GET("/blogposts/{post_id}", { params: { path: { post_id: "1" } } });',
    'await client.POST("/blogposts", { body });',
    'let localVarPath = `/pets/${this.configuration.encodeParam({ name: "petId", value: petId })}`;',
    'let url_ = this.baseUrl + "/api/Users/{id}";',
    'url_ = url_.replace("{id}", encodeURIComponent("" + id));',
    'const label = "/not/a/path";',
    'const other = createClient(ElizaService, transport);',
    'const localVarPath = `/pet/{petId}`.replace(`{${"petId"}}`, encodeURIComponent(String(petId)));',
  ]);
  assert.deepEqual(brief(ps), [
    'http prefix https://api.example.com/v1 id=client @1',
    'http call GET /blogposts/{post_id} base=client @2',
    'http call POST /blogposts base=client @3',
    'http call /pets/{this.configuration.encodeParam({ name: "petId", value: petId })} inferred @4',
    'http call /api/Users/{id} inferred @5',
    'rpc prefix ElizaService id=other @8',
    'http call /pet/{petId} inferred @9',
  ]);
});

test('events and hub calls: an emitted name and a listened one; a SignalR client invokes a public hub method by name, the hub sends to its clients', needsInstall, async () => {
  assert.deepEqual(brief(await pointsOf('web/chat.ts', [
    "socket.emit('chat:message', { text });",
    "socket.on('chat:message', (m) => {});",
    "button.addEventListener('click', f);",
    'connection.on("ReceiveMessage", (u, m) => {});',
    'await connection.invoke("SendMessage", user, msg);',
    'socket.emit(eventName);',
  ])), [
    'event emit chat:message @1',
    'event on chat:message @2',
    'event on ReceiveMessage @4',
    'rpc call SendMessage @5',
    // one only if the name leads to text, which the graph finds out
    'event emit key={"ref":"eventName"} maybe @6',
  ]);
  assert.deepEqual(brief(await pointsOf('Hubs/ChatHub.cs', [
    'public class ChatHub : Hub {',
    '  public async Task SendMessage(string user, string message) {',
    '    await Clients.All.SendAsync("ReceiveMessage", user, message);',
    '  }',
    '  private void Helper() {}',
    '  public string Name { get; set; }',
    '}',
  ])), [
    'rpc serve SendMessage inferred @2',
    'event emit ReceiveMessage @3',
  ]);
  assert.deepEqual(brief(await pointsOf('srv/events.py', [
    'sio.emit("joined", data)',
    '@sio.on("join")',
    'def join(sid, data): ...',
  ])), ['event emit joined @1', 'event on join @2']);
});

test('tRPC: a router is a prefix, each procedure key serves under it, a router key mounts another; a client call is keyed by its property path', needsInstall, async () => {
  assert.deepEqual(brief(await pointsOf('srv/routers/user.ts', [
    'export const userRouter = router({',
    '  get: publicProcedure.input(z.string()).query(({ input }) => db.find(input)),',
    '  rename: protectedProcedure.mutation(async () => {}),',
    '});',
  ])), ['rpc prefix id=userRouter @1', 'rpc serve get base=userRouter @2', 'rpc serve rename base=userRouter @3']);
  assert.deepEqual(brief(await pointsOf('srv/root.ts', [
    'export const appRouter = createTRPCRouter({ user: userRouter, health: publicProcedure.query(() => "ok") });',
    'const other = { user: userRouter };',
  ])), ['rpc prefix id=appRouter @1', 'rpc mount user base=appRouter onto=userRouter @1', 'rpc serve health base=appRouter @1']);
  assert.deepEqual(brief(await pointsOf('web/a.tsx', [
    'const q = trpc.user.get.useQuery("1");',
    'const m = api.user.rename.useMutation();',
    'await client.health.query();',
    'const res = await db.query("select 1");',
  ])), ['rpc call user/get inferred @1', 'rpc call user/rename inferred @2', 'rpc call health inferred @3']);
});

test('Connect: a client made for a service is a prefix named by the service, each method called on it a call under it', needsInstall, async () => {
  assert.deepEqual(brief(await pointsOf('web/eliza.ts', [
    "const transport = createConnectTransport({ baseUrl: '/api' });",
    'const client = createClient(ElizaService, transport);',
    'const legacy = createPromiseClient(gen.ElizaService, transport);',
    'await client.say({ sentence: "hi" });',
    'const db = createClient(supabaseUrl, supabaseKey);',
    'db.from("x");',
  ])), [
    'rpc prefix ElizaService id=client @2',
    'rpc prefix ElizaService id=legacy @3',
    'rpc call say base=client @4',
  ]);
});

test('Connect: a method called above the line that makes its client is still a call under it; with no client made, none is', needsInstall, async () => {
  assert.deepEqual(brief(await pointsOf('web/eliza.ts', [
    'export const say = () => client.say({ sentence: "hi" });',
    'const client = createClient(ElizaService, transport);',
  ])), ['rpc call say base=client @1', 'rpc prefix ElizaService id=client @2']);
  assert.deepEqual(await pointsOf('web/plain.ts', ['client.say({ sentence: "hi" });']), undefined);
});

test('GraphQL: an operation is keyed by its type and first root field; a resolver map or a resolver decorator serves that key', needsInstall, async () => {
  assert.deepEqual(brief(await pointsOf('web/q.ts', [
    'const GET_USER = gql`',
    '  query GetUser($id: ID!) {',
    '    me: user(id: $id) { name }',
    '  }',
    '`;',
    'const ADD = gql`mutation { addUser(name: "x") { id } }`;',
    'const F = gql`fragment U on User { id }`;',
  ])), ['rpc call Query.user @1', 'rpc call Mutation.addUser @6']);
  assert.deepEqual(brief(await pointsOf('srv/resolvers.ts', [
    'export const resolvers = {',
    '  Query: {',
    '    user: (_, { id }) => users.get(id),',
    '    users() { return []; },',
    '  },',
    '  Mutation: { addUser },',
    '};',
  ])), ['rpc serve Query.user @3', 'rpc serve Query.users @4', 'rpc serve Mutation.addUser @6']);
  assert.deepEqual(brief(await pointsOf('srv/user.resolver.ts', [
    '@Resolver(() => User)',
    'export class UserResolver {',
    '  @Query(() => User) user(@Args("id") id: string) {}',
    '  @Mutation(() => User) addUser() {}',
    '}',
    'class C { find(@Query() q) {} }',
  ])), ['rpc serve Query.user @3', 'rpc serve Mutation.addUser @4']);
});

test('ORM tables: a written table name is a fact for its entity, a name a convention gives is inferred', needsInstall, async () => {
  assert.deepEqual(brief(await pointsOf('Data/AppDb.cs', [
    'public class AppDb : DbContext {',
    '  public DbSet<User> Users { get; set; }',
    '  public DbSet<Models.Order> Orders => Set<Order>();',
    '  protected override void OnModelCreating(ModelBuilder b) {',
    '    b.Entity<Order>().ToTable("order_rows");',
    '  }',
    '}',
    '[Table("people")]',
    'public class Person {}',
  ])), [
    'table map Users entity=User inferred @2',
    'table map Orders entity=Order inferred @3',
    'table map order_rows entity=Order @5',
    'table map people entity=Person @8',
  ]);
  assert.deepEqual(brief(await pointsOf('src/main/java/a/UserAccount.java', [
    '@Entity',
    '@Table(name = "app_users")',
    'public class UserAccount {}',
    '@Entity(name = "Person")',
    'class PersonRecord {}',
    '@Entity class OrderLine {}',
  ])), [
    'table map user_account entity=UserAccount inferred @1',
    'table map app_users entity=UserAccount @2',
    'table map person entity=PersonRecord inferred @4',
    'table map order_line entity=OrderLine inferred @6',
  ]);
  assert.deepEqual(brief(await pointsOf('srv/models.py', [
    'class User(Base):',
    '    __tablename__ = "users"',
    'orders = Table("orders", metadata)',
  ])), ['table map users entity=User @2', 'table map orders @3']);
  assert.deepEqual(brief(await pointsOf('srv/entity.ts', [
    '@Entity("accounts") export class Account {}',
    '@Entity() export class Plain {}',
    'export const users = pgTable("users", { id: serial("id") });',
  ])), ['table map accounts entity=Account @1', 'table map users @3']);
  // EF writes every table again into each migration's snapshot: generated history, not code using it
  const snapshot = ['partial class AddUsers {', '  void BuildTargetModel(ModelBuilder b) {', '    b.Entity("User", b => { b.ToTable("Users"); });', '  }', '}'];
  assert.equal(await pointsOf('Data/Migrations/20200613_AddUsers.Designer.cs', snapshot), undefined);
  assert.equal(await pointsOf('Data/Migrations/AppDbModelSnapshot.cs', snapshot), undefined);
  assert.deepEqual(brief(await pointsOf('Data/AppDb.cs', snapshot)), ['table map Users @3']);
});

test('escapes: raw SQL leaves the table mappings and a mediator dispatch leaves the call graph — named so coverage cannot claim an absence', needsInstall, async () => {
  assert.deepEqual(brief(await pointsOf('Data/Reports.cs', [
    'public class Reports {',
    '  public void Run() {',
    '    db.Users.FromSqlRaw("SELECT * FROM users");',
    '    db.Database.ExecuteSqlInterpolated($"DELETE FROM logs");',
    '    _connection.QueryAsync<User>("SELECT 1");',
    '    cmd.ExecuteNonQuery();',
    '    _mediator.Send(new GetUser(id));',
    '    handler.Execute();',
    '  }',
    '}',
  ])), [
    'table escape FromSqlRaw @3',
    'table escape ExecuteSqlInterpolated @4',
    'table escape QueryAsync @5',
    'table escape ExecuteNonQuery @6',
    'rpc escape Send @7',
  ]);
  assert.deepEqual(brief(await pointsOf('src/main/java/a/Repo.java', [
    'class Repo {',
    '  void run() {',
    '    jdbcTemplate.query("select * from t", mapper);',
    '    this.jdbc.update("update t set x = 1");',
    '    em.createNativeQuery("select 1");',
    '    em.createQuery("from User");',
    '  }',
    '}',
  ])), [
    'table escape query @3',
    'table escape update @4',
    'table escape createNativeQuery @5',
  ]);
  assert.deepEqual(brief(await pointsOf('srv/report.py', [
    'session.execute(text("SELECT 1"))',
    'cursor.execute("UPDATE t SET x = 1")',
    'User.objects.raw("SELECT * FROM users")',
    'queue.execute(job)',
  ])), [
    'table escape text @1',
    'table escape execute @2',
    'table escape raw @3',
  ]);
  assert.deepEqual(brief(await pointsOf('srv/report.ts', [
    'await prisma.$queryRaw`SELECT 1`;',
    "await knex.raw('select 1');",
    "await sequelize.query('SELECT 1');",
    'await db.execute(sql`select 1`);',
    "await dataSource.query('SELECT 1');",
    'String.raw`a\\b`;',
  ])), [
    'table escape $queryRaw @1',
    'table escape raw @2',
    'table escape query @3',
    'table escape sql @4',
    'table escape query @5',
  ]);
});

test('TanStack Query: a query key array is the key, segment by segment; invalidating reaches every key under its own unless exact', needsInstall, async () => {
  assert.deepEqual(brief(await pointsOf('web/todos.tsx', [
    "const { data } = useQuery({ queryKey: ['todos'], queryFn });",
    "useSuspenseQuery({ queryKey: ['todo', id], queryFn: () => get(id) });",
    "queryClient.setQueryData(['todo', { id: 5 }], data);",
    "queryClient.invalidateQueries({ queryKey: ['todos'] });",
    "await qc.invalidateQueries({ queryKey: ['todos'], exact: true });",
    'queryClient.invalidateQueries();',
    'useQuery({ queryKey: todoKeys.all });',
  ])), [
    'state read query/todos @1',
    'state read query key={"list":[{"text":"todo"},{"ref":"id"}]} @2',
    'state write query/todo/{{id}} @3',
    'state write query/todos match=prefix @4',
    'state write query/todos @5',
    'state write query match=prefix @6',
    'state read query key={"ref":"todoKeys.all"} @7',
  ]);
});

test('RTK Query tags: each tag an endpoint provides is read, each it invalidates written; a tag type alone reaches every id of it', needsInstall, async () => {
  assert.deepEqual(brief(await pointsOf('web/api.ts', [
    'export const api = createApi({',
    '  endpoints: (b) => ({',
    "    getPosts: b.query({ query: () => 'posts', providesTags: ['Post'] }),",
    "    getPost: b.query({ query: (id) => `post/${id}`, providesTags: (r, e, id) => [{ type: 'Post', id }] }),",
    "    addPost: b.mutation({ query: (body) => ({ url: 'posts', method: 'POST', body }), invalidatesTags: ['Post', 'Feed'] }),",
    "    editPost: b.mutation({ query: (p) => ({ url: 'posts', method: 'PUT' }), invalidatesTags: (r, e, arg) => [{ type: 'Post', id: arg.id }, { type: 'Post', id: 'LIST' }] }),",
    '    other: b.query({ query: () => "x", providesTags: (r) => (r ? r.map(f) : []) }),',
    '  }),',
    '});',
  ]).then((ps) => ps.filter((p) => p.kind === 'state'))), [
    'state read tag/Post @3',
    'state read tag/Post/{id} @4',
    'state write tag/Post match=prefix @5',
    'state write tag/Feed match=prefix @5',
    'state write tag/Post/{arg.id} @6',
    'state write tag/Post/LIST @6',
    'state read tag/<?> @7',
  ]);
});

test('Redux and NgRx action types: the cases, reducers and effects handling one and the dispatches sending it keep the creator they name', needsInstall, async () => {
  assert.deepEqual(brief(await pointsOf('web/users.ts', [
    "export const fetchUserById = createAsyncThunk('users/fetchById', async (id) => get(id));",
    "export const added = createAction('todos/added');",
    'builder.addCase(fetchUserById.fulfilled, (s, a) => {});',
    "builder.addCase('todos/removed', f);",
    'dispatch(fetchUserById(1));',
    'store.dispatch(added());',
    "dispatch({ type: 'todos/cleared' });",
    'dispatch(action);',
    "dispatch(moved({ id: 'a', to: 'b' }));",
    "dispatch(send('todos', { id: 'a' }));",
  ])), [
    'state write action/users/fetchById match=prefix @1',
    'state read action key={"ref":"fetchUserById.fulfilled"} @3',
    'state read action/todos/removed @4',
    'state write action key={"call":"fetchUserById"} match=prefix @5',
    'state write action key={"call":"added"} match=prefix @6',
    'state write action/todos/cleared @7',
    'state write action key={"ref":"action"} match=prefix @8',
    'state write action key={"call":"moved"} match=prefix @9',
    'state write action key={"call":"send","args":[{"text":"todos"}]} match=prefix @10',
  ]);
  assert.deepEqual(brief(await pointsOf('web/users.effects.ts', [
    "export const loadUsers = createAction('[Users Page] Load');",
    "import { on } from '@ngrx/store'; export const reducer = createReducer(initial, on(loadUsers, (s) => ({ ...s, loading: true })));",
    'load$ = createEffect(() => this.actions$.pipe(ofType(loadUsers), switchMap(() => api.get())));',
    'this.store.dispatch(loadUsers());',
    "ofType('[Users API] Loaded');",
  ])), [
    'state read action key={"ref":"loadUsers"} @2',
    'state read action key={"ref":"loadUsers"} @3',
    'state write action key={"call":"loadUsers"} match=prefix @4',
    'state read action/[Users API] Loaded @5',
  ]);
});

test('options made elsewhere are followed for their key: given whole, spread, or by a name where the hook takes no document so', needsInstall, async () => {
  assert.deepEqual(brief(await pointsOf('web/todos.ts', [
    "import { useQuery } from '@tanstack/react-query';",
    'useQuery(todoOptions(id));',
    'useQuery({ ...todoOptions(id), retry: 1 });',
    'useQuery({ ...todoOptions(id), ...more });',
    'useQuery(shared);',
    'client.prefetchQuery(shared);',
    'useQuery({ retry: 1 });',
  ])), [
    'state read query key={"call":"todoOptions","args":[{"ref":"id"}]} @2',
    'state read query key={"call":"todoOptions","args":[{"ref":"id"}]} @3',
    'state read query key={"obj":{},"with":[{"call":"todoOptions","args":[{"ref":"id"}]},{"ref":"more"}]} @4',
    'state read query key={"ref":"shared"} @5',
    'state write query key={"ref":"shared"} @6',
  ]);
});

test('store paths: a slice or feature owns every path under its name, a selector reads the path its function returns', needsInstall, async () => {
  assert.deepEqual(brief(await pointsOf('web/store.ts', [
    "export const todosSlice = createSlice({ name: 'todos', initialState, reducers: {} });",
    'export const selectDone = (state) => state.todos.items.filter((t) => t.done);',
    'const items = useSelector((s) => s.todos.items);',
    'const n = useAppSelector((s) => s?.todos?.count);',
    'useSelector(selectDone);',
    "export const usersFeature = createFeature({ name: 'users', reducer });",
    "StoreModule.forFeature('cart', cartReducer);",
    "const selectUsers = createFeatureSelector('users');",
    'this.store.select((s) => s.users.list);',
    'const all = useSelector(({ todos }) => todos);',
  ])), [
    'state write store/todos match=prefix @1',
    'state read store/todos/items inferred @2',
    'state read store/todos/items @3',
    'state read store/todos/count @4',
    'state write store/users match=prefix @6',
    'state write store/cart match=prefix @7',
    'state read store/users @8',
    'state read store/users/list @9',
  ]);
});

test('GraphQL client caches: a query hook reads the document it names, a cache write writes it — matched by the name, so inferred', needsInstall, async () => {
  assert.deepEqual(brief(await pointsOf('web/todos.tsx', [
    'const { data } = useQuery(GET_TODOS);',
    'const [run] = useLazyQuery(queries.GET_USER, { variables });',
    'cache.writeQuery({ query: GET_TODOS, data });',
    'client.cache.updateQuery({ query: GET_TODOS }, (d) => d);',
    'const [r] = useQuery({ query: TodosDoc });',
    "useQuery({ queryKey: ['todos'] });",
    'useQuery(gql`query { todos { id } }`);',
  ])), [
    'state read document/GET_TODOS inferred @1',
    'state read document/GET_USER inferred @2',
    'state write document/GET_TODOS inferred @3',
    'state write document/GET_TODOS inferred @4',
    'state read document/TodosDoc inferred @5',
    'state read query/todos @6',
    'rpc call Query.todos @7',
  ]);
});

test('Express: an app or router is a prefix, a handler route serves under it, `use` mounts a router', needsInstall, async () => {
  const ps = await pointsOf('srv/app.js', [
    'const app = express();',
    'const users = express.Router({ mergeParams: true });',
    "users.get('/:id', (req, res) => res.send());",
    "app.post('/login', auth, async function (req, res) {});",
    "app.use('/users', users);",
    'app.use(express.json());',
    "app.all('*', notFound);",
  ]);
  assert.deepEqual(brief(ps), [
    'http prefix id=app @1',
    'http prefix id=users mounted @2',
    'http serve GET /:id base=users @3',
    'http serve POST /login base=app @4',
    'http mount /users base=app onto=users @5',
    'http serve * * base=app @7',
  ]);
});

test('an arrow function of one bare parameter is an argument like any other, not a named one', needsInstall, async () => {
  assert.deepEqual(brief(await pointsOf('web/a.ts', [
    'builder.addCase(load, state => state);',
    'const items = useSelector(state => state.todos.items);',
  ])), ['state read action key={"ref":"load"} @1', 'state read store/todos/items @2']);
});

test('a variable of a loop known to hold an id and nothing more is no URL', needsInstall, async () => {
  const text = 'export class Queue { clear() { const ids = this.items().map((i) => i.id); ids.forEach((id) => this.storage.delete(id)); } }\n';
  const { facts } = await extractFacts([{ path: 'store.ts', text }], { grammars: await openGrammars(), forGraph: true });
  assert.deepEqual(facts[0].points ?? [], []);
});
