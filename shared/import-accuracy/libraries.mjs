/**
 * The state libraries whose own keys code-map's rules are held to. They are installed here for the tests
 * alone; the plugin has none of them.
 */

/**
 * Load one of the libraries.
 * @param {string} name a package, or an entry of one
 * @returns {Promise<object>} its exports
 * @throws {Error} naming the command to run when it is not installed
 */
export async function loadLibrary(name) {
  // Angular's classes in the NgRx packages ask for a compiler as they load. The functions that make keys
  // use none of those classes, so an empty compiler lets the packages load as they are.
  if (name.startsWith('@ngrx/')) globalThis.ng ??= { ɵcompilerFacade: new Proxy({}, { get: () => () => undefined }) };
  try { return await import(name); } catch (e) {
    if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e;
    throw new Error(`${name} is missing: run (cd shared/import-accuracy && npm ci --ignore-scripts)`, { cause: e });
  }
}
