/**
 * Where names are declared: the one place that follows a name through imports and the modules between.
 * Pure: the caller says which files a specifier reaches.
 */

/**
 * Where a name written in a JavaScript or TypeScript file is declared, through its import and the
 * modules that pass it on. Members written after it are kept: `Tokens.Repo` is `Repo` of `Tokens`.
 * @param {import('./facts.mjs').Fact[]} facts
 * @param {(fact: import('./facts.mjs').Fact, spec: string) => string[]} filesOf the files a specifier written in a file reaches
 * @returns {(file: string, ref: string) => {file: string, name: string}|{outside: true, name: string, from: string}|null} outside for
 *   a name of a package, `name` the package's own and `from` as it is imported; null when the file does not say
 */
export function declarationFinder(facts, filesOf) {
  const byPath = new Map(facts.filter((f) => f.lang === 'js').map((f) => [f.path, f]));
  const names = new Map();
  const declares = (f, name) => {
    if (!names.has(f)) names.set(f, new Set([...f.defs.map((d) => d.name), ...Object.keys(f.values ?? {})])); // a name taken out of another value is only among the values
    return names.get(f).has(name);
  };
  /** `names` is the exported name and the members after it; none when a whole module is meant, which no file declares. */
  const exported = (file, names, seen) => {
    const f = byPath.get(file);
    const [name, ...rest] = names;
    const id = `${file}\0${names.join('.')}`;
    if (!f || !name || seen.has(id)) return null;
    seen.add(id);
    const through = (spec, asked) => { for (const to of filesOf(f, spec)) { const at = exported(to, asked, seen); if (at) return at; } return null; };
    const here = (ref) => local(file, [ref, ...rest].join('.'), seen);
    if (name === 'default' && f.values?.default?.ref) return here(f.values.default.ref);
    if (name === 'default' && f.values?.default) return { file, name: names.join('.') };
    const passed = f.exports.filter((e) => e.name === name);
    for (const e of passed) if (e.from) { const at = through(e.from, e.orig === '*' ? rest : [e.orig ?? name, ...rest]); if (at) return at; }
    const own = passed.find((e) => !e.from);
    if (own || declares(f, name)) return here(own?.orig ?? name);
    for (const e of f.exports) if (e.name === '*' && e.from) { const at = through(e.from, names); if (at) return at; }
    return null;
  };
  const local = (file, ref, seen = new Set()) => {
    const f = byPath.get(file);
    const [head, ...rest] = ref.split('.');
    const spec = f && Object.hasOwn(f.binds, head) ? f.binds[head] : undefined;
    if (spec === undefined) return f && declares(f, head) ? { file, name: ref } : null;
    const files = filesOf(f, spec);
    const orig = f.renames?.[head] ?? head;
    if (!files.length) return spec.startsWith('.') ? null : { outside: true, name: (orig === '*' ? rest : [orig, ...rest]).join('.'), from: spec };
    for (const to of files) {
      const at = exported(to, orig === '*' ? rest : [orig, ...rest], seen);
      if (at) return at;
    }
    return null;
  };
  return (file, ref) => local(file, ref);
}
