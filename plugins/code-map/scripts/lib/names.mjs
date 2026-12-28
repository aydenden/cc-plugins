/**
 * Where names are declared: the one place that follows a name through imports and the modules between.
 * Pure: the caller says which files a specifier reaches.
 */

/**
 * Where a name written in a JavaScript or TypeScript file is declared, through its import and the
 * modules that pass it on. Members written after it are kept: `Tokens.Repo` is `Repo` of `Tokens`.
 * @param {import('./facts.mjs').Fact[]} facts
 * @param {(fact: import('./facts.mjs').Fact, spec: string) => string[]} filesOf the files a specifier written in a file reaches
 * @returns {(file: string, ref: string) => {file: string, name: string}|{outside: true}|null} outside for
 *   a name of a package; null when the file does not say
 */
export function declarationFinder(facts, filesOf) {
  const byPath = new Map(facts.filter((f) => f.lang === 'js').map((f) => [f.path, f]));
  const names = new Map();
  const declares = (f, name) => {
    if (!names.has(f)) names.set(f, new Set(f.defs.map((d) => d.name)));
    return names.get(f).has(name);
  };
  const exported = (file, name, seen) => {
    const f = byPath.get(file);
    const id = `${file}\0${name}`;
    if (!f || seen.has(id)) return null;
    seen.add(id);
    if (name === 'default' && f.di?.values?.default) return local(file, f.di.values.default.ref, seen);
    const passed = f.exports.filter((e) => e.name === name);
    for (const e of passed.filter((x) => x.from && x.orig !== '*')) for (const to of filesOf(f, e.from)) { const at = exported(to, e.orig ?? name, seen); if (at) return at; }
    const own = passed.find((e) => !e.from);
    if (own || declares(f, name)) return local(file, own?.orig ?? name, seen);
    for (const e of f.exports) if (e.name === '*' && e.from) for (const to of filesOf(f, e.from)) { const at = exported(to, name, seen); if (at) return at; }
    return null;
  };
  const local = (file, ref, seen = new Set()) => {
    const f = byPath.get(file);
    const [head, ...rest] = ref.split('.');
    const spec = f && Object.hasOwn(f.binds, head) ? f.binds[head] : undefined;
    if (spec === undefined) return f && declares(f, head) ? { file, name: ref } : null;
    const files = filesOf(f, spec);
    if (!files.length) return spec.startsWith('.') ? null : { outside: true };
    const orig = f.renames?.[head] ?? head;
    const name = orig === '*' ? rest.shift() : orig;
    for (const to of name ? files : []) {
      const at = exported(to, name, seen);
      if (at) return 'outside' in at ? at : { file: at.file, name: [at.name, ...rest].join('.') };
    }
    return null;
  };
  return (file, ref) => local(file, ref);
}
