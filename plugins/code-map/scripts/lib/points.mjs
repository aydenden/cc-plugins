/**
 * Integration points of one file — the calls, routes, table mappings and state keys link.mjs joins
 * across files.
 *
 * Each grammar family has an adapter that reads the tree into sites of one shape — a call, an
 * annotation (decorator, attribute, annotation), a class member — and the rows of point-packs.mjs and of the
 * packs of state libraries (pack-rows.mjs) turn the sites they match into points. Framework knowledge lives in the rows only.
 */

import { IN_BODY, namesId, exprOf, keptAction, keptKey, keptOptions, leads, scopeAt } from './exprs.mjs';
import { appPrefixOf, endpointGroupOf, endpointOf } from './fast-endpoints.mjs';
import { BUILT_IN_PACKS } from './library-packs.mjs';
import { originOf, settledInFile, verdictOf } from './origins.mjs';
import { rulesFor } from './pack-rows.mjs';
import { CLIENT_CALL, INNER, ROWS } from './point-packs.mjs';
import { builderOf, extensionOf, groupOf, mountOf } from './route-groups.mjs';
import { routeTokens } from './route-tokens.mjs';
import { mayBeUrl, pathOnly, wrapsOf } from './urls.mjs';

/**
 * @typedef {{parts: import('./link.mjs').Part[]}|{obj: Record<string, Arg>}|{fn: true, ret?: Arg}|{arr: Arg[]}|{other: true}} Arg
 * @typedef {object} Site
 * @property {'call'|'ann'|'member'|'export'|'var'|'key'} site
 * @property {string} name the callee's, annotation's or member's own name
 * @property {string} recv what the callee is called on, as written; '' for none
 * @property {Arg[]} args positional arguments
 * @property {Record<string, Arg>} named named arguments
 * @property {number} line
 * @property {string} [known] a call's: what a library calls the function, where the file has another name for it
 * @property {string} [as] the name the call's result is bound to
 * @property {string} [cls] the enclosing class
 * @property {string} [fn] the enclosing method or function, or the one an annotation is on
 * @property {(want: RegExp) => {args: Arg[], named: Record<string, Arg>}[]} [beside] the annotations of
 *   that name on the member this one is on, in order
 */

/** Grammar → the family whose adapter and rows read it. */
export const FAMILIES = {
  javascript: 'js', typescript: 'js', tsx: 'js', c_sharp: 'cs', java: 'java', kotlin: 'kt', python: 'py',
};

/**
 * Everything one family spells its own way, so the site readers stay the same for all: the node
 * types of a site's pieces, the fields of a member access, and the hooks below "Family hooks".
 * Rules go by these names within one family only: the same name means another thing in another
 * grammar.
 *
 * - `call(c, T)` what a call calls and its argument list
 * - `ann(a, T)` an annotation's name, its argument list, or the one node standing as its argument
 * - `host(a)` the declaration an annotation sits on
 * - `marks(host)` the annotations on a declaration; only a family with a `beside` row has it
 * - `member(m, T, consts)` a class member's own fields; only a family that reads members has it
 * - `group(c)`, `builder(c)`, `mount(c)` the name of the route group a call makes, what a call registers its
 *   routes on, and what it hands that on to
 * - `endpoint(c)`, `endpointGroup(c)`, `appPrefix(c)` the endpoint class a call sets a route of, the group of
 *   them it sets the prefix of, and the node of the prefix it gives them all
 * - `exports(root)` the names a module exports; only a family that reads exports has it
 */
const ADAPTERS = {
  js: {
    strings: ['string', 'template_string'], subst: ['template_substitution'], content: ['string_fragment', 'escape_sequence'],
    concat: 'binary_expression', names: ['identifier', 'member_expression', 'this'],
    arrays: ['array'], objects: ['object'], fns: ['arrow_function', 'function_expression', 'function'],
    classes: ['class_declaration', 'class', 'abstract_class_declaration'], calls: ['call_expression'], anns: ['decorator'],
    vars: ['variable_declarator', 'assignment_expression'], keys: ['pair', 'method_definition', 'shorthand_property_identifier'],
    access: { type: 'member_expression', obj: 'object', name: 'property' },
    call: fieldCall, ann: decoratorAnn, host: jsHost, exports: exportSites,
  },
  cs: {
    strings: ['string_literal', 'verbatim_string_literal', 'raw_string_literal', 'interpolated_string_expression'],
    subst: ['interpolation'], content: ['string_literal_content', 'string_content', 'escape_sequence'],
    concat: 'binary_expression', names: ['identifier', 'member_access_expression'],
    arrays: [], objects: [], fns: ['lambda_expression'],
    classes: ['class_declaration', 'record_declaration', 'struct_declaration'], calls: ['invocation_expression'], anns: ['attribute'],
    members: ['property_declaration', 'method_declaration'],
    access: { type: 'member_access_expression', obj: 'expression', name: 'name' },
    // C# drops the Attribute suffix when it is written
    call: fieldCall, ann: (a) => namedAnn(a, /Attribute$/), host: listHost, marks: csMarks, member: csMember, group: groupOf, builder: builderOf, mount: mountOf,
    endpoint: endpointOf, endpointGroup: endpointGroupOf, appPrefix: appPrefixOf,
  },
  java: {
    strings: ['string_literal'], subst: [], content: ['string_fragment', 'escape_sequence'],
    concat: 'binary_expression', names: ['identifier', 'field_access'],
    arrays: ['element_value_array_initializer'], objects: [], fns: ['lambda_expression'],
    classes: ['class_declaration', 'interface_declaration', 'record_declaration'], calls: ['method_invocation'], anns: ['annotation', 'marker_annotation'],
    call: javaCall, ann: (a) => namedAnn(a), host: listHost,
  },
  kt: {
    strings: ['string_literal', 'multiline_string_literal'], subst: ['interpolated_expression', 'interpolated_identifier'],
    content: ['string_content', 'character_escape_seq'],
    concat: 'additive_expression', names: ['simple_identifier', 'navigation_expression', 'this_expression'],
    arrays: ['collection_literal'], objects: [], fns: ['lambda_literal'],
    classes: ['class_declaration', 'object_declaration'], calls: ['call_expression'], anns: ['annotation'],
    // a call with a trailing lambda wraps the call written before the lambda
    wrapsCalls: true,
    call: ktCall, ann: ktAnn, host: ktHost,
  },
  py: {
    strings: ['string'], subst: ['interpolation'], content: ['string_content', 'escape_sequence'],
    concat: 'binary_operator', names: ['identifier', 'attribute'],
    arrays: ['list', 'tuple'], objects: [], fns: ['lambda'],
    classes: ['class_definition'], calls: ['call'], anns: ['decorator'], members: ['assignment'],
    access: { type: 'attribute', obj: 'object', name: 'attribute' },
    call: fieldCall, ann: decoratorAnn, host: (a) => a.parent?.childForFieldName('definition'), member: pyMember,
  },
};

// --- Arguments ---

const lit = (s) => ({ lit: s });

// `import.meta.env.X`, `process.env.X`: a build or process environment variable
function envName(n) {
  const m = /^(?:import\.meta\.env|process\.env)\.(\w+)$/.exec(n.text);
  return m ? m[1] : null;
}

/** Parts of a value standing inside a key: a constant's text, an env variable, or a substitution. */
function pieceOf(n, first, consts) {
  const env = envName(n);
  if (env) return [{ env }];
  if (consts.has(n.text)) return consts.get(n.text);
  // C# spells a name of the program: the last word of it
  const named = /^nameof\(\s*(?:[\w.]+\.)?(\w+)\s*\)$/.exec(n.text);
  if (named) return [lit(named[1])];
  // a value at the very start is a base the code computes; inside, a path parameter
  return [first ? { ref: 'const', name: n.text } : { param: n.text }];
}

/**
 * The parts of a key written as an expression: string text, substitutions in a template or a
 * concatenation; null when the expression is no key (a call, a number).
 */
function partsOf(n, T, consts, first = true) {
  const type = n.type;
  if (T.strings.includes(type)) {
    const out = [];
    let content = false;
    for (const c of n.namedChildren) {
      if (T.subst.includes(c.type)) {
        // C# keeps its braces and format as named nodes around the value
        // Kotlin's `$name` is the substitution node itself
        const value = c.namedChildCount ? c.namedChildren.find((x) => !/brace|format|alignment/.test(x.type)) : c;
        if (value) out.push(...pieceOf(value, first && !out.length, consts));
      } else if (T.content.includes(c.type)) {
        content = true;
        out.push(lit(c.text));
      }
    }
    // a string with no content node is empty, or a grammar keeps its text in the leaf
    if (!out.length && !content) out.push(lit(n.namedChildCount ? '' : n.text.replace(/^[@$]*"+|"+$/g, '')));
    return out;
  }
  if (type === T.concat) {
    if (n.child(1)?.type !== '+') return null;
    const left = partsOf(n.namedChildren[0], T, consts, first);
    const right = left && partsOf(n.namedChildren[n.namedChildCount - 1], T, consts, false);
    return right && [...left, ...right];
  }
  if (type === 'parenthesized_expression') return n.namedChildren[0] ? partsOf(n.namedChildren[0], T, consts, first) : null;
  if (T.names.includes(type)) return pieceOf(n, first, consts);
  return null;
}

/** @returns {Arg} with the node it was read from, for a row that keeps its key as an expression */
function argOfNode(n, T, consts) {
  return { ...readArg(n, T, consts), node: n };
}

function readArg(n, T, consts) {
  const parts = partsOf(n, T, consts);
  if (parts) return { parts };
  const type = n.type;
  if (type === 'parenthesized_expression' && n.namedChildren[0]) return readArg(n.namedChildren[0], T, consts);
  if (T.objects.includes(type)) {
    const obj = {};
    for (const p of n.namedChildren) {
      // `{ baseQuery }`: the option is the name itself
      if (p.type === 'shorthand_property_identifier') obj[p.text] = { parts: [{ ref: 'const', name: p.text }], node: p };
      if (p.type !== 'pair') continue;
      const k = p.childForFieldName('key');
      const key = T.strings.includes(k.type) ? partsOf(k, T, consts).map((x) => x.lit ?? '').join('') : k.text;
      obj[key] = argOfNode(p.childForFieldName('value'), T, consts);
    }
    return { obj };
  }
  if (T.fns.includes(type)) {
    const body = n.childForFieldName('body');
    const ret = body?.type === 'statement_block' || body?.type === 'block'
      ? body.namedChildren.find((c) => c.type === 'return_statement')?.namedChildren[0]
      : body;
    return { fn: true, ...(ret && { ret: argOfNode(ret, T, consts) }) };
  }
  if (T.arrays.includes(type)) return { arr: n.namedChildren.map((c) => argOfNode(c, T, consts)) };
  if (type === 'true') return { bool: true };
  // a call passed along, `dispatch(load())`: what it calls names it
  if (T.calls.includes(type)) return { other: true, call: flat(n.childForFieldName('function')?.text ?? '') };
  return { other: true };
}

/** Positional and named arguments of an argument list, whatever a family calls a named one. */
function argsOf(list, T, consts) {
  const args = [];
  const named = {};
  for (const a of list?.namedChildren ?? []) {
    if (a.type === 'comment') continue;
    const key = a.childForFieldName('name') ?? a.childForFieldName('key');
    const pair = ['keyword_argument', 'element_value_pair'].includes(a.type)
      || (key && a.namedChildCount > 1)
      // C#: `Name = "x"` in an attribute, `name: x` in a call; `x => …` is neither
      || (a.namedChildCount === 2 && /^(simple_)?identifier$/.test(a.namedChildren[0].type) && /^\s*(=(?!>)|:)/.test(a.text.slice(a.namedChildren[0].endIndex - a.startIndex)));
    if (pair) {
      const k = key ?? a.namedChildren[0];
      const v = a.childForFieldName('value') ?? a.namedChildren[a.namedChildCount - 1];
      named[k.text] = argOfNode(v, T, consts);
      continue;
    }
    // C#, Kotlin and some others wrap each argument
    const value = ['argument', 'attribute_argument', 'value_argument'].includes(a.type) ? a.namedChildren[a.namedChildCount - 1] : a;
    if (value) args.push(argOfNode(value, T, consts));
  }
  return { args, named };
}

// --- Adapters ---

const line = (n) => n.startPosition.row + 1;
const flat = (text) => text.replace(/\s+/g, '').replace(/\?\./g, '.');
const lastName = (text) => text.split('.').pop();

/** The name a call's result is bound to: `const api = …`, `router = …`, `var g = …`. */
function boundName(call) {
  let p = call.parent;
  while (p && ['await_expression', 'equals_value_clause'].includes(p.type)) p = p.parent;
  if (p?.type === 'variable_declarator') return (p.childForFieldName('name') ?? p.namedChildren[0])?.text;
  if (p?.type === 'assignment_expression' || p?.type === 'assignment') return p.childForFieldName('left')?.text;
  // Kotlin `val api = …`
  if (p?.type === 'property_declaration') return p.namedChildren.find((c) => c.type === 'variable_declaration')?.namedChildren[0]?.text;
  return undefined;
}

// Kotlin's grammar names no fields: a declaration's name is its first identifier child
const declName = (n) => (n.childForFieldName('name') ?? n.namedChildren.find((c) => /^(type|simple)_identifier$/.test(c.type)))?.text;

function enclosing(n, T) {
  for (let p = n.parent; p; p = p.parent) if (T.classes.includes(p.type)) return declName(p);
  return undefined;
}

/** A callee's own name and what it is called on. */
function calleeOf(f, T) {
  if (!f) return null;
  const type = f.type; // every read of it crosses into the parser
  if (type === 'identifier' || type === 'simple_identifier') return { name: f.text, recv: '' };
  if (type === 'generic_name') return { name: f.namedChildren[0].text, recv: '' };
  if (type === 'navigation_expression') {
    const name = f.namedChildren.at(-1)?.namedChildren.find((c) => c.type === 'simple_identifier')?.text;
    return name ? { name, recv: flat(f.namedChildren[0].text) } : null;
  }
  if (type !== T.access?.type) return null;
  const nameNode = f.childForFieldName(T.access.name);
  const name = nameNode?.type === 'generic_name' ? nameNode.namedChildren[0].text : nameNode?.text;
  return name ? { name, recv: flat(f.childForFieldName(T.access.obj)?.text ?? '') } : null;
}

/**
 * The rows that could take a site with these fields — all of them without a gate. Its arguments,
 * binding and class are read only when some row could.
 * @returns {object[]|null|false} null without a gate, false when no row could
 */
const candidates = (gate, who) => {
  if (!gate) return null;
  const rows = gate(who);
  return rows.length ? rows : false;
};

/** What a call calls and its argument list; null for a wrapper around a call, read where that call is written. */
function callOf(c, T) {
  if (T.wrapsCalls && c.namedChildren[0]?.type === 'call_expression') return null;
  return T.call(c, T);
}

function callSite(c, T, consts, gate, around) {
  const got = around.called.get(c.id);
  const who = got?.who;
  const rows = who && candidates(gate, who);
  if (rows === false || !who) return null;
  // after the gate: the parent is costly to reach, and most calls are turned away above
  if (c.parent?.type === 'decorator') return null; // read as the annotation it is
  let args;
  const read = () => {
    if (args) return args;
    const { list } = got;
    // a tagged template, gql`…`: the template is the one argument
    args = T.strings.includes(list?.type) ? { args: [argOfNode(list, T, consts)], named: {} } : argsOf(list, T, consts);
    return args;
  };
  let as;
  let cls;
  let origin;
  let settled;
  // the arguments, the binding and the class around are read only when a row asks: a row that
  // takes any `a.b()` bound by another rule turns most calls away before their arguments
  return {
    site: 'call', ...who, line: line(c), rows,
    get args() { return read().args; },
    get named() { return read().named; },
    get as() { return (as ??= [boundName(c)])[0]; },
    get cls() { return (cls ??= [enclosing(c, T)])[0]; },
    outer: (want) => outerCalls(c, T, consts, around, want),
    get group() { return T.group?.(c); },
    get builder() { return T.builder?.(c); },
    get mount() { return T.mount?.(c); },
    get endpoint() { return T.endpoint?.(c); },
    get endpointGroup() { return T.endpointGroup?.(c); },
    get appPrefix() { const n = T.appPrefix?.(c); return n && argOfNode(n, T, consts); },
    get origin() { return (origin ??= [originOf(c.childForFieldName('function'))])[0]; },
    get settled() { return (settled ??= [settledInFile(this.origin, around.rules)])[0]; },
    isOf: (library, got) => verdictOf(library, got, who.name, around.rules),
  };
}

/**
 * The calls a call is passed into, however deep in their arguments, innermost first — the routes
 * a nested route config entry sits under. Read only when a row asks.
 */
function outerCalls(c, T, consts, around, want) {
  // asked for calls of one pattern: a file that makes none has none around any site
  if (want && !around.makes(want)) return [];
  const out = [];
  for (let p = c.parent; p; p = p.parent) {
    if (!T.calls.includes(p.type)) continue;
    // the sites of one file share the calls around them: each is read once
    if (!around.calls.has(p.id)) around.calls.set(p.id, aroundCall(p, T, consts));
    const a = around.calls.get(p.id);
    // a Kotlin wrapper around a call this one sits in: that call was met already
    if (a.wraps !== undefined && c.startIndex < a.wraps) continue;
    // inside the callee, not an argument
    if (a.listStart === undefined || c.startIndex < a.listStart || !a.entry) continue;
    out.push(a.entry);
  }
  return out;
}

/**
 * What the sites of one file share about the calls around them: each call read once, and every
 * callee the file names — known only once its calls were read as sites.
 * @param {boolean} readsCalls whether the file's calls are read as sites at all
 * @param {import('./pack-rows.mjs').Rules} rules
 */
function aroundOf(readsCalls, rules) {
  const callees = new Set();
  const asked = new Map();
  return {
    rules,
    calls: new Map(),
    // per call node id, what it calls (callOf), read for every call before any site
    called: new Map(),
    // a JS key's object and the pair key that object is the value of, filled in by the walk:
    // asking a node for its parent costs far more than this
    homes: new Map(),
    holders: new Map(),
    callees,
    makes: (pattern) => {
      if (!readsCalls) return true;
      if (!asked.has(pattern)) asked.set(pattern, [...callees].some((c) => pattern.test(c)));
      return asked.get(pattern);
    },
  };
}

/** A call as the calls inside its arguments see it; its own arguments are read on demand. */
function aroundCall(p, T, consts) {
  const first = p.namedChildren[0];
  const { who, list } = T.call(p, T);
  let got;
  const read = () => (got ??= argsOf(list, T, consts));
  return {
    wraps: first?.type === 'call_expression' ? first.endIndex : undefined,
    listStart: list?.startIndex,
    entry: who && { ...who, as: boundName(p), get args() { return read().args; }, get named() { return read().named; } },
  };
}

/** What an annotation sits on: the class it marks, or the member and the class around it. */
function targetOf(a, T) {
  const host = T.host(a);
  if (!host) return null;
  const name = declName(host);
  if (T.classes.includes(host.type)) return { on: 'class', cls: name };
  return { on: 'member', fn: name, cls: enclosing(host, T) };
}

function annSite(a, T, consts, gate) {
  const got = T.ann(a, T);
  if (!got?.who) return null;
  const rows = candidates(gate, got.who);
  if (rows === false) return null;
  const target = targetOf(a, T);
  if (!target) return null;
  const args = got.arg ? { args: [argOfNode(got.arg, T, consts)], named: {} } : argsOf(got.list, T, consts);
  // read only when a row asks
  const beside = (want) => (T.marks?.(T.host(a)) ?? []).map((m) => T.ann(m, T))
    .filter((m) => want.test(m.who.name)).map((m) => argsOf(m.list, T, consts));
  return { site: 'ann', ...got.who, ...args, line: line(a), rows, ...target, beside };
}

function memberSite(m, T, consts) {
  const cls = enclosing(m, T);
  if (!cls) return null;
  const got = T.member(m, T, consts);
  return got && { site: 'member', recv: '', args: [], named: {}, ...got, line: line(m), cls };
}

// --- Family hooks ---

/** A call naming its callee in a `function` field and its arguments in `arguments`, looked up when read. */
function fieldCall(c, T) {
  return { who: calleeOf(c.childForFieldName('function'), T), get list() { return c.childForFieldName('arguments'); } };
}

function javaCall(c) {
  return { who: { name: c.childForFieldName('name').text, recv: flat(c.childForFieldName('object')?.text ?? '') }, list: c.childForFieldName('arguments') };
}

/** A Kotlin call; the wrapper a trailing lambda makes reads as the call written before the lambda. */
function ktCall(c, T) {
  const [f, suffix] = c.namedChildren;
  if (f?.type === 'call_expression') return ktCall(f, T);
  return { who: calleeOf(f, T), list: suffix?.namedChildren.find((x) => x.type === 'value_arguments') ?? null };
}

/** A decorator: a call, or a bare name. */
function decoratorAnn(a, T) {
  const inner = a.namedChildren.find((c) => c.type !== 'comment');
  if (!inner) return null;
  return T.calls.includes(inner.type) ? fieldCall(inner, T) : { who: calleeOf(inner, T), list: null };
}

/** An annotation with a `name` field, maybe qualified, and its arguments in a field or a list. */
function namedAnn(a, suffix) {
  const name = lastName(a.childForFieldName('name')?.text ?? '');
  return {
    who: { name: suffix ? name.replace(suffix, '') : name, recv: '' },
    list: a.childForFieldName('arguments') ?? a.namedChildren.find((c) => c.type === 'attribute_argument_list'),
  };
}

function ktAnn(a) {
  const inv = a.namedChildren.find((c) => c.type === 'constructor_invocation');
  const type = (inv ?? a).namedChildren.find((c) => c.type === 'user_type');
  const list = inv?.namedChildren.find((c) => c.type === 'value_arguments') ?? null;
  // `@RequestMapping("/x")` misparsed ahead of a top-level class: its argument is the parenthesized expression after it
  const next = a.nextNamedSibling;
  const misparsed = !list && a.parent?.type === 'prefix_expression' && next?.type === 'parenthesized_expression';
  return {
    who: { name: type?.namedChildren.filter((c) => c.type === 'type_identifier').at(-1)?.text ?? '', recv: '' },
    list,
    ...(misparsed && { arg: next }),
  };
}

/** An attribute sits in an attribute_list, an annotation in modifiers: the declaration is above that. */
function listHost(a) {
  return a.parent?.parent;
}

/** The attributes of a C# declaration, whether they share a list or not. */
function csMarks(host) {
  return host.namedChildren.filter((c) => c.type === 'attribute_list')
    .flatMap((l) => l.namedChildren.filter((c) => c.type === 'attribute'));
}

function jsHost(a) {
  let host = a.parent;
  // `@Controller() export class …`: the decorator belongs to the exported class
  if (host?.type === 'export_statement') host = host.childForFieldName('declaration');
  if (host?.type === 'class_body') {
    let next = a.nextNamedSibling;
    while (next?.type === 'decorator') next = next.nextNamedSibling;
    host = next;
  }
  return host;
}

function ktHost(a) {
  let host = a.parent;
  // annotations before a top-level declaration may parse as an expression ahead of it
  if (host?.type === 'prefix_expression') {
    while (host.parent?.type === 'prefix_expression') host = host.parent;
    host = host.nextNamedSibling;
  } else host = host?.parent; // modifiers
  return /^(class|object|function|property)_declaration$/.test(host?.type ?? '') ? host : null;
}

/** Only an assignment written straight in the class body. */
function pyMember(m, T, consts) {
  if (m.parent?.parent?.parent?.type !== 'class_definition') return null;
  const left = m.childForFieldName('left');
  const right = m.childForFieldName('right');
  if (left?.type !== 'identifier' || !right) return null;
  return { on: 'field', name: left.text, args: [argOfNode(right, T, consts)] };
}

function csMember(m) {
  if (m.type === 'method_declaration') {
    const extension = extensionOf(m);
    if (extension) return { on: 'extension', name: m.childForFieldName('name')?.text, extension };
    // what other code can reach: a C# method is private unless it says otherwise
    if (!m.children.some((c) => c.type === 'modifier' && c.text === 'public')) return null;
    return { on: 'method', name: m.childForFieldName('name')?.text };
  }
  const type = m.childForFieldName('type');
  const typeName = type?.type === 'generic_name' ? type.namedChildren[0].text : lastName(type?.text ?? '');
  const typeArgs = type?.type === 'generic_name'
    ? (type.namedChildren.find((c) => c.type === 'type_argument_list')?.namedChildren ?? []).map((c) => lastName(c.text))
    : [];
  return { on: 'field', name: m.childForFieldName('name')?.text, type: typeName, typeArgs };
}

/** The names a JS module exports at its top level — `default` for its default export. */
function exportSites(root) {
  const sites = [];
  const add = (name, n) => name && sites.push({ site: 'export', name, recv: '', args: [], named: {}, line: line(n) });
  for (const e of root.namedChildren) {
    if (e.type !== 'export_statement') continue;
    if (e.children.some((c) => c.type === 'default')) {
      add('default', e);
      continue;
    }
    const d = e.childForFieldName('declaration');
    const type = d?.type;
    if (type === 'lexical_declaration' || type === 'variable_declaration') {
      for (const v of d.namedChildren) if (v.type === 'variable_declarator') add(v.childForFieldName('name')?.text, v);
    } else if (d) add(d.childForFieldName('name')?.text, d);
    for (const s of e.namedChildren.find((c) => c.type === 'export_clause')?.namedChildren ?? []) {
      add((s.childForFieldName('alias') ?? s.childForFieldName('name'))?.text, s);
    }
  }
  return sites;
}

/** String constants a file names its keys with, `const BASE = '/api'`. */
function constsOf(declarators, T) {
  const consts = new Map();
  for (const d of declarators) {
    const v = d.childForFieldName('value') ?? d.namedChildren[d.namedChildCount - 1];
    const name = d.childForFieldName('name') ?? d.namedChildren[0];
    if (!v || v === name || name?.type !== 'identifier') continue;
    if (T.strings.includes(v.type)) {
      const parts = partsOf(v, T, new Map());
      if (parts?.every((p) => 'lit' in p || 'env' in p)) consts.set(name.text, parts);
    }
  }
  return consts;
}

/**
 * A property of a JS object literal: its key is the name, its value the one argument, `type` what
 * the value is — the called name for a call, `name` for a bare name, `fn` for a function — and
 * `cls` the key of the object it sits in (`Query` in `{ Query: { user() {} } }`).
 */
function keySite(n, T, consts, gate, around) {
  let name;
  let value = null;
  let type;
  // a node's type and text cross into the parser on every read, and most pairs are turned away
  const nodeType = n.type;
  if (nodeType === 'shorthand_property_identifier') {
    name = n.text;
    type = 'name';
  } else if (nodeType === 'method_definition') {
    name = n.childForFieldName('name')?.text;
    type = 'fn';
  } else {
    const k = n.childForFieldName('key');
    const keyText = k?.text;
    name = T.strings.includes(k?.type) ? keyText.slice(1, -1) : keyText;
    value = n.childForFieldName('value');
    if (!value) return null;
    const valueType = value.type;
    // the walk meets a pair before the object it holds, so the object's keys find their holder here
    if (valueType === 'object') around.holders.set(value.id, keyText);
    if (T.calls.includes(valueType)) type = calleeOf(value.childForFieldName('function'), T)?.name ?? '';
    else if (valueType === 'identifier') type = 'name';
    else if (T.fns.includes(valueType)) type = 'fn';
    else type = valueType;
  }
  const home = around.homes.get(n.id);
  if (!name || home === undefined) return null;
  const holder = around.holders.get(home);
  const rows = candidates(gate, { name, recv: '', type, cls: holder });
  if (rows === false) return null;
  const args = [type === 'name' && !value ? { parts: [{ ref: 'const', name }] } : value ? argOfNode(value, T, consts) : { fn: true }];
  return { site: 'key', name, recv: '', args, named: {}, line: line(n), type, cls: holder, rows, outer: (want) => outerCalls(n, T, consts, around, want) };
}

/** A JS variable given a value where it is declared or assigned: `let url_ = base + "/x"`. */
function varSite(n, T, consts, gate) {
  const name = n.childForFieldName(n.type === 'variable_declarator' ? 'name' : 'left');
  let value = n.childForFieldName(n.type === 'variable_declarator' ? 'value' : 'right');
  const rows = name?.type === 'identifier' && value ? candidates(gate, { name: name.text, recv: '' }) : false;
  if (rows === false) return null;
  // `` `/pet/{petId}`.replace(…) ``: the template a generator fills in is the key
  while (value.type === 'call_expression' && /\.replace(All)?$/.test(value.childForFieldName('function')?.text ?? '')) {
    value = value.childForFieldName('function').childForFieldName('object');
  }
  return { site: 'var', name: name.text, recv: '', args: [argOfNode(value, T, consts)], named: {}, line: line(n), rows };
}

/**
 * What one family's files are read for, worked out once for the packs that hold: its rows, the site kinds they
 * read with a reader for each node type, and every node type the walk must bring.
 */
const plans = new WeakMap();
function planOf(family, rules) {
  if (!plans.has(rules)) plans.set(rules, new Map());
  const own = plans.get(rules);
  if (!own.has(family)) {
    const T = ADAPTERS[family];
    const rows = [...ROWS, ...rules.rows].filter((r) => r.langs.includes(family));
    const kinds = new Set(rows.map((r) => r.match.site));
    const readers = [['call', T.calls, callSite], ['ann', T.anns, annSite], ['member', T.members, memberSite], ['var', T.vars, varSite], ['key', T.keys, keySite]]
      .filter(([kind, types]) => kinds.has(kind) && types?.length);
    const byType = new Map();
    readers.forEach(([kind, types, fn], rank) => {
      for (const t of types) (byType.get(t) ?? byType.set(t, []).get(t)).push({ rank, fn, kind });
    });
    // the declarators naming constants, the objects a key's home is read from, and what is read of the functions of JS
    const keys = readers.some(([kind]) => kind === 'key');
    const types = [...new Set([...byType.keys(), 'variable_declarator', ...(keys ? ['object'] : []), ...(family === 'js' ? IN_BODY : [])])];
    // rows taking a receiver another rule bound; such a rule made only of call rows binds nothing in
    // a file none of whose calls its callees name
    const fromRows = rows.filter((r) => r.match.from);
    const binders = new Map([...new Set(fromRows.flatMap((r) => r.match.from))].map((rule) => {
      const rs = rows.filter((r) => r.rule === rule);
      const limited = rs.length && rs.every((r) => r.match.site === 'call' && r.match.callee);
      return [rule, limited ? new RegExp(rs.map((r) => `(?:${r.match.callee})`).join('|')) : null];
    }));
    own.set(family, {
      rules, T, rows, kinds, readers, byType, keys, types, fromRows, binders,
      gates: gatesOf(rows), without: new Map(), callTypes: new Set(kinds.has('call') ? T.calls : []),
    });
  }
  return own.get(family);
}

/**
 * The node types the point reader walks for a grammar's files, to share one walk with another reader.
 * @param {string} grammar
 * @param {import('./pack-rows.mjs').Rules} [rules]
 * @returns {string[]} empty when the grammar holds no points
 */
export function pointTypes(grammar, rules = rulesFor(BUILT_IN_PACKS)) {
  const family = FAMILIES[grammar];
  return family ? planOf(family, rules).types : [];
}

/**
 * What libraries call the functions a file has names of its own for: renamed in an import, reached through the whole
 * module, or returned by one of theirs and kept (`const send = useDispatch()` is `useDispatch()`).
 * @param {{binds: Map<string, string>, renames: Map<string, string>}} imports
 * @param {object[]} declarators
 * @param {import('./pack-rows.mjs').Rules} rules
 * @returns {((who: {name: string, recv: string}) => string|undefined)|null} null for a file with no such name
 */
function knownNames({ binds, renames }, declarators, { isLibrary, returning: gives, throughDefault }) {
  const known = new Map();
  const defaults = new Map();
  const whole = new Set();
  const returning = new Map();
  for (const [name, spec] of binds) {
    if (!isLibrary(spec)) continue;
    const orig = renames.get(name) ?? name;
    if (orig === '*') whole.add(name);
    else if (orig === 'default') defaults.set(name, spec);
    else if (orig !== name) known.set(name, orig);
    if (gives.has(orig)) returning.set(name, orig);
  }
  for (const d of returning.size ? declarators : []) {
    const value = d.childForFieldName('value');
    const from = value?.type === 'call_expression' && returning.get(value.childForFieldName('function').text);
    const name = from && d.childForFieldName('name');
    if (name?.type === 'identifier') known.set(name.text, `${from}()`);
  }
  if (!known.size && !whole.size && !defaults.size) return null;
  return ({ name, recv }) => (!recv ? known.get(name) : whole.has(recv) ? name : defaults.has(recv) ? throughDefault(defaults.get(recv), name) : undefined);
}

/**
 * The sites of the kinds a file's rows read, in document order.
 * @param {{nodes: object[], types: string[]}} walk the tree's nodes in document order with their
 *   types; it may hold types of no interest here
 * @param {Parameters<typeof knownNames>[0]} [imports]
 */
function sitesOf(root, plan, { nodes, types }, imports) {
  const { T, kinds, readers, byType, keys, callTypes } = plan;
  const declarators = nodes.filter((_, i) => types[i] === 'variable_declarator');
  const consts = constsOf(declarators, T);
  const knownAs = imports && knownNames(imports, declarators, plan.rules);
  const around = aroundOf(kinds.has('call'), plan.rules);
  // every call first: which callees the file names decides which rows can take any site
  for (let at = 0; at < nodes.length; at++) {
    if (!callTypes.has(types[at])) continue;
    const got = callOf(nodes[at], T);
    if (!got) continue;
    const known = got.who && knownAs?.(got.who);
    if (known) got.who.known = known;
    around.called.set(nodes[at].id, got);
    if (got.who) around.callees.add(callee(got.who));
  }
  const gates = gatesFor(plan, around.callees);
  const found = [];
  for (let at = 0; at < nodes.length; at++) {
    const n = nodes[at];
    const t = types[at];
    // parents come before their children: an object's keys learn their home before they are read
    if (keys && t === 'object') for (const c of n.namedChildren) around.homes.set(c.id, n.id);
    const read = byType.get(t);
    if (!read) continue;
    for (const { rank, fn, kind } of read) {
      const s = fn(n, T, consts, gates.get(kind), around);
      if (s) found.push({ s, rank, at });
    }
  }
  const exports = kinds.has('export') && T.exports ? T.exports(root).map((s, at) => ({ s, rank: readers.length, at })) : [];
  // by line, then in the order the kinds were once read one after another
  return [...found, ...exports].sort((a, b) => a.s.line - b.s.line || a.rank - b.rank || a.at - b.at).map((x) => x.s);
}

// --- Rows ---

const written = (s) => (s.recv ? `${s.recv}.${s.name}` : s.name);
const callee = (s) => s.known ?? written(s);

/** The argument a row's `key` or option names: a position, a named argument, or an option of an object argument. */
function argOf(s, key) {
  if (Array.isArray(key)) {
    const found = key.map((k) => argOf(s, k));
    // an option not written out says more than the object it is in
    return found.find((a) => first(a)?.parts) ?? found.find((a) => a && !a.obj) ?? found.find(Boolean);
  }
  if (typeof key === 'number') return s.args[key];
  if (s.named[key]) return s.named[key];
  return s.args.find((a) => a.obj?.[key])?.obj[key];
}

// a bare name passed or called on: `router` in `app.use('/x', router)`
const nameIn = (a) => (a?.parts?.length === 1 && a.parts[0].ref ? a.parts[0].name : undefined);

function nameOf(s, how) {
  if (!how) return undefined;
  if (Array.isArray(how)) return how.map((h) => nameOf(s, h)).find(Boolean);
  if (how === '$as') return s.as;
  if (how === '$recv') return s.recv || undefined;
  if (how === '$group') return s.group;
  if (how === '$builder') return s.builder?.name;
  if (how === '$extension') return s.extension;
  if (how === '$mount') return s.mount?.base;
  if (how === '$mounted') return s.mount?.onto;
  if (how === '$endpoint') return s.endpoint?.cls;
  if (how === '$endpointGroup') return s.endpointGroup?.name;
  if (how === '$endpointParent') return s.endpointGroup?.parent;
  if (how === '$cls') return s.cls;
  if (how === '$typeArg0') return s.typeArgs?.[0];
  // `b.Entity<Order>().ToTable(…)`: the type argument written on the receiver
  if (how === '$recvType') {
    const t = /<([\w.]+)>/.exec(s.recv)?.[1];
    return t && lastName(t);
  }
  const arg = /^\$arg(\d)$/.exec(how);
  if (arg) return nameIn(s.args[Number(arg[1])]);
  if (how.startsWith('$opt:')) return nameIn(argOf(s, how.slice(5)));
  // the nearest call around this one the pattern names: what it is called on, or else what it is bound to
  if (how.startsWith('$outer:')) {
    const want = re(how.slice(7));
    const o = s.outer?.(want).find((c) => want.test(callee(c)));
    return o && (o.recv || o.as);
  }
  return how;
}

/** The argument of a `written` row: the first with text of its own, or an empty key for a handler alone. */
function writtenArg(s, key) {
  const text = [...s.args, ...Object.values(s.named)].find((a) => first(a)?.parts?.some((p) => 'lit' in p));
  if (text) return text;
  const alone = s.args.length === 1 && !Object.keys(s.named).length && (nameIn(s.args[0]) || s.args[0]?.fn);
  return alone ? { parts: [] } : argOf(s, key);
}

// a name that is what the point is about: the row does not apply without it
const needed = (how) => (Array.isArray(how) ? how.every(needed) : /^\$(arg\d|opt:|outer:|endpoint(Group)?$)/.test(how ?? ''));

function methodOf(s, how) {
  if (!how) return undefined;
  // Express `all`: any method
  if (how === '$name') return s.name.toLowerCase() === 'all' ? '*' : s.name.toUpperCase();
  if (how.startsWith('opt:')) {
    const [opt, fallback] = how.slice(4).split('|');
    const a = first(argOf(s, opt));
    // a string, or an enum member: `RequestMethod.POST`
    const one = a?.parts?.length === 1 ? a.parts[0] : null;
    const text = one?.lit ?? (one?.name && lastName(one.name));
    return (text || fallback).toUpperCase();
  }
  // the verb a route annotation is named after: `HttpGet`, `GetMapping`, `Get`, `get`
  if (how === '$verb') {
    const verb = /^(?:Http|Map)?(get|post|put|patch|delete|head|options|all|fallback)(?:Mapping)?$/i.exec(s.name)?.[1];
    if (!verb) return undefined;
    return /^(all|fallback)$/i.test(verb) ? '*' : verb.toUpperCase();
  }
  return how;
}

/** The method of a request of JS among its options, as an expression where it is not written out; undefined where it is, or is not said. */
function methodToFollow(s, how) {
  if (!how?.startsWith('opt:')) return undefined;
  const a = first(argOf(s, how.slice(4).split('|')[0]));
  const one = a?.parts?.length === 1 ? a.parts[0] : null;
  if (!a?.node || one?.lit !== undefined) return undefined;
  return keptKey(exprOf(a.node, scopeAt(a.node)));
}

/** A point with its method as the options of the call say it: `*` where only the run knows. */
function withMethod(p, s, how) {
  const said = methodToFollow(s, how);
  if (said === undefined) return p;
  return said ? { ...p, method: '*', methodKey: said } : { ...p, method: '*', conf: 'inferred' };
}

// of several values (`path = {"/a", "/b"}`), the first stands for the point
const first = (a) => (a?.arr ? a.arr[0] : a);

const compiled = new Map();
const re = (src) => {
  if (!compiled.has(src)) compiled.set(src, new RegExp(src));
  return compiled.get(src);
};

function matches(row, s, boundBy, path) {
  const m = row.match;
  if (m.site !== s.site) return false;
  if (m.file && !re(m.file).test(path)) return false;
  if (m.callee && !re(m.callee).test(callee(s))) return false;
  if (m.from && !m.from.includes(boundBy.get(s.recv))) return false;
  if (m.on && m.on !== s.on) return false;
  if (m.within && !re(m.within).test(s.cls ?? '')) return false;
  if (m.type && !re(m.type).test(s.type ?? '')) return false;
  if (m.args && !re(m.args).test(s.args.map((a) => nameIn(a) ?? '').join(','))) return false;
  return true;
}

/**
 * A file route's URL and method, from the `path` and `verb` groups of the row's `file` pattern:
 * an `index` file names its directory.
 */
function fileRoute(row, path) {
  const g = re(row.match.file).exec(path)?.groups ?? {};
  const url = `/${g.path ?? ''}`.replace(/\/index$/, '').replace(/\/$/, '');
  return { parts: [lit(url)], method: g.verb?.toUpperCase() };
}

/**
 * The root type and first root field of a GraphQL operation, `Query.user`; null for a document
 * with no operation (fragments only). An alias names the result, not the field.
 */
function graphqlRoot(text) {
  const doc = text.replace(/#[^\n]*/g, '');
  const op = /(?:^|[^\w$])(query|mutation|subscription)\b[^{]*\{\s*(?:\w+\s*:\s*)?(\w+)/.exec(doc);
  if (op) return `${op[1][0].toUpperCase()}${op[1].slice(1)}.${op[2]}`;
  // `{ user { id } }`: the shorthand query
  const bare = /^\s*\{\s*(?:\w+\s*:\s*)?(\w+)/.exec(doc);
  return bare ? `Query.${bare[1]}` : null;
}

/** A key joined under the first-argument keys of the calls around it that `nest` names. */
function nested(parts, s, nest) {
  const chain = s.outer().filter((o) => re(nest).test(o.name)).map((o) => first(o.args[0])?.parts).filter((p) => p?.length);
  const keys = [...chain.reverse(), ...(parts.length ? [parts] : [])];
  return keys.flatMap((k, i) => (i ? [lit('/'), ...k] : k));
}

/** The parts of one cell: a slash in its text parts no cells. */
const inCell = (parts) => parts.map((p) => ('lit' in p ? lit(p.lit.replaceAll('/', INNER)) : p));

/**
 * A key written as an array, one segment per element: a name past the first is a parameter, and
 * so is an object (`{ id }`) or anything else; a key that is not an array is spelled as written,
 * or stands as a reference when it cannot be.
 */
function segmentParts(a, cells) {
  const whole = (ps) => (cells ? inCell(ps) : ps);
  if (!a?.arr) return a?.parts ? whole(a.parts) : [{ ref: 'expr', name: '?' }];
  return a.arr.flatMap((e, i) => {
    let ps;
    if (e.parts) ps = whole(i ? e.parts.map((p) => (p.ref ? { param: p.name } : p)) : e.parts);
    else ps = [{ param: e.obj ? `{${Object.keys(e.obj).join(',')}}` : cells && namesId(e.node) ? 'id' : '?' }];
    return i ? [lit('/'), ...ps] : ps;
  });
}

/** The options made elsewhere that a call is given in place of a key, as an expression; undefined where it is given none. */
function optionsOf(row, s) {
  const [a] = s.args;
  // a tagged template is a text, whatever its tag makes of it
  if (!a?.node || a.node.childForFieldName('arguments')?.type === 'template_string') return undefined;
  // a name passed to a function many libraries have may be anything
  if (nameIn(a)) { if (!s.recv && s.isOf(row.library, s.settled) !== 'yes') return undefined; }
  else if (!a.call && !(a.obj && a.node.namedChildren.some((c) => c.type === 'spread_element'))) return undefined;
  return keptOptions(exprOf(a.node, scopeAt(a.node)));
}

/** Whether a URL is written out but for values, each a segment of its own or in the query string. */
function ownPath(parts) {
  if (!parts?.[0]?.lit) return false;
  const at = parts.findIndex((p) => !('lit' in p) || /[?#]/.test(p.lit));
  return at < 0 || 'lit' in parts[at] || (parts[at - 1].lit.endsWith('/') && parts[at - 1].lit !== '/');
}

/** What the function around a request sends of what it is given; undefined where its URL is its own. */
function wrapsAt(s, a, method) {
  const own = method?.startsWith('opt:') ? argOf(s, 'method') : null;
  const passed = Boolean(method?.startsWith('opt:')) && !own
    && [...s.args.slice(1), ...(a.node.type === 'spread_element' ? [a] : [])].some((o) => !o.obj || o.node.namedChildren.some((c) => c.type === 'spread_element'));
  return wrapsOf(a.node, { method: own && !own.parts?.[0]?.lit ? own.node : null, passed }) ?? undefined;
}

/** The key as an expression, where another place of the file or the repo may tell more of it; null where it says all there is. */
function followed(a, parts, url = false) {
  if (parts.length && parts.every((p) => 'lit' in p || 'env' in p)) return null;
  const kept = keptKey(exprOf(a.node, scopeAt(a.node)));
  const e = url ? pathOnly(kept) : kept;
  return leads(e) || (e && !parts[0]?.lit && !parts[0]?.env) ? e : null;
}

/**
 * The state path a selector function returns, past its parameter: `(s) => s.todos.items` →
 * `todos/items`; a method called at the end is not part of it. Null for anything but a function.
 */
function selectedPath(a) {
  const ret = a?.fn ? a.ret : null;
  const name = nameIn(ret)?.replace(/\?\./g, '.');
  const names = name ? name.split('.').slice(1) : (ret?.call ?? '').split('.').slice(1, -1);
  return names.join('/') || null;
}

/** The key the fields of an element make, as an expression, where the first is a name to be followed. */
function eachKey([head, ...rest]) {
  if (!head?.node || head.parts?.some((p) => 'lit' in p)) return null;
  const read = (a) => exprOf(a.node, scopeAt(a.node));
  const from = read(head);
  return leads(from) ? keptKey({ list: [from, ...rest.filter(Boolean).map((a) => (a.node ? read(a) : null))] }) : null;
}

/**
 * `each`: a point for every element of an array key, a function's returned one included. An
 * object element is keyed by the fields `each` names, in order; one that names fewer — a string
 * gives the first field alone — reaches every key under its own when the row's `prefix` is `partial`.
 */
function eachPoint(row, s, path) {
  const t = row.take;
  let a = argOf(s, t.key);
  if (a?.fn) a = a.ret;
  if (!a) return null;
  return (a.arr ?? [a]).flatMap((e) => {
    let parts = [{ ref: 'expr', name: '?' }];
    let partial = false;
    const cell = (ps) => (row.compare === 'cells' ? inCell(ps) : ps);
    if (e.parts) [parts, partial] = [cell(e.parts), t.each.length > 1];
    else if (e.obj) {
      const fields = t.each.map((f) => e.obj[f]?.parts && cell(e.obj[f].parts));
      partial = fields.some((f) => !f);
      parts = fields.filter(Boolean).flatMap((ps, i) => (i ? [lit('/'), ...ps.map((p) => (p.ref ? { param: p.name } : p))] : ps));
    }
    const one = { ...row, take: { ...t, each: undefined, key: 0, prefix: t.prefix === 'partial' && partial } };
    const key = eachKey(e.obj ? t.each.map((f) => e.obj[f]) : [e]);
    const p = pointOf(one, { ...s, args: [{ parts: key ? [] : parts }], named: {} }, path);
    return p ? [{ ...p, ...(key && { key }) }] : [];
  });
}

/** A point for every URL an endpoint is given, under every verb: the call's own, or those `Verbs` names. */
function endpointPoints(row, s, path) {
  const { endpoint } = s;
  if (!endpoint) return null;
  const { endpoint: _, ...take } = row.take;
  const methods = methodOf(s, take.method) ? [take.method] : endpoint.verbs.length ? endpoint.verbs : ['*'];
  return s.args.filter((a) => !a.fn).flatMap((a) => methods.flatMap((method) => {
    const p = pointOf({ ...row, take: { ...take, method } }, { ...s, args: [a.parts ? a : { parts: [{ ref: 'expr', name: '?' }] }], named: {} }, path);
    return p ? [{ ...p, ...(Object.keys(endpoint.under).length && { under: endpoint.under }) }] : [];
  }));
}

const bare = (s) => !s.args.length && !Object.keys(s.named).length;

/** The point a row makes of a site — several for an `each` or a `beside` row — or null when the site lacks what the row takes. */
function pointOf(row, s, path) {
  const t = row.take;
  if (row.role === 'noted') return { kind: row.kind, role: row.role, parts: [], line: s.line, conf: 'fact', rule: row.rule };
  if (t.each) return eachPoint(row, s, path);
  if (t.endpoint) return endpointPoints(row, s, path);
  if (t.besideOf && s.beside(re(t.besideOf)).some(bare)) return null;
  const keys = t.beside && bare(s) ? s.beside(re(t.beside)) : [];
  if (keys.length) return keys.flatMap((k) => pointOf(row, { ...s, ...k, beside: () => [] }, path) ?? []);
  let parts = [];
  let key = null;
  let maybe = false;
  let wraps;
  if (row.role === 'escape') parts = [lit(s.name)];
  else if (t.appPrefix) parts = s.appPrefix ? s.appPrefix.parts ?? [{ ref: 'expr', name: '?' }] : [];
  else if (t.unsaid) parts = [{ ref: 'expr', name: s.name }];
  const route = t.key === '$file' ? fileRoute(row, path) : null;
  // `in`: the key and method are in what a function option returns
  const ret = t.in === undefined ? undefined : argOf(s, t.in)?.ret;
  if (t.in !== undefined && !ret) return null;
  const from = ret ? { ...s, args: [ret], named: {} } : s;
  if (route) parts = route.parts;
  else if (typeof t.key === 'string' && t.key.startsWith('$')) {
    // a key spelled from the site's own names: `$name`, `$cls.$name`
    // `$tail` the receiver past its root: `trpc.user.get` → `user/get`
    const names = { ...s, tail: s.recv.split('.').slice(1).join('/') };
    let missing = false;
    const text = t.key.replace(/\$(name|cls|fn|tail)/g, (_, k) => names[k] || ((missing = true), ''));
    if (missing) return null;
    parts = text ? [lit(text)] : [];
  } else if (t.key !== undefined && t.selector) {
    const path = selectedPath(argOf(from, t.key));
    if (!path) return null;
    parts = [lit(path)];
  } else if (t.key !== undefined && t.ref) {
    // a document passed by name: the name, without the module it was reached through
    const name = nameIn(first(argOf(from, t.key)));
    if (!name) return null;
    parts = [lit(lastName(name))];
  } else if (t.key !== undefined && t.named) {
    const a = argOf(from, t.key);
    // a function of the repository may be told where to send it first: `dispatch(page, { type })`
    const type = a?.obj?.type ?? argOf(from, 'type');
    if (!nameIn(a) && !a?.call && !type && a?.node.type !== 'new_expression') return null;
    key = keptAction(exprOf((type ?? a).node, scopeAt(a.node)));
    if (!key) parts = [{ ref: 'expr', name: nameIn(a) ?? a.call ?? '?' }];
  } else if (t.key !== undefined && t.segments) {
    const a = argOf(from, t.key);
    const options = a || !t.options ? undefined : optionsOf(row, s);
    if (!a && options === undefined && !t.optional) return null;
    // options that name no key say something else of what is meant, which is not all there is
    parts = a || options === null || (t.options && options === undefined && s.args.length) ? segmentParts(a, row.compare === 'cells') : [];
    key = a?.node && row.langs.includes('js') ? followed(a, parts) : options ?? null;
    if (key) parts = [];
  } else if (t.key !== undefined) {
    const a = first(t.written ? writtenArg(from, t.key) : argOf(from, t.key));
    const found = a?.parts;
    if (a?.node && row.kind === 'http' && row.langs.includes('js') && !row.tokens && !t.tail) key = followed(a, found ?? [], true);
    if (!mayBeUrl(key)) key = null;
    const names = t.follow && row.langs.includes('js') && !found?.some((p) => 'lit' in p);
    if (names && a?.node) { const e = exprOf(a.node, scopeAt(a.node)); key = leads(e) ? keptKey(e) : null; }
    // a base written at the call takes the place of the client's; a whole URL takes none
    const over = t.over && a?.node && argOf(from, t.over);
    if (over?.node) {
      const own = exprOf(a.node, scopeAt(a.node));
      const whole = /^[a-z][\w+.-]*:\/\//i.test(own?.text ?? own?.tmpl?.[0] ?? '');
      const under = exprOf(over.node, scopeAt(over.node));
      const written = typeof (own?.text ?? own?.tmpl?.[0]) === 'string';
      const e = whole ? pathOnly(own) : own && !written ? { url: pathOnly(own), under } : { tmpl: [under, '/', pathOnly(own)] };
      const p = { kind: row.kind, role: row.role, method: methodOf(from, t.method), parts: [], key: keptKey(e), line: s.line, conf: row.conf ?? 'fact', rule: row.rule };
      return withMethod(p, from, t.method);
    }
    // a call made with something not read is a call all the same
    const unread = a?.other && row.role === 'call' && row.kind === 'http' && !t.literal;
    if (!found && !key && !t.optional && !unread) return null;
    maybe = Boolean(t.literal && !found?.some((p) => 'lit' in p)) && !(names && t.follow === true);
    if (maybe && !key && found) return null;
    parts = key ? [] : found ?? (unread ? [{ ref: 'expr', name: '?' }] : []);
    if (a?.node && row.kind === 'http' && row.role === 'call' && row.langs.includes('js') && !t.literal && !ownPath(found)) wraps = wrapsAt(from, a, t.method);
    // `tail`: a generator puts a runtime base before the path it writes out
    if (t.tail) parts = parts.slice(Math.max(0, parts.findIndex((p) => 'lit' in p)));
  }
  if (t.nest) parts = nested(parts, s, t.nest);
  // Spring Boot's default physical naming: `UserAccount` → `user_account`
  if (row.tokens === 'snake') parts = parts.map((p) => ('lit' in p ? lit(p.lit.replace(/([a-z\d])([A-Z])/g, '$1_$2').toLowerCase()) : p));
  if (row.tokens === 'graphql') {
    const field = graphqlRoot(parts.map((p) => p.lit ?? '').join(''));
    if (!field) return null;
    parts = [lit(field)];
  }
  const action = row.tokens === 'aspnet' && row.role === 'serve';
  // a SvelteKit rest parameter matches zero segments too: the optional catch-all's spelling
  if (row.tokens === 'sveltekit') parts = parts.map((p) => ('lit' in p ? lit(p.lit.replace(/(^|\/)\[(\.\.\.[^\]]+)\](?=\/|$)/g, '$1[[$2]]')) : p));
  const method = t.method === '$file' ? route?.method ?? '*' : methodOf(from, t.method);
  const names = { id: nameOf(s, t.id), base: nameOf(s, t.base), onto: nameOf(s, t.onto), entity: nameOf(s, t.entity) };
  if (['id', 'base', 'onto'].some((k) => t[k] && needed(t[k]) && !names[k]) || (row.role === 'mount' && !names.onto)) return null;
  // an ASP.NET action template starting at the root ignores the controller's route
  if (row.tokens === 'aspnet' && /^~?\//.test(parts[0]?.lit ?? '')) delete names.base;
  // a class extending this one serves the action too, by its own name: routes.mjs spells that
  if (action) parts = routeTokens(parts, names.base ? { fn: s.fn } : s);
  // a library's keys live in their own space; a key under a base takes the base's
  if (row.scope && !names.base) parts = [lit(row.scope), ...(parts.length ? [lit('/'), ...parts] : [])];
  // a function in that place configures the table
  const schema = t.schema && first(argOf(s, t.schema))?.parts;
  const prefix = t.prefix && !(typeof t.prefix === 'string' && argOf(s, t.prefix)?.bool);
  const p = {
    kind: row.kind, role: row.role, ...(method && { method }), parts, ...(key && { key }), ...(key && maybe && { maybe }), ...(wraps && { wraps }), line: s.line,
    conf: row.conf ?? 'fact', rule: row.rule,
    ...Object.fromEntries(Object.entries(names).filter(([, v]) => v)),
    ...(schema && { schema }),
    ...(action && names.base && s.fn && { fn: s.fn }),
    ...(row.mounted && { mounted: true }),
    ...((t.base === '$builder' ? s.builder : t.base === '$mount' ? s.mount : null)?.unknown && { handed: true }),
    ...(prefix && { match: 'prefix' }),
  };
  return row.kind === 'http' && row.langs.includes('js') ? withMethod(p, from, t.method) : p;
}

/**
 * The parts of a key written as an expression of a grammar, its names left as they are; null where it is none.
 * @param {import('web-tree-sitter').Node} n
 * @param {string} grammar
 * @returns {import('./link.mjs').Part[]|null}
 */
export const partsAt = (n, grammar) => partsOf(n, ADAPTERS[FAMILIES[grammar]], new Map());

/**
 * The kinds of point a grammar's files can hold — what a file of it left unread may hide.
 * @param {string} grammar
 * @returns {string[]}
 */
export function pointKinds(grammar) {
  const family = FAMILIES[grammar];
  return family ? [...new Set(planOf(family, rulesFor(BUILT_IN_PACKS)).rows.map((r) => r.kind))] : [];
}

/** The rules of routes registered on a receiver, which may hold a prefix: `group.MapGet("open", …)`. */
export const RECEIVER_ROUTES = new Set(ROWS.filter((r) => r.role === 'serve' && ['$recv', '$builder'].includes(r.take.base)).map((r) => r.rule));

/**
 * A file's gates: the family's, less the rows taking a receiver that no rule could have bound in
 * a file naming these callees — they would never match, and one of them may let every call through.
 * @param {Set<string>} callees every callee the file's calls name
 */
function gatesFor(plan, callees) {
  const unbound = (rule) => {
    const binder = plan.binders.get(rule);
    if (!binder) return false;
    for (const c of callees) if (binder.test(c)) return false;
    return true;
  };
  const dead = plan.fromRows.filter((r) => r.match.from.every(unbound));
  if (!dead.length) return plan.gates;
  const id = dead.map((r) => r.rule).join('\0');
  if (!plan.without.has(id)) plan.without.set(id, gatesOf(plan.rows.filter((r) => !dead.includes(r))));
  return plan.without.get(id);
}

/**
 * The points a row makes of a call, as far as the file says where what is called comes from: none of what is
 * something else, and with `origin` what other files are to tell.
 */
function byOrigin(row, s, points) {
  if (!points.length) return points;
  if (row.rule === CLIENT_CALL) return s.settled?.builtin ? [] : points;
  // a property or a variable is taken by its name
  if (!row.library || s.site !== 'call') return points;
  const got = s.settled;
  const says = got === undefined ? 'elsewhere' : s.isOf(row.library, got);
  if (says === 'yes') return points;
  // a name only this file has for it says nothing where it stands for something else
  if (says === 'unknown' && s.known && !re(row.match.callee).test(written(s))) return [];
  if (says === 'unknown' && row.library.distinct) return points;
  // what is sent may still be an action of the library, whoever sends it
  if (says === 'no' && !(sends(row) && got.here)) return [];
  const origin = { of: says === 'elsewhere' ? s.origin : says === 'no' ? { here: true } : null, call: s.name };
  return points.map((p) => ({ ...p, origin }));
}
/** The points of a row whose calls read a state and write it: one for each. */
const bothEnds = (points) => points.flatMap(({ match, ...p }) => [{ ...p, role: 'read' }, { ...p, role: 'write', ...(match && { match }) }]);
/** Whether a row is of sending an action, which a function of the repository may do for a store it reaches itself. */
export const sends = (row) => row.compare === 'action' && row.role === 'write' && !row.library.distinct;

/**
 * Per site kind, a test of the fields a site has before its arguments are read — callee, and for
 * a key its value's type and the object it sits in: the rows of the kind that could take it, in
 * row order. A kind with a row that tests nothing of these has no gate.
 * @param {object[]} rows
 * @returns {Map<string, (s: {name: string, recv: string, type?: string, cls?: string}) => object[]>}
 */
function gatesOf(rows) {
  const tests = new Map();
  for (const [site, rs] of Map.groupBy(rows, (r) => r.match.site)) {
    if (rs.some((r) => !r.match.callee && !r.match.type && !r.match.within)) continue;
    // one pattern of every callee turns most sites away in a single test
    const any = rs.every((r) => r.match.callee) && new RegExp(rs.map((r) => `(?:${r.match.callee})`).join('|'));
    const conds = rs.map((row) => {
      const m = row.match;
      return { row, callee: m.callee && re(m.callee), type: m.type && re(m.type), within: m.within && re(m.within) };
    });
    // a field the site does not carry yet cannot rule a row out
    tests.set(site, (s) => {
      const name = callee(s);
      if (any && !any.test(name)) return [];
      return conds.filter((c) => (!c.callee || c.callee.test(name))
        && (!c.type || !('type' in s) || c.type.test(s.type ?? '')) && (!c.within || !('cls' in s) || c.within.test(s.cls ?? ''))).map((c) => c.row);
    });
  }
  return tests;
}

/** Whether two rows are about the same calls. */
const sameThing = (a, b) => a.library.ways.join() === b.library.ways.join() && a.library.name === b.library.name;

/**
 * Read a file's integration points.
 * @param {import('web-tree-sitter').Node} root
 * @param {string} grammar
 * @param {string} path the file's path in the repository, which a file route reads its URL from
 * @param {{nodes: object[], types: string[]}} [walk] a walk of the tree shared with another reader,
 *   holding at least the pointTypes() nodes; walked here when not given
 * @param {{binds: Map<string, string>, renames: Map<string, string>}} [imports] the names a JS file imports, by their modules,
 *   and what those modules call them (syntax.mjs)
 * @param {import('./pack-rows.mjs').Rules} [rules] of the packs that hold for the file
 * @returns {Array<Omit<import('./link.mjs').Point, 'file'>>}
 */
export function pointsOf(root, grammar, path, walk, imports, rules = rulesFor(BUILT_IN_PACKS)) {
  const family = FAMILIES[grammar];
  if (!family) return [];
  const plan = planOf(family, rules);
  const { rows } = plan;
  let shared = walk;
  if (!shared) {
    const nodes = root.descendantsOfType(plan.types);
    shared = { nodes, types: nodes.map((n) => n.type) };
  }
  const apart = (s) => {
    const how = (s.rows ?? rows).find((r) => r.apart && matches(r, s, new Map(), path))?.apart;
    return how ? s.args.slice(0, how === 'front' ? -1 : undefined).map((a) => ({ ...s, args: [a] })) : [s];
  };
  const sites = sitesOf(root, plan, shared, imports).flatMap(apart);
  // the sites are gone through twice, and what a row makes of one is the same both times
  const made = new Map(sites.map((s) => [s, new Map()]));
  const pointsBy = (row, s) => {
    const known = made.get(s);
    if (!known.has(row)) {
      const points = [pointOf(row, s, path) ?? []].flat();
      known.set(row, byOrigin(row, s, row.role === 'both' ? bothEnds(points) : points));
    }
    return known.get(row);
  };
  const first = (s, boundBy, usable) => {
    for (const row of s.rows ?? rows) {
      if (!usable(row) || !matches(row, s, boundBy, path)) continue;
      const ps = pointsBy(row, s);
      if (ps.length) return { row, ps };
    }
    return null;
  };
  // which rule bound each name, read first, for rows that ask what their receiver is
  const boundBy = new Map();
  for (const s of sites) {
    const got = first(s, boundBy, (row) => !row.library && !row.match.from);
    if (got?.ps[0].id) boundBy.set(got.ps[0].id, got.row.rule);
  }
  /** The points of a library's row; where another file says what is called, with those of the rows about other things it may turn out to be. */
  const ofLibrary = (s) => {
    const got = first(s, boundBy, (row) => row.library);
    if (!got) return [];
    const [p, ...more] = got.ps;
    if (!p.origin?.of || p.origin.of.here) return got.ps;
    const others = (s.rows ?? rows).filter((row) => row.library && !sameThing(row, got.row) && matches(row, s, boundBy, path)).flatMap((row) => pointsBy(row, s));
    return [{ ...p, ...(others.length && { origin: { ...p.origin, or: others.map(({ origin, ...q }) => q) } }) }, ...more];
  };
  // the key of a state may be the URL of a request as well: a site is a point of a library beside the one it is of another row
  return sites.flatMap((s) => [...first(s, boundBy, (row) => !row.library)?.ps ?? [], ...ofLibrary(s)]).sort((a, b) => a.line - b.line);
}
