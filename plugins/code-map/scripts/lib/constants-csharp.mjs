/**
 * The string constants of C# files, which routes and table names of other files are written with. A name
 * in another file is no text where it is read, so it is spelled out once every file was.
 */

/** @typedef {import('./link.mjs').Part} Part */

const DECLARES = /\b(?:const|static\s+readonly)\s+string\b/;
/** A constant is kept when its value or its name says it may be part of a URL: a program has many others. */
const OF_ROUTES = /route|prefix|path|ur[li]|endpoint|api|version|area|table|schema/i;
const LONGEST = 200;
const CLASSES = new Set(['class_declaration', 'struct_declaration', 'record_declaration', 'interface_declaration']);

/**
 * @param {import('web-tree-sitter').Node} root
 * @param {string} text the file's
 * @param {(value: import('web-tree-sitter').Node) => Part[]|null} partsOf
 * @returns {Array<[string, Part[]]>} by `Class.NAME`, the innermost class around it
 */
export function constantsOf(root, text, partsOf) {
  if (!DECLARES.test(text)) return [];
  return root.descendantsOfType('field_declaration').flatMap((f) => {
    if (!DECLARES.test(f.text)) return [];
    let cls = f.parent;
    while (cls && !CLASSES.has(cls.type)) cls = cls.parent;
    const at = cls?.childForFieldName('name')?.text;
    return f.descendantsOfType('variable_declarator').flatMap((d) => {
      const name = `${at}.${(d.childForFieldName('name') ?? d.namedChildren[0]).text}`;
      const value = d.namedChildren.at(-1);
      if (!at || d.namedChildCount < 2 || value.text.length > LONGEST || !(OF_ROUTES.test(name) || value.text.includes('/'))) return [];
      const parts = partsOf(value.type === 'equals_value_clause' ? value.namedChildren[0] : value);
      return parts ? [[name, parts]] : [];
    });
  });
}

/**
 * The points of C# files with the constants they name spelled out; what names none is left as it was.
 * @param {import('./facts.mjs').Fact[]} facts
 * @param {(file: string, ref: string) => {file: string, name: string, files?: string[]}|null} typeOf what a type name written in a file means
 * @returns {import('./facts.mjs').Fact[]}
 */
export function withConstants(facts, typeOf) {
  const constants = new Map(facts.filter((f) => f.constants).map((f) => [f.path, f.constants]));
  if (!constants.size) return facts;

  /** The text of a name written in a file, within a class where it is a constant's own; null for no constant. */
  const textOf = (file, name, cls, seen = new Set()) => {
    const at = name.lastIndexOf('.');
    const type = at < 0 ? null : typeOf(file, name.slice(0, at));
    const own = `${at < 0 ? cls : type?.name}.${name.slice(at + 1)}`;
    const files = at < 0 ? [file] : type?.files ?? (type ? [type.file] : []);
    const found = files.find((f) => constants.get(f) && Object.hasOwn(constants.get(f), own));
    const id = `${found}\0${own}`;
    if (!found || seen.has(id)) return null;
    seen.add(id);
    const texts = constants.get(found)[own].map((p) => ('lit' in p ? p.lit : textOf(found, p.name ?? p.param ?? '', own.split('.')[0], seen)));
    seen.delete(id);
    return texts.includes(null) ? null : texts.join('');
  };

  const spelled = (file, p) => {
    if (!p.parts.some((x) => x.ref === 'const' || x.param)) return p;
    let changed = false;
    const parts = p.parts.map((x) => {
      const text = 'lit' in x ? null : textOf(file, x.name ?? x.param ?? '', p.base ?? p.id);
      if (text === null) return x;
      changed = true;
      return { lit: text };
    });
    if (!changed) return p;
    const { base, ...rest } = p;
    // a template starting at the root takes no prefix, whether it says so itself or by a constant
    const rooted = p.rule === 'aspnet-action' && /^~?\//.test(parts[0].lit ?? '');
    return { ...rest, ...(base && !rooted && { base }), parts };
  };
  return facts.map((f) => (f.lang === 'cs' && f.points ? { ...f, points: f.points.map((p) => spelled(f.path, p)) } : f));
}
