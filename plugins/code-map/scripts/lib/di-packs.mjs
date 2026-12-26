/**
 * Dependency injection patterns — what each framework writes to ask for a type and to register the
 * class behind it, as data. injections.mjs reads the syntax by these rows; di.mjs joins the two.
 *
 * A row:
 * - `grammar` the grammar whose files it reads
 * - `stereotypes` annotations that register the class they mark and have its constructor injected
 * - `registers` annotations that register the class but fill its constructor from settings
 * - `inject` annotations that ask for the type of the field, constructor or method they mark
 * - `setting` annotations whose value is a setting, not a class
 * - `factory` annotations of a method that registers what it returns and is handed its parameters
 * - `allFields`, `finalFields` annotations that generate a constructor of every field, or of the
 *   fields left to fill: the final ones and those marked by `required`
 * - `wrappers` generic types that stand for their last type argument
 * - `tests` regex on a file's path: sources the rest of the repo is built without
 */
export const DI_PACKS = [
  {
    framework: 'spring',
    grammar: 'java',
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
];

/**
 * The row that reads a grammar's files.
 * @param {string|null} grammar
 * @returns {typeof DI_PACKS[number]|undefined}
 */
export const diPackOf = (grammar) => DI_PACKS.find((p) => p.grammar === grammar);
