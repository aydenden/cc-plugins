/**
 * Facts from one tree-sitter syntax tree, with no query written per language.
 *
 * tree-sitter grammars name their nodes by shared conventions — `import_statement`,
 * `using_directive`, `preproc_include`, a `name` field on every declaration, `*identifier` leaves —
 * so one walk reads every grammar. What no convention reveals sits in the small tables below.
 * Pure: it reads nodes and nothing else.
 */

// --- Conventions ---

// a node that is a whole import: `import …`, `#include`, `using …`, `use …`, `require_once …`
const IMPORT = /^(import|include|using|use|require|load|extern_crate|pp_include)(_[a-z_]+)?$|_(import|include|using|use|require)(_(statement|declaration|directive|expression|header|clause|lib))?$|^(import|include|using|use)_(statement|declaration|directive|header|from_statement|expression)$/;
// pieces inside an import, never an import of their own
const IMPORT_PART = /(specifier|clause|list|alias|wildcard|path|selectors|group|attribute|imports|_spec)$|^imported$/;
const CALL = /call|command|invocation/;
const STRING = /string|interpreted_string_literal|raw_string_literal|system_lib_string/;
const STRING_CONTENT = /^(string_content|string_fragment|string_value|content|quoted_content|string_text|escape_sequence)$/;
const PATHY = /identifier|name|path|scoped|qualified|dotted|module|package|namespace|fqn|alias$|constant|atom/;
const TYPE_DEF = /^(class|interface|struct|enum|trait|protocol|record|union|object|type_alias|typealias|type|alias|annotation_type|abstract_class|delegate)_(declaration|definition|item|specifier|spec|statement)$|^(class|struct|enum|interface|trait|protocol|object|type_alias|typealias)$/;
const FN_DEF = /^(function|method|func|fun|procedure|subroutine|macro|preproc_function|generator_function)_(declaration|definition|item|statement|signature|signature_item|def)$|^(method|function|singleton_method|fn)$/;
// a declaration of values; each name it declares is a variable unless its declarator is a function's
const VAR_DECL = /^(assignment|var_spec|const_spec|property_declaration|declaration|const_item|static_item|preproc_def)$/;
const MODULE = /(^|_)(namespace|package|module)_(declaration|clause|definition|statement|header|directive)$/;
const REF = /identifier$/;
// once inside one of these, a declaration is no longer the file's own top-level name
const BODY = /block|body|function|method|lambda|arrow|closure|class|struct|impl|object|statement_list|compound|local_declaration/;

// --- Tables: what no naming convention reveals ---

/** Node types read by a rule of their own. */
const SPECIAL = {
  // `mod x;` loads x.rs; an inline `mod x { … }` does not
  mod_item: (n) => (n.childForFieldName('body') ? [] : [`mod:${n.childForFieldName('name')?.text}`]),
};

/** Metadata a framework component object carries, by property name, inside these decorator calls. */
const COMPONENT_PROPS = { templateUrl: 'import', styleUrl: 'import', styleUrls: 'import', selector: 'tag', template: 'embed:angular' };
const COMPONENT_DECORATORS = new Set(['Component']);

/** Elements a framework renders itself; a template using them reaches no component file. */
const BUILTIN_TAGS = new Set(['ng-container', 'ng-template', 'ng-content', 'Transition', 'TransitionGroup', 'KeepAlive', 'Teleport', 'Suspense', 'Component', 'Slot']);

/** `<script lang="…">` values, by the grammar that reads them; a script without one is JavaScript. */
const SCRIPT_LANGS = { ts: 'typescript', typescript: 'typescript', tsx: 'tsx', js: 'javascript', jsx: 'javascript', javascript: 'javascript' };

/** Injection language names that differ from the grammar's. */
const LANG_ALIAS = { js: 'javascript', ts: 'typescript', jsx: 'javascript', 'c#': 'c_sharp', csharp: 'c_sharp' };

// --- Classifying node types ---

const K = {
  EXPORT: 1, SPECIAL: 2, FUTURE: 4, IMPORT: 8, CALL: 16, MODULE: 32, TYPE_DEF: 64, FN_DEF: 128,
  VAR_DECL: 256, DECLARATOR: 512, REF: 1024, BODY: 2048, STRING: 4096,
};

// a grammar has a few hundred node types and a file has many thousand nodes, so each type is
// classified once
const kinds = new Map();
function kindOf(t) {
  let k = kinds.get(t);
  if (k !== undefined) return k;
  k = 0;
  if (/^export/.test(t)) k |= K.EXPORT;
  if (Object.hasOwn(SPECIAL, t)) k |= K.SPECIAL;
  if (/^future_/.test(t)) k |= K.FUTURE;
  if (IMPORT.test(t) && !IMPORT_PART.test(t)) k |= K.IMPORT;
  if (CALL.test(t) && !/_name$/.test(t)) k |= K.CALL;
  if (MODULE.test(t)) k |= K.MODULE;
  if (TYPE_DEF.test(t)) k |= K.TYPE_DEF;
  if (FN_DEF.test(t)) k |= K.FN_DEF;
  if (VAR_DECL.test(t)) k |= K.VAR_DECL;
  if (/declarator$/.test(t)) k |= K.DECLARATOR;
  if (REF.test(t)) k |= K.REF;
  if (BODY.test(t)) k |= K.BODY;
  if (STRING.test(t)) k |= K.STRING;
  kinds.set(t, k);
  return k;
}

// --- Reading ---

const unquote = (s) => s.replace(/^(["'`<])(.*)([>"'`])$/s, '$2');
const squash = (s) => s.replace(/\s+/g, '');
// node types and attribute values come from parsed text: `constructor` must not find the prototype's
const own = (table, key) => (Object.hasOwn(table, key) ? table[key] : undefined);

function stringsIn(node, raw) {
  const out = [];
  const stack = [node];
  while (stack.length) {
    const n = stack.pop();
    if (kindOf(n.type) & K.STRING) {
      const content = n.namedChildren.filter((c) => STRING_CONTENT.test(c.type));
      out.push(raw ? n.text : content.length ? content.map((c) => c.text).join('') : unquote(n.text));
      continue;
    }
    const kids = n.namedChildren;
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  return out;
}

const WILDCARD = /wildcard|asterisk/;
const join = (base, member, sep) => (base.endsWith(sep) || base.endsWith('.') ? `${base}${member}` : `${base}${sep}${member}`);

// the module an aliased or wildcard piece names: `x as y` → x, `a::*` → a
function unwrap(node) {
  if (node.childForFieldName('alias') || /_as_clause$/.test(node.type)) {
    return node.childForFieldName('path') ?? node.childForFieldName('name') ?? node.namedChildren[0] ?? node;
  }
  if (WILDCARD.test(node.type) && node.namedChildren.length) return node.namedChildren[0];
  return node;
}

function modulePaths(node, sep) {
  // `using J = N;`: before an `=`, the name field is the alias, not the module
  const aliased = node.children.some((c) => !c.isNamed && c.type === '=');
  const fields = aliased ? ['module_name', 'source', 'path', 'argument', 'module'] : ['module_name', 'source', 'path', 'name', 'argument', 'module'];
  // a sibling `*` widens the import to the whole package: `import a.b.*`
  const star = node.namedChildren.some((c) => WILDCARD.test(c.type) && !c.namedChildren.length) ? `${sep}*` : '';
  for (const field of fields) {
    const f = node.childForFieldName(field);
    if (!f) continue;
    const base = unwrap(f).text;
    if (field === 'module_name') {
      // `from m import a, b`: the names beside the module field are members of it, `*` among them
      const members = node.namedChildren.filter((c) => c.id !== f.id && (PATHY.test(c.type) || c.childForFieldName('alias'))).map((c) => unwrap(c).text);
      return [base, ...members.map((m) => join(base, m, sep))];
    }
    // `import a, b as c` puts every module in the same field
    return node.childrenForFieldName(field).filter(Boolean).map((c) => unwrap(c).text + star);
  }
  const named = aliased ? node.childForFieldName('name') : null;
  const kids = node.namedChildren.filter((c) => c.id !== named?.id && !WILDCARD.test(c.type) && (PATHY.test(c.type) || c.childForFieldName('alias')));
  if (!kids.length) return [];
  // `import a, b as c` lists several modules
  const modules = kids.filter((k) => !/alias$/.test(k.type));
  return (modules.length > 1 ? modules : [modules[0] ?? kids[0]]).map((k) => unwrap(k).text + star);
}

// `a::{b, c::d}` → a::b, a::c::d
function expand(spec, sep) {
  const m = spec.match(/^(.*?)\{(.*)\}$/s);
  if (!m) return [spec];
  const prefix = m[1].endsWith(sep) ? m[1] : m[1] + (m[1] ? sep : '');
  return m[2].split(',').map((s) => s.trim()).filter(Boolean).flatMap((s) => expand(prefix + s.replace(/\s+as\s+\w+$/, ''), sep));
}

// `export type * from` has no rule in the TypeScript grammar: its `type` comes out as an ERROR node
const typeOnly = (n) => n.children.some((c) => (c.type === 'type' && !c.isNamed) || (c.type === 'ERROR' && c.text === 'type'));

/**
 * The string node naming the one file a JS `import(…)` or `require(…)` loads: a string, a template
 * without substitutions, or `new URL('…', import.meta.url)`. Null for anything computed.
 */
function literalTarget(args) {
  const values = (node) => (node?.type === 'arguments' ? node.namedChildren.filter((c) => c.type !== 'comment') : []);
  let [first] = values(args);
  if (first?.type === 'new_expression' && first.childForFieldName('constructor')?.text === 'URL') {
    const [file, base] = values(first.childForFieldName('arguments'));
    first = base?.text === 'import.meta.url' ? file : null;
  }
  if (first?.type === 'string') return first;
  return first?.type === 'template_string' && !first.namedChildren.some((c) => c.type === 'template_substitution') ? first : null;
}

const TYPE_SLOT = /^type_(?!assertion$)|_type$|_type_query$|^(constraint|extends_type_clause|implements_clause)$/;

/**
 * Whether a JS `import('…')` stands for a type: `typeof import('a')`, `x: import('a').T`. The
 * grammar gives it the same call node as a value, so the node holding it decides.
 */
function inTypeSlot(call) {
  let n = call;
  while (n.parent?.type === 'member_expression') n = n.parent;
  const holder = n.parent;
  if (!holder) return false;
  if (/^(as|satisfies)_expression$/.test(holder.type)) return holder.namedChildren[0].id !== n.id;
  // `f<typeof import('a')>()` is misread as comparisons; a value-level typeof of a promise says nothing
  if (holder.type === 'unary_expression') return holder.children[0].type === 'typeof';
  return TYPE_SLOT.test(holder.type);
}

// C#'s `using (var r = …) { }` disposes a resource: its body is a statement, where an import's
// body (PHP's `use A\{B, C}`) is a group of import pieces
const disposes = (n) => {
  const body = n.childForFieldName('body');
  return Boolean(body) && !IMPORT_PART.test(body.type);
};

// `pub` written on the item itself; a visibility nested deeper belongs to something inside it
const isPublic = (n) => n.namedChildren.some((c) => c.type === 'visibility_modifier' && /^pub\b/.test(c.text));

/** The names an `export … from` passes on, each with the name it has where it comes from. */
function reexported(n, from) {
  const clause = n.namedChildren.find((c) => c.type === 'export_clause');
  if (clause) {
    return clause.namedChildren.filter((c) => c.type === 'export_specifier').map((s) => {
      const name = s.childForFieldName('name')?.text;
      const alias = s.childForFieldName('alias')?.text;
      return alias && alias !== name ? { name: alias, from, orig: name } : { name, from };
    });
  }
  const ns = n.namedChildren.find((c) => c.type === 'namespace_export');
  const nsName = ns?.namedChildren.find((c) => REF.test(c.type))?.text;
  return [nsName ? { name: nsName, from, orig: '*' } : { name: '*', from }];
}

/** The names an `export` with no source makes public: a declaration's, a list's, or `default`. */
function localExports(n) {
  if (n.childForFieldName('source')) return [];
  if (n.children.some((c) => !c.isNamed && c.type === 'default')) return [{ name: 'default' }];
  const decl = n.childForFieldName('declaration');
  if (decl) {
    const name = decl.childForFieldName('name');
    if (name) return [{ name: name.text }];
    return declared(decl).map((d) => ({ name: d.name }));
  }
  const clause = n.namedChildren.find((c) => c.type === 'export_clause');
  return (clause?.namedChildren ?? []).filter((c) => c.type === 'export_specifier')
    .map((s) => {
      const [name, alias] = [s.childForFieldName('name').text, s.childForFieldName('alias')?.text];
      return alias ? { name: alias, orig: name } : { name };
    });
}

function callee(n) {
  const f = n.childForFieldName('function') ?? n.childForFieldName('name') ?? n.namedChildren[0];
  return f ? f.text : '';
}

// `type T` in a list of JS names: gone when the program runs, and no name of the module then
const isTypeName = (n) => n.type === 'import_specifier' && n.childCount > 1 && n.children[0].type === 'type';

// local names an import brings in: every identifier inside it but the original name of an aliased one
function boundNames(n) {
  const out = [];
  const stack = [n];
  while (stack.length) {
    const c = stack.pop();
    if (c.type === 'identifier' && c.childCount === 0) {
      const alias = c.parent?.childForFieldName('alias');
      if (!alias || alias.id === c.id) out.push(c.text);
    }
    if (!(kindOf(c.type) & K.STRING) && !isTypeName(c)) for (const k of c.namedChildren) stack.push(k);
  }
  return out;
}

/** Of the names a JS import brings in, those called otherwise in the module: `default`, `*` for all of it. */
function renamed(n) {
  const out = [];
  for (const c of n.namedChildren.find((x) => x.type === 'import_clause')?.namedChildren ?? []) {
    if (c.type === 'identifier') out.push([c.text, 'default']);
    else if (c.type === 'namespace_import') out.push([c.namedChildren[0].text, '*']);
    else for (const s of c.namedChildren) {
      const alias = s.type === 'import_specifier' && !isTypeName(s) && s.childForFieldName('alias');
      if (alias) out.push([alias.text, unquote(s.childForFieldName('name').text)]);
    }
  }
  return out;
}

const JS_IMPORT = /^import\s+(?:([\w$]+)\s*(?:,\s*(?=[*{])|(?=\s)))?(?:\*\s*as\s+([\w$]+)\s+|\{([^{}]*)\}\s*)?from\s*(["'])([^"'\\\n]*)\4\s*;?$/;
const JS_IMPORTED = /^(type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?$/;
/** Words that say something else in an import than a name does. */
const NO_NAME = new Set(['type', 'typeof', 'default']);

/**
 * A JS import of the common forms, read from its text: a tree gives its names one crossing into the parser
 * at a time, and a file has many.
 * @param {string} text the statement
 * @returns {{spec: string, binds: string[], renames: Array<[string, string]>, refs: string[], types: boolean}|null} what boundNames(),
 *   renamed() and leaves() read of it, in their order, and whether it names any type; null for any other form
 */
function plainImport(text) {
  const [, whole, space, list, , spec] = JS_IMPORT.exec(text) ?? [];
  if (spec === undefined || NO_NAME.has(whole)) return null;
  const binds = [];
  const renames = [];
  const refs = [];
  let types = false;
  const add = (name, orig) => { binds.push(name); if (orig) renames.push([name, orig]); };
  if (whole) { add(whole, 'default'); refs.push(whole); }
  if (space) { add(space, '*'); refs.push(space); }
  for (const item of list?.split(',') ?? []) {
    if (!item.trim()) continue;
    const [, type, name, alias] = JS_IMPORTED.exec(item.trim()) ?? [];
    if (!name || NO_NAME.has(name) || NO_NAME.has(alias)) return null;
    if (type) types = true; else add(alias ?? name, alias && name);
    refs.push(name, ...(alias ? [alias] : []));
  }
  return { spec, binds: binds.reverse(), renames, refs: refs.reverse(), types };
}

function scriptLang(script) {
  const tag = script.namedChildren.find((c) => c.type === 'start_tag');
  for (const a of tag?.namedChildren ?? []) {
    if (a.type !== 'attribute' || a.namedChildren[0]?.text !== 'lang') continue;
    return unquote(a.namedChildren[1]?.text ?? '').toLowerCase();
  }
  return '';
}

// a property of the object passed straight to a component decorator: `@Component({ selector: … })`
function insideDecorator(pair) {
  const call = pair.parent?.parent?.parent;
  return Boolean(call && CALL.test(call.type) && COMPONENT_DECORATORS.has(callee(call)));
}

function leaves(node) {
  const out = [];
  const stack = [node];
  while (stack.length) {
    const n = stack.pop();
    const k = kindOf(n.type);
    if (k & K.REF && n.childCount === 0) out.push(n.text);
    else if (!(k & K.STRING)) stack.push(...n.namedChildren);
  }
  return out;
}

// `geo::Shape::area` is declared as `area`
function lastSegment(node) {
  let n = node;
  for (let next = n?.childForFieldName('name'); next && next.id !== n.id; next = n.childForFieldName('name')) n = next;
  return n;
}

// the names a value declaration introduces, each a var unless its declarator is a function's
function declared(n) {
  const out = [];
  const add = (node, kind = 'var') => { if (node && REF.test(node.type)) out.push({ name: lastSegment(node).text, kind }); };
  for (const name of n.childrenForFieldName('name')) add(name);
  const left = n.childForFieldName('left');
  if (left) add(left);
  for (let d of n.childrenForFieldName('declarator')) {
    let fn = false;
    while (d && !REF.test(d.type)) {
      if (/function_declarator/.test(d.type)) fn = true;
      d = d.childForFieldName('declarator') ?? d.namedChildren[0];
    }
    add(d, fn ? 'function' : 'var');
  }
  if (!out.length) {
    // grammars without fields: the first name inside the declaration's variable part
    const stack = n.namedChildren.filter((c) => /variable|pattern|binding/.test(c.type));
    while (stack.length) {
      const c = stack.shift();
      if (REF.test(c.type) && c.childCount === 0) { add(c); break; }
      stack.push(...c.namedChildren);
    }
  }
  return out;
}

function defName(n) {
  const name = n.childForFieldName('name');
  if (name) return name;
  // C-family: the name sits inside the declarator
  let d = n.childForFieldName('declarator');
  while (d && !REF.test(d.type)) d = d.childForFieldName('declarator') ?? d.namedChildren[0];
  // grammars without a name field put the name first among the identifiers
  return d ?? n.namedChildren.find((c) => REF.test(c.type)) ?? null;
}

/**
 * @typedef {object} SyntaxFacts
 * @property {string[]} imports
 * @property {string[]} modules
 * @property {string[]} uses
 * @property {string[]} tags
 * @property {Array<{name: string, kind: string}>} defs
 * @property {string[]} refs
 * @property {string[]} [typeRefs] the refs where a type can stand — not a member after a dot, a
 *   namespace piece or a name being declared; only for a pack that narrows imports to types
 * @property {Array<{spec: string, as?: string}>} globals the imports that hold for every file of the
 *   project (C# `global using`), with the alias they give; one of a type's static members is left out,
 *   since the files using them name no type
 * @property {string[]} attributes attribute names written without the suffix their class may carry (C#)
 * @property {Array<[string, string]>} renames local name → the name in the JS module it is imported from
 * @property {Array<[string, string]>} binds
 * @property {Array<{grammar: string, text: string, at: number}>} embeds code of another language the tree carries
 * @property {string[]} typeImports of `imports`, those of a JS statement that names types alone
 * @property {Array<{name: string, from?: string, orig?: string}>} exports names the file makes public,
 *   in source order; `from` is the specifier of a re-export, `orig` its name there when renamed
 *   (`*` for a whole module); name `*` passes on everything a module exports
 */

/**
 * Read one syntax tree.
 * @param {import('web-tree-sitter').Node} root
 * @param {{sep?: string, keepQuotes?: boolean, resolve?: object}} [pack] the language pack of the file
 * @param {{nodes: object[], types: string[]}} [walk] from walkTree() with the same pack, when another
 *   reader shares it; walked here when not given
 * @returns {SyntaxFacts}
 */
export function readSyntax(root, pack = {}, walk = walkTree(root, pack)) {
  const out = { imports: [], modules: [], uses: [], tags: [], defs: [], refs: [], globals: [], attributes: [], binds: [], renames: [], embeds: [], exports: [], typeImports: [] };
  // The C side finds the nodes of the types any rule reads, in document order (parents before
  // their children); visiting only those, rather than every node from JS, is most of the speed.
  // What a walk from the root would skip — the inside of an import — is skipped by its span, and a
  // node is top-level when it starts outside the last top-level body.
  const narrow = narrows(pack);
  const { wanted, twins } = typesOf(root.tree.language, narrow);
  const { nodes: found, types } = walk;
  const raw = Boolean(pack.keepQuotes);
  // where a type name can stand: every name but the spans `notHead` collects, swept at the end
  const heads = narrow ? { names: [], spans: [] } : null;
  const how = {
    pack, raw, mayBe: starter(walk.text, pack), sep: pack.sep ?? '.', heads,
    // a quoted import in a language with a rule resolver names a file, not a module
    asPath: (s) => (pack.resolve && !raw ? `path:${s}` : s),
  };
  let skipEnd = -1;
  let bodyEnd = -1;
  for (let i = -1; i < found.length; i++) {
    const t = i < 0 ? root.type : types[i];
    // a shared walk also brings the nodes another reader wants
    if (i >= 0 && !wanted.includes(t)) continue;
    const n = i < 0 ? root : found[i];
    if (i >= 0 && n.id === root.id) continue;
    if (n.startIndex < skipEnd) continue;
    // a keyword token can share its name with a node type: `import` the word, `import` the statement
    if (twins.has(t) && !n.isNamed) continue;
    const k = kindOf(t);
    if (heads && t === ATTRIBUTE) {
      const name = attributeName(n);
      if (name && !name.endsWith('Attribute')) out.attributes.push(name);
      continue;
    }
    if (heads && NOT_HEAD.has(t)) {
      notHead(n, t, heads);
      continue;
    }
    if (k === K.REF) {
      // a plain name, the most common node: only its text is wanted
      if (n.childCount === 0) {
        out.refs.push(n.text);
        heads?.names.push(n.startIndex, n.text);
      }
      continue;
    }
    const top = n.startIndex >= bodyEnd;
    if (visit(n, t, k, top, out, how)) skipEnd = Math.max(skipEnd, n.endIndex);
    else if (top && k & K.BODY) bodyEnd = n.endIndex;
  }
  if (heads) out.typeRefs = sweepHeads(heads);
  return out;
}

// --- Type references: names where a type can stand ---

// `a.B`, `a?.B`: the member is no type; `A.B.C` written as a type: the qualifier is a namespace or
// an outer type, the last piece the type
const NOT_HEAD = new Set(['member_access_expression', 'member_binding_expression', 'qualified_name', 'field_access', 'scoped_type_identifier']);

const ATTRIBUTE = 'attribute';

/** The last name of a C# attribute: `Foo` of `[A.Foo<T>(1)]`. */
function attributeName(n) {
  let name = n.childForFieldName('name');
  if (name?.type === 'qualified_name') name = name.childForFieldName('name');
  return (name?.type === 'generic_name' ? name.namedChildren[0] : name)?.text;
}

/** A `global using` as SyntaxFacts.globals; null for any other import and for a static one. */
function globalOf(n, specs) {
  const words = n.children.filter((c) => !c.isNamed).map((c) => c.type);
  if (words[0] !== 'global' || words.includes('static') || specs.length !== 1) return null;
  return { spec: specs[0], ...(words.includes('=') && { as: n.childForFieldName('name')?.text }) };
}

function notHead(n, t, heads) {
  let span;
  if (t === 'qualified_name') span = n.childForFieldName('qualifier');
  else if (t === 'field_access') span = n.childForFieldName('field');
  // Java's `Outer.Inner`: a file names the outer type, and the inner one lives in its file
  else if (t === 'scoped_type_identifier') span = n.namedChildren.at(-1);
  else span = n.childForFieldName('name');
  // `x.Get<Clip>()`: the member is `Get`; its type arguments are types
  if (span?.type === 'generic_name') span = span.namedChildren[0];
  if (span) heads.spans.push(span.startIndex, span.endIndex);
}

/**
 * What joins the parts of a C# partial type: the compiler merges the declarations of one name and
 * type parameter count in one namespace, and a member one part declares is used from the others.
 * @returns {{partial: true, arity: number, members: string[]}|null} null when the type is not partial
 */
function partialOf(n) {
  const kids = n.namedChildren;
  if (!kids.some((c) => c.type === 'modifier' && c.text === 'partial')) return null;
  const params = kids.find((c) => c.type === 'type_parameter_list');
  const members = [];
  for (const m of n.childForFieldName('body')?.namedChildren ?? []) {
    const name = m.childForFieldName('name');
    if (name) {
      members.push(name.text);
      continue;
    }
    // `int a, b;` and `event Action A;` name their members in declarators
    for (const decl of m.namedChildren.filter((c) => c.type === 'variable_declaration')) {
      for (const d of decl.namedChildren) if (d.type === 'variable_declarator') members.push(d.childForFieldName('name')?.text);
    }
  }
  return {
    partial: true,
    arity: params ? params.namedChildren.filter((c) => c.type === 'type_parameter').length : 0,
    members: [...new Set(members.filter(Boolean))],
  };
}

/** The names outside every collected span; names and spans are flat [start, value, …] lists. */
function sweepHeads({ names, spans }) {
  const cuts = [];
  for (let i = 0; i < spans.length; i += 2) cuts.push([spans[i], spans[i + 1]]);
  cuts.sort((a, b) => a[0] - b[0]);
  const out = [];
  let c = 0;
  let end = -1;
  for (let i = 0; i < names.length; i += 2) {
    const at = names[i];
    while (c < cuts.length && cuts[c][0] <= at) end = Math.max(end, cuts[c++][1]);
    if (at >= end) out.push(names[i + 1]);
  }
  return out;
}

/**
 * A list of node type names whose `includes` is a set lookup: descendantsOfType() asks it once for
 * every symbol of the grammar, which as a plain array costs symbols × types per call.
 */
class TypeList extends Array {
  static get [Symbol.species]() { return Array; }
  #set;
  static of(names) {
    const list = new TypeList();
    list.push(...names);
    list.#set = new Set(names);
    return list;
  }
  includes(name) { return this.#set.has(name); }
}

const ROLE_TYPES = new Set(['script_element', 'pair', 'tag_name', 'element']);
const READ = K.EXPORT | K.SPECIAL | K.FUTURE | K.IMPORT | K.CALL | K.MODULE | K.TYPE_DEF | K.FN_DEF | K.VAR_DECL | K.DECLARATOR | K.BODY | K.REF;

// a pack of several extensions is handed over with `narrow` set for the files it holds for
const narrows = (pack) => pack.narrow ?? pack.resolve?.narrow === 'types';

/** The node types of a grammar that some rule reads, and those of them a keyword token also bears. */
const typeTables = [new WeakMap(), new WeakMap()];
function typesOf(language, narrow) {
  const tables = typeTables[narrow ? 1 : 0];
  if (!tables.has(language)) {
    const named = new Set();
    const anonymous = new Set();
    for (let id = 0; id < language.nodeTypeCount; id++) {
      const name = language.types[id];
      if (name) (language.nodeTypeIsNamed(id) ? named : anonymous).add(name);
    }
    const wanted = [...named].filter((t) => kindOf(t) & READ || ROLE_TYPES.has(t) || (narrow && (NOT_HEAD.has(t) || t === ATTRIBUTE)));
    // per array of extra types walkTree() is asked for, the type list it walks, with and without plain names
    tables.set(language, { wanted: TypeList.of(wanted), twins: new Set(wanted.filter((t) => anonymous.has(t))), unions: [new Map(), new Map()] });
  }
  return tables.get(language);
}

/**
 * One walk of a tree for readSyntax() and another reader: the nodes of the types either reads, in
 * document order (parents before their children), each node's type read once — asking a node for
 * it crosses into the parser every time.
 * @param {import('web-tree-sitter').Node} root
 * @param {{resolve?: object}} [pack] the language pack of the file, as readSyntax() is given it
 * @param {string[]} [extra] node types the other reader wants; the same array for every call of one reader
 * @param {{forGraph?: boolean, text?: string}} [opts] text: the source, by which nodes of no interest are told
 *   without asking the parser; forGraph: the walk feeds facts without `refs` (packs.mjs
 *   readsRefs), so plain names, the most common nodes, are not walked unless `extra` asks for them
 * @returns {{nodes: import('web-tree-sitter').Node[], types: string[], text?: string}}
 */
export function walkTree(root, pack = {}, extra = [], { forGraph = false, text } = {}) {
  const narrow = narrows(pack);
  const { wanted, unions } = typesOf(root.tree.language, narrow);
  // a language that narrows imports by type names reads every name, for the graph too
  const bare = forGraph && !narrow;
  const lists = unions[bare ? 1 : 0];
  if (!lists.has(extra)) {
    const base = bare ? wanted.filter((t) => kindOf(t) !== K.REF) : wanted;
    lists.set(extra, extra.length || bare ? TypeList.of([...new Set([...base, ...extra])]) : wanted);
  }
  const nodes = root.descendantsOfType(lists.get(extra));
  return { nodes, types: nodes.map((n) => n.type), text };
}

const PROPS = Object.keys(COMPONENT_PROPS).flatMap((p) => [p, `'${p}`, `"${p}`]);
/**
 * Whether a call or a pair of JS may be one that says something of the file, by what it starts with: its name is
 * the first thing in it, and most are turned away without a crossing into the parser.
 * @returns {(n: import('web-tree-sitter').Node, t: string) => boolean} always true for another language
 */
function starter(text, pack) {
  if (text === undefined || pack.lang !== 'js') return () => true;
  const calls = Object.keys(pack.importCalls ?? {});
  return (n, t) => (t === 'pair' ? PROPS : calls).some((name) => text.startsWith(name, n.startIndex));
}

/**
 * Read one node into `out`.
 * @returns {boolean} true when nothing inside the node is to be read: an import, or a `from __future__` line
 */
function visit(n, t, k, top, out, { pack, raw, sep, asPath, heads, mayBe }) {
  const plain = t === 'import_statement' && pack.lang === 'js' && !raw ? plainImport(n.text) : null;
  if (plain) {
    out.imports.push(asPath(plain.spec));
    for (const name of plain.binds) out.binds.push([name, plain.spec]);
    out.renames.push(...plain.renames);
    out.refs.push(...plain.refs);
    if (plain.types && !plain.binds.length) out.typeImports.push(asPath(plain.spec));
    return true;
  }
  const source = k & K.EXPORT ? n.childForFieldName('source') : null;
  // JS names the module in a field of its own; the other strings of the statement are import attributes
  const named = source ?? (pack.lang === 'js' && k & K.IMPORT ? n.childForFieldName('source') : null);
  if (k & K.SPECIAL) out.imports.push(...SPECIAL[t](n));
  else if (k & K.FUTURE) return true;
  else if ((k & K.IMPORT && !disposes(n)) || (source && kindOf(source.type) & K.STRING)) {
    if (typeOnly(n)) return true;
    const strings = stringsIn(named ?? n, raw);
    if (strings.length) {
      out.imports.push(...strings.map(asPath));
      const bound = strings.length === 1 ? boundNames(n) : [];
      for (const name of bound) out.binds.push([name, strings[0]]);
      if (named && !source && !bound.length && n.descendantsOfType('import_specifier').some(isTypeName)) out.typeImports.push(asPath(strings[0]));
      if (named && !source) out.renames.push(...renamed(n));
      if (source) out.exports.push(...reexported(n, asPath(strings[0])));
    } else {
      const specs = modulePaths(n, sep).flatMap((x) => expand(x, sep)).map(squash);
      out.imports.push(...specs);
      const global = heads && globalOf(n, specs);
      if (global) out.globals.push(global);
      // `pub use a::B` passes B on to whoever imports this module
      if (isPublic(n)) {
        const wildcard = WILDCARD.test(n.childForFieldName('argument')?.type ?? '');
        out.exports.push(...specs.map((s) => ({ name: wildcard ? '*' : s.split(sep).pop(), from: s })));
      }
    }
    // nothing inside an import is another import, but the names it mentions are references
    out.refs.push(...leaves(n));
    return true;
  }

  if (k & K.CALL && mayBe(n, t)) {
    const name = callee(n);
    const kind = own(pack.importCalls ?? {}, name);
    if (kind === 'literal') {
      const target = name === 'import' && inTypeSlot(n) ? null : literalTarget(n.childForFieldName('arguments'));
      if (target) out.imports.push(...stringsIn(target, raw));
    } else if (kind) {
      const args = n.childForFieldName('arguments') ?? n;
      const strings = stringsIn(args, raw);
      const first = strings[0] ?? args.namedChildren.filter((c) => c.text !== name)[0]?.text.replace(/^\(|\)$/g, '').trim();
      if (first) out.imports.push(kind === 'path' ? asPath(first) : first);
    }
  }

  if (t === 'export_statement') out.exports.push(...localExports(n));

  if (k & K.MODULE) {
    // a declared module only matters to a resolver that looks names up in an index
    const name = n.childForFieldName('name') ?? n.namedChildren.find((c) => PATHY.test(c.type));
    if (name && (pack.resolve?.index || pack.packages)) out.modules.push(squash(name.text));
    if (name) heads?.spans.push(name.startIndex, name.endIndex);
  } else if (k & (K.TYPE_DEF | K.FN_DEF)) {
    // a tagged type written only to be used, `struct Shape *s`, declares nothing
    const usedOnly = /_specifier$/.test(t) && !n.childForFieldName('body');
    const name = usedOnly ? null : lastSegment(defName(n));
    if (name) heads?.spans.push(name.startIndex, name.endIndex);
    if (name && name.text.length < 200) {
      const part = heads && k & K.TYPE_DEF ? partialOf(n) : null;
      out.defs.push({ name: name.text, kind: k & K.TYPE_DEF ? 'type' : 'function', ...part });
      if (top && isPublic(n)) out.exports.push({ name: name.text });
    }
  } else if (top && k & K.VAR_DECL) {
    out.defs.push(...declared(n));
  } else if (top && k & K.DECLARATOR) {
    // a top-level `const Button = () => …` is a value of the file, whatever it holds
    const name = n.childForFieldName('name');
    if (name && REF.test(name.type)) out.defs.push({ name: name.text, kind: 'var' });
  }

  if (t === 'script_element') {
    const code = n.namedChildren.find((c) => c.type === 'raw_text');
    if (code) out.embeds.push({ grammar: own(SCRIPT_LANGS, scriptLang(n)) ?? 'javascript', text: code.text, at: code.startIndex });
  }
  if (t === 'pair' && mayBe(n, t)) {
    // the key first: the decorator test walks up the tree, and few keys could be one of its props
    const key = n.childForFieldName('key')?.text;
    const role = key ? own(COMPONENT_PROPS, key) : null;
    const value = role && insideDecorator(n) ? n.childForFieldName('value') : null;
    if (value) {
      const strings = stringsIn(value, false);
      if (role === 'import') out.imports.push(...strings);
      else if (role === 'tag') out.tags.push(...strings.flatMap((s) => s.split(',').map((x) => x.trim()).filter((x) => /^[a-zA-Z][\w-]*$/.test(x))));
      else out.embeds.push(...strings.map((text) => ({ grammar: role.slice('embed:'.length), text, at: value.startIndex })));
    }
  }
  // grammars that keep the tag name only in the element's text (Razor) are read from it
  const tag = t === 'tag_name' ? n.text
    : t === 'element' && !n.namedChildren.some((c) => /tag/.test(c.type)) ? /^<([A-Za-z][\w.-]*)/.exec(n.text)?.[1] : null;
  if (tag && /-|^[A-Z]/.test(tag) && !BUILTIN_TAGS.has(tag)) out.uses.push(tag);
  if (k & K.REF && n.childCount === 0) {
    out.refs.push(n.text);
    heads?.names.push(n.startIndex, n.text);
  }
  return false;
}

const injectedGrammar = (name) => own(LANG_ALIAS, name.toLowerCase()) ?? name.toLowerCase();
const oldStyle = (capture) => !capture.startsWith('_') && !capture.includes('.');

/**
 * Patterns of an injections query whose every match would be thrown away: the language they set,
 * or name their capture after, is not wanted, or they name none. A pattern that reads the language
 * from the text could yield any and is kept. Read as injectedCode() reads a match.
 * @param {{captureNames: string[], captureQuantifiers: number[][], setProperties: Array<Record<string, string|null>|null>}} query
 * @param {(grammar: string) => boolean} wanted
 * @returns {number[]} pattern indexes, ascending
 */
export function idleInjectionPatterns(query, wanted) {
  const idle = [];
  query.captureQuantifiers.forEach((quantifiers, i) => {
    const captures = query.captureNames.filter((_, id) => quantifiers[id]);
    let yields;
    if (!captures.includes('injection.content')) yields = captures.filter(oldStyle).map(injectedGrammar);
    else {
      const set = query.setProperties[i]?.['injection.language'];
      if (set) yields = [injectedGrammar(set)];
      else if (captures.includes('injection.language')) return;
      else yields = [];
    }
    if (!yields.some(wanted)) idle.push(i);
  });
  return idle;
}

/**
 * The node type a query pattern is rooted at, read from the pattern's text.
 * @param {string} text one pattern of a query, as written
 * @returns {string|null} null when the root is a wildcard, a choice, a token or `MISSING`
 */
export function patternRoot(text) {
  const body = text.replace(/^\s*(;[^\n]*\n\s*)*/, '');
  // `((comment) @c (#set! …))` groups the node with its predicates; the node is the first inside
  const m = /^\(+\s*([A-Za-z][\w]*)\b/.exec(body);
  return m && m[1] !== 'MISSING' && m[1] !== 'ERROR' ? m[1] : null;
}

/**
 * Embedded code an upstream injections query finds, in both capture styles: `@injection.content`
 * with `injection.language` set or captured, and the older capture named after the language.
 * @param {import('web-tree-sitter').QueryMatch[]} matches
 * @returns {Array<{grammar: string, text: string, at: number}>}
 */
export function injectedCode(matches) {
  const out = [];
  for (const m of matches) {
    const content = m.captures.find((c) => c.name === 'injection.content');
    if (!content) {
      for (const c of m.captures) if (oldStyle(c.name)) out.push({ grammar: injectedGrammar(c.name), text: c.node.text, at: c.node.startIndex });
      continue;
    }
    const lang = m.setProperties?.['injection.language'] ?? m.captures.find((c) => c.name === 'injection.language')?.node.text;
    if (lang) out.push({ grammar: injectedGrammar(lang), text: content.node.text, at: content.node.startIndex });
  }
  return out;
}
