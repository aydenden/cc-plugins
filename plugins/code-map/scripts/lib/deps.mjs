/**
 * Rules a plugin's package.json and package-lock.json must keep so Claude Code's automatic
 * dependency install (`npm ci --ignore-scripts` on install and update) takes them. A broken rule
 * makes that install skip silently, so the rules are checked by test rather than remembered.
 * Pure: callers pass the parsed JSON.
 */

const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const REGISTRY = 'https://registry.npmjs.org/';

/**
 * Every rule the pair breaks, as one sentence each.
 * @param {{dependencies?: Record<string, string>, overrides?: object}} pkg parsed package.json
 * @param {{lockfileVersion?: number, packages?: Record<string, {version?: string, resolved?: string, integrity?: string, dependencies?: Record<string, string>}>}} lock parsed package-lock.json
 * @returns {string[]} empty when the pair is fine
 */
export function lockProblems(pkg, lock) {
  const problems = [];
  const deps = pkg.dependencies ?? {};
  if (pkg.overrides) problems.push('package.json has overrides; the automatic install skips a plugin that uses them');
  if (lock.lockfileVersion !== 3) problems.push(`lockfileVersion is ${lock.lockfileVersion}, the automatic install needs 3`);
  for (const [name, spec] of Object.entries(deps)) {
    if (!EXACT.test(spec)) problems.push(`${name}: "${spec}" is not an exact registry version`);
  }
  const root = lock.packages?.[''] ?? {};
  const rootDeps = root.dependencies ?? {};
  for (const name of new Set([...Object.keys(deps), ...Object.keys(rootDeps)])) {
    if (deps[name] !== rootDeps[name]) problems.push(`${name}: package.json says "${deps[name]}" but the lockfile root says "${rootDeps[name]}"`);
  }
  for (const [key, entry] of Object.entries(lock.packages ?? {})) {
    if (key === '') continue;
    const name = key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
    if (!entry.integrity) problems.push(`${name}: locked without an integrity hash`);
    if (!entry.resolved?.startsWith(REGISTRY)) problems.push(`${name}: resolved outside the npm registry (${entry.resolved})`);
    if (key === `node_modules/${name}` && deps[name] && entry.version !== deps[name]) {
      problems.push(`${name}: locked at ${entry.version} but package.json asks for ${deps[name]}`);
    }
  }
  return problems;
}
