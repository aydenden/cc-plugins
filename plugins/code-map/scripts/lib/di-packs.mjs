/**
 * Dependency injection patterns — what each framework writes to ask for a type and to register the
 * class behind it, as data. injections.mjs reads the syntax by these rows; di.mjs joins the two.
 *
 * A row:
 * - `grammars` the grammars whose files it reads
 * - `stereotypes` annotations that register the class they mark and have its constructor injected
 * - `registers` annotations that register the class but fill its constructor from settings
 * - `inject` annotations that ask for the type of the field, constructor or method they mark
 * - `setting` annotations whose value is a setting, not a class
 * - `factory` annotations of a method that registers what it returns and is handed its parameters
 * - `allFields`, `finalFields` annotations that generate a constructor of every field, or of the
 *   fields left to fill: the final ones and those marked by `required`
 * - `wrappers` generic types that stand for their last type argument
 * - `tests` regex on a file's path: sources the rest of the repo is built without
 *
 * A framework that registers by calls has these instead of the annotations that register:
 * - `activated`, `activatedName` attributes, and a pattern of class names, of what the framework
 *   makes by itself and so injects without a registration
 * - `register`, `describe` methods registering a class for a type; the second on `ServiceDescriptor`
 * - `registerItself` methods whose one type argument is both the type and the class
 * - `locate` methods that ask for their type argument; `create` ones that make it
 * - `endpoint` methods whose handler is handed its parameters
 *
 * One that registers by objects, `{provide: TOKEN, useClass: T}`:
 * - `provides` the keys that say what is behind the token
 * - `passive` decorators beside an injected parameter that do not name its token
 * - `locators` types whose methods `locate` ask for the token they are given
 */
export const DI_PACKS = [
  {
    framework: 'spring',
    grammars: ['java'],
    stereotypes: ['Component', 'Service', 'Repository', 'Controller', 'RestController', 'Configuration', 'ControllerAdvice', 'RestControllerAdvice', 'SpringBootApplication', 'Named'],
    registers: ['ConfigurationProperties'],
    inject: ['Autowired', 'Inject', 'Resource'],
    setting: ['Value'],
    factory: ['Bean'],
    allFields: ['AllArgsConstructor'],
    finalFields: ['RequiredArgsConstructor', 'Data'],
    required: ['NonNull'],
    wrappers: ['List', 'Set', 'Collection', 'Map', 'Optional', 'ObjectProvider', 'Provider', 'ObjectFactory', 'Stream'],
    // the source sets of Maven and Gradle
    tests: /(^|\/)src\/(test|testFixtures|integrationTest)\//,
  },
  {
    framework: 'aspnet',
    grammars: ['c_sharp'],
    activated: ['ApiController'],
    activatedName: /Controller$/,
    inject: ['FromServices', 'FromKeyedServices'],
    register: /^(Try)?Add(Keyed)?(Scoped|Transient|Singleton)$/,
    describe: /^((Keyed)?(Scoped|Transient|Singleton)|Describe(Keyed)?)$/,
    registerItself: /^Add(HostedService|HttpClient|\w*DbContext(Pool)?)$/,
    locate: /^Get(Required)?(Keyed)?Services?$/,
    create: ['CreateInstance', 'GetServiceOrCreateInstance'],
    endpoint: /^Map(Get|Post|Put|Patch|Delete|Methods)?$/,
    wrappers: ['IEnumerable', 'Lazy', 'Func', 'IReadOnlyList', 'IReadOnlyCollection'],
    // a project of tests by the name of its folder, or a folder of them
    tests: /(^|\/)([Tt]ests?|\w[\w.-]*Tests?)\//,
  },
  {
    framework: 'nest',
    grammars: ['typescript', 'tsx', 'javascript'],
    provides: ['useClass', 'useExisting', 'useFactory', 'useValue'],
    passive: ['Optional', 'Self', 'SkipSelf', 'Host'],
    locators: ['ModuleRef', 'INestApplication', 'INestApplicationContext', 'NestExpressApplication', 'NestFastifyApplication'],
    locate: ['get', 'resolve', 'create'],
    tests: /[.-](spec|test|e2e-spec|mock)\.[cm]?[jt]sx?$|(^|\/)(tests?|__tests__|__mocks__|e2e)\//,
  },
];

/**
 * The row that reads a grammar's files.
 * @param {string|null} grammar
 * @returns {typeof DI_PACKS[number]|undefined}
 */
export const diPackOf = (grammar) => DI_PACKS.find((p) => p.grammars.includes(grammar));
