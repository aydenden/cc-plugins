/**
 * What one file says about dependency injection: the types it declares with what they extend, the
 * types it asks to be handed, and the classes it registers. Names stay as written; di.mjs joins them
 * across files. Framework names live in di-packs.mjs. Java is read here, C# in injections-csharp.mjs,
 * JavaScript and TypeScript in injections-nest.mjs.
 */

import { diPackOf } from './di-packs.mjs';
import { csharpInjections } from './injections-csharp.mjs';
import { nestInjections } from './injections-nest.mjs';

/**
 * @typedef {object} DiType
 * @property {string} name its own name, without the types around it; with the count of its type
 *   parameters, Foo`1, in a language where that makes another type
 * @property {number} line
 * @property {true} [abstract] cannot be instantiated: an interface, an annotation, an abstract class
 * @property {string[]} [supers] the types it extends and implements, as written
 * @property {true} [bean] marked to be made and injected by the container
 * @property {string[]} [anns] its other annotations, which may themselves be marked so
 * @property {true} [activated] made and injected by the framework, though registered nowhere
 * @property {true} [built] of a language with partial types, whether its constructor takes anything
 * @property {true} [partial] one part of a type other files may declare parts of
 * @property {true} [erased] gone when the code runs, so it can be no token: a TypeScript interface
 * @property {number} [ctor] the line of its constructor, where a factory hands it what it asks for
 * @typedef {{type: string, line: number, by?: string, ifGiven?: true}} DiWant a type asked for; `by` the
 *   class whose constructor asks, which counts only when the container makes that class. With `ifGiven`
 *   a want that does not count so, counts when the type asked for is registered
 * @typedef {{makes: string[], returns?: string, as?: string, settings?: true, line: number}} DiGive a registration:
 *   the classes it writes out, and the type it declares to return; or `as`, the one type it registers for;
 *   `settings` for a class filled from settings
 * @typedef {import('./injections-nest.mjs').Expr} Expr
 * @typedef {{line: number, token?: Expr, marks?: Expr[], type?: string, unread?: string, byType?: true, to?: string}} DiTokenWant
 *   a token asked for: written, or named by one of the decorators `marks` beside a declared `type`, or
 *   `unread` as its text; `byType` when only a type is written; `to` the class a factory passes it to
 * @typedef {{line: number, token: Expr, uses?: Expr[], makes?: Expr[], via?: Expr[]}} DiTokenGive a token
 *   registered: the classes named for it, the values holding one, and the tokens it stands for
 * @typedef {{types: DiType[], wants: Array<DiWant|DiTokenWant>, gives: Array<DiGive|DiTokenGive>, values?: Record<string, Expr>,
 *   renames?: Record<string, string>}} Injections values: constants, static fields and functions by
 *   name; renames: local name → the name in the module imported from
 */

const DECLARATIONS = new Set(['class_declaration', 'interface_declaration', 'enum_declaration', 'record_declaration', 'annotation_type_declaration']);
const ABSTRACT = new Set(['interface_declaration', 'annotation_type_declaration']);
const INHERITS = new Set(['superclass', 'super_interfaces', 'extends_interfaces']);
// a `return` inside one of these does not leave the method around it
const OWN_RETURNS = new Set(['lambda_expression', 'class_body']);

const line = (n) => n.startPosition.row + 1;
const kids = (n, type) => n.namedChildren.filter((c) => c.type === type);
const some = (names, list) => names.some((n) => list.includes(n));

/** A declaration's annotations, by last name, and its keyword modifiers. */
function modifiersOf(n) {
  const anns = [];
  const words = new Set();
  for (const c of n.namedChildren.find((x) => x.type === 'modifiers')?.children ?? []) {
    if (c.type === 'annotation' || c.type === 'marker_annotation') anns.push(c.childForFieldName('name').text.split('.').pop());
    else words.add(c.type);
  }
  return { anns, words };
}

/**
 * The name a type node stands for, looking through the wrappers around it: `List<a.B>` → `a.B`.
 * @returns {string|null} null for a primitive, `var`, or a wrapper that names no type
 */
function typeName(n, wrappers = []) {
  if (!n) return null;
  if (n.type === 'type_identifier') return n.text === 'var' ? null : n.text;
  if (n.type === 'scoped_type_identifier') return n.namedChildren.filter((c) => !c.type.endsWith('annotation')).map((c) => typeName(c)).join('.');
  if (n.type === 'generic_type') {
    const name = typeName(n.namedChildren[0]);
    if (!wrappers.includes(name?.split('.').pop())) return name;
    return typeName(kids(n, 'type_arguments')[0]?.namedChildren.at(-1), wrappers);
  }
  if (n.type === 'array_type') return typeName(n.childForFieldName('element'), wrappers);
  if (n.type === 'annotated_type' || n.type === 'wildcard') return typeName(n.namedChildren.at(-1), wrappers);
  return null;
}

/** The classes a method's own `return new T(…)` lines name; one with a body of its own has no name. */
function madeBy(method) {
  const out = [];
  const stack = [method.childForFieldName('body')].filter(Boolean);
  while (stack.length) {
    const n = stack.pop();
    const made = n.type === 'return_statement' ? n.namedChildren[0] : null;
    if (made?.type === 'object_creation_expression' && !kids(made, 'class_body').length) out.push(typeName(made.childForFieldName('type')));
    for (const c of n.namedChildren) if (!OWN_RETURNS.has(c.type)) stack.push(c);
  }
  return out.filter(Boolean);
}

/** One declared type, and into `out` what its members ask for and register. */
function readType(n, pack, out) {
  const name = n.childForFieldName('name').text;
  const { anns, words } = modifiersOf(n);
  const bean = some(anns, pack.stereotypes);
  const supers = n.namedChildren.filter((c) => INHERITS.has(c.type))
    .flatMap((c) => (kids(c, 'type_list')[0] ?? c).namedChildren.map((t) => typeName(t))).filter(Boolean);
  out.types.push({
    name, line: line(n), ...((ABSTRACT.has(n.type) || words.has('abstract')) && { abstract: true }),
    ...(supers.length && { supers }), ...(bean && { bean }), ...(!bean && anns.length && { anns }),
  });
  if (some(anns, pack.registers)) out.gives.push({ makes: [name], settings: true, line: line(n) });

  const want = (at, typeNode, by) => {
    const type = typeName(typeNode, pack.wrappers);
    if (type) out.wants.push({ type, line: line(at), ...(by && { by }) });
  };
  const wantParams = (m, by) => {
    for (const p of m.childForFieldName('parameters')?.namedChildren ?? []) {
      if (p.type === 'formal_parameter' && !some(modifiersOf(p).anns, pack.setting)) want(p, p.childForFieldName('type'), by);
    }
  };

  const members = n.childForFieldName('body')?.namedChildren ?? [];
  const constructors = members.filter((m) => m.type === 'constructor_declaration').map((m) => ({ m, marked: some(modifiersOf(m).anns, pack.inject) }));
  // an unmarked constructor is injected when it is the only one
  for (const { m, marked } of constructors) if (marked || constructors.length === 1) wantParams(m, marked ? undefined : name);
  const every = some(anns, pack.allFields);
  const generated = !constructors.length && (every || some(anns, pack.finalFields));
  for (const m of members) {
    if (m.type === 'field_declaration') {
      const own = modifiersOf(m);
      if (some(own.anns, pack.setting) || own.words.has('static')) continue;
      if (some(own.anns, pack.inject)) want(m, m.childForFieldName('type'));
      else if (generated && (every || own.words.has('final') || some(own.anns, pack.required))
        && !m.childForFieldName('declarator')?.childForFieldName('value')) want(m, m.childForFieldName('type'), name);
    } else if (m.type === 'method_declaration') {
      const own = modifiersOf(m).anns;
      if (some(own, pack.factory)) {
        const returns = typeName(m.childForFieldName('type'));
        out.gives.push({ makes: madeBy(m), ...(returns && { returns }), line: line(m) });
        wantParams(m);
      } else if (some(own, pack.inject)) wantParams(m);
    }
  }
}

function javaInjections(pack, { nodes, types }) {
  const out = { types: [], wants: [], gives: [] };
  nodes.forEach((n, i) => { if (DECLARATIONS.has(types[i]) && n.childForFieldName('name')) readType(n, pack, out); });
  return out;
}

const READERS = { java: javaInjections, c_sharp: csharpInjections, typescript: nestInjections, tsx: nestInjections, javascript: nestInjections };

/**
 * Read a file's part in dependency injection.
 * @param {string} grammar
 * @param {{nodes: import('web-tree-sitter').Node[], types: string[], root: import('web-tree-sitter').Node, text: string}} walk the file's walk (syntax.mjs
 *   walkTree), which holds every type declaration, with the root of the tree and the text it is of
 * @returns {Injections|null} null when no framework is read in this grammar, or the file says nothing
 */
export function injectionsOf(grammar, walk) {
  const pack = diPackOf(grammar);
  if (!pack) return null;
  const out = READERS[grammar](pack, walk);
  return out.types.length || out.wants.length || out.gives.length || out.values ? out : null;
}
