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
  p.kind, p.role, p.method, spell(p.parts),
  p.id && `id=${p.id}`, p.base && `base=${p.base}`, p.onto && `onto=${p.onto}`, p.mounted && 'mounted',
  p.entity && `entity=${p.entity}`, p.match && `match=${p.match}`, p.conf !== 'fact' && p.conf, `@${p.line}`,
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
    'http call DELETE /api/users/{id} @2',
    'http call GET <url> @3',
    'http call GET $VITE_API/me/x @4',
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
    'http call GET /g @10',
    'http call DELETE /h/{id} base=this.http @11',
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

test('ASP.NET: the controller route prefixes its actions, tokens take the class and method names, a rooted template stands alone', needsInstall, async () => {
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
    'http prefix api/Users id=UsersController @1',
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
