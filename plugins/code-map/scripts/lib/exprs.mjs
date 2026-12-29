/**
 * Expressions of JavaScript and TypeScript kept as small data. What a file registers, asks for or keys
 * its data by is often written elsewhere as a constant or a function; the graph follows those from file
 * to file, long after the syntax they were read from is gone.
 */

/**
 * @typedef {{text: string} | {ref: string} | {param: number, rest?: true, id?: true} | {any: Expr[]} | {fn: Expr[]}
 *   | {new: string, args?: Array<Expr|null>} | {call: string, args?: Array<Expr|null>}
 *   | {list: Array<Expr|{spread: Expr}|null>} | {obj: Record<string, Expr|null>, with?: Expr[]}
 *   | {tmpl: Array<string|Expr|null>} | {of: Expr, at: string|number} | {env: string} | {url: Expr, under: Expr|null} | {each: Expr, id?: true} | {id: true}} Expr what an expression may stand
 *   for: a string, a name with its members, a parameter of the function around it, any of several, a
 *   function by what it returns, a class made, a call, an array, an object with those spread into it, a
 *   string put together from parts (`id` a parameter named as one), a member or an element of another, a variable of the environment, a URL that goes
 *   under a base unless it is whole, every element of an array in turn (`id` as of a parameter), an id not known. null where a part is not known,
 *   among the answers of a function and the sides of a condition too
 * @typedef {Map<string, (field?: string) => Expr|null>} Scope the names of the functions around, by what
 *   they hold; under `this`, the fields of the class around
 */

const FUNCTIONS = new Set(['arrow_function', 'function_expression', 'function_declaration', 'generator_function_declaration', 'method_definition']);
const CLASSES = new Set(['class_declaration', 'abstract_class_declaration']);
const SEEN_THROUGH = new Set(['parenthesized_expression', 'as_expression', 'satisfies_expression', 'non_null_expression', 'await_expression', 'spread_element', 'type_assertion', 'instantiation_expression']);
/**
 * What is read of a body: its returns and the names it declares, but nothing of a function within. A walk
 * shared with shareWalk() has to bring these.
 */
export const IN_BODY = [...FUNCTIONS, 'class_body', 'return_statement', 'variable_declarator', 'for_in_statement'];
const READ_OF_BODY = new Set(IN_BODY);
/** Statements that declare no value. */
const NO_VALUE = new Set(['import_statement', 'comment', 'expression_statement', 'type_alias_declaration', 'interface_declaration', 'if_statement']);
/** The methods of an array that call a function for each element, its first argument. */
const FOR_EACH = /^(forEach|map|flatMap)$/;
const PATTERNS = new Set(['object_pattern', 'array_pattern']);

const ACTION_TYPE = 'type'; // the member an action says its type in
const LONGEST_TEXT = 80; // longer strings are data, and would swell the cached facts
const LARGEST_VALUE = 6144; // as JSON; a table of this many entries is data as well, but for those giving an array
const LARGEST_FUNCTION = 512; // as JSON; one that makes a key says little more than the key
const MOST_ANSWERS = 4; // a function returning more than this leads to no key in particular
const CHANGES = '(?:(?:[-+*/%&|^]|\\*\\*|<<|>>>?|&&|\\|\\||\\?\\?)?=(?![=>])|\\+\\+|--)';
const MEMBERS = '(?:\\.[\\w$]+|\\[[^\\]]*\\])';
const CHANGERS = '\\.(?:push|pop|shift|unshift|splice|sort|reverse|fill|copyWithin)\\(';
const SET = new RegExp(`\\s*${CHANGES}`, 'y');
const SET_WITHIN = new RegExp(`${MEMBERS}+\\s*${CHANGES}|${MEMBERS}*${CHANGERS}`, 'y');
const ENV = /^(?:import\.meta|process)\.env$/;
/** Among the names of a scope, says a promise is of no use: what an async function returns is no key. */
const NO_PROMISES = Symbol('no promises');
/** A name of what holds an id: no object. */
export const NAMES_ID = /^(c|d|gu|p|u|ul|uu)?id$|(I[dD]|Cid|Did|Guid|Uid|Uuid)$/;
/**
 * What always stands first in the tuple written in the type of a parameter, `base: [id: string, …]` or
 * `base: Some<[…]>`; nothing where it may be left out or the type has another tuple beside it.
 */
function firstOfTuple(n) {
  let fn = n.parent;
  while (fn && !FUNCTIONS.has(fn.type)) fn = fn.parent;
  const param = real(fn?.childForFieldName('parameters')).find((p) => p.childForFieldName('pattern')?.text === n.text);
  const [tuple, ...more] = param?.childForFieldName('type')?.descendantsOfType('tuple_type') ?? [];
  const first = real(tuple)[0];
  if (first?.type.startsWith('optional') || more.some((t) => t.startIndex >= tuple.endIndex)) return null;
  const type = first?.childForFieldName('type') ?? first;
  return type?.type === 'type_annotation' ? real(type)[0] : type;
}

/** Whether an expression is the value of a name that holds an id, or of another where there is none; of what is spread, whether that starts with a text. */
export function namesId(n) {
  const type = n?.type;
  if (type === 'spread_element') return /^(string|number)$/.test(firstOfTuple(real(n)[0])?.text ?? '');
  if (SEEN_THROUGH.has(type)) return namesId(real(n)[0]);
  if (type === 'binary_expression') return /^(\?\?|\|\|)$/.test(n.childForFieldName('operator')?.type) && namesId(n.childForFieldName('left'));
  return (type === 'identifier' || type === 'member_expression') && NAMES_ID.test(n.text.split('.').pop());
}
const forKeys = () => new Map([[NO_PROMISES, () => null]]);
// components and hooks: what they return is no key, and there are many of them
const RENDERS = /^(use[A-Z]|[A-Z][a-z])/;
// what the language itself is called for gives no key, but for an object it freezes
const BUILT_IN = /^(require|(JSON|Math|Promise|Reflect|Array|Number|String|Boolean|Date|Object(?!\.freeze$))(\.\w+)?)$/;

const kids = (n, type) => n?.namedChildren.filter((c) => c.type === type) ?? [];
const real = (n) => n?.namedChildren.filter((c) => c.type !== 'comment') ?? [];
const has = (n, word) => n.children.some((c) => c.type === word);

/** The text of a string literal, or of a template with nothing put in; null for any other node. */
export const stringOf = (n, type = n.type) => (type === 'string' || (type === 'template_string' && !kids(n, 'template_substitution').length) ? n.text.slice(1, -1) : null);
/** The name of a member as written: `a`, `'a'`. */
export const nameOf = (n) => stringOf(n) ?? n.text;
export const isFunction = (n) => FUNCTIONS.has(n.type);

/** `A.b.c` as written; null when what is before the last name is no plain name. */
export function pathOf(n) {
  if (n.type === 'identifier' || n.type === 'type_identifier') return n.text;
  if (n.type !== 'member_expression' && n.type !== 'nested_type_identifier') return null;
  const on = pathOf(n.childForFieldName('object') ?? n.childForFieldName('module'));
  return on && `${on}.${(n.childForFieldName('property') ?? n.childForFieldName('name')).text}`;
}

const member = (e, at) => (!e ? null : 'ref' in e && typeof at === 'string' && /^[\w$]+$/.test(at) ? { ref: `${e.ref}.${at}` } : { of: e, at });

/** Whether a name declared before `from` is given another value after it, unless it is a constant, or what it holds is changed. */
function changes(name, text, from, holds, constant = false) {
  const ways = [...(constant ? [] : [SET]), ...(holds ? [SET_WITHIN] : [])];
  if (!ways.length) return false;
  for (let i = text.indexOf(name, from); i >= 0; i = text.indexOf(name, i + name.length)) {
    if (i && /[\w$.]/.test(text[i - 1])) continue;
    for (const re of ways) {
      re.lastIndex = i + name.length;
      if (re.test(text)) return true;
    }
  }
  return false;
}
const isConst = (declarator) => has(declarator.parent, 'const');
const holdsMore = (e) => Boolean(e && ('list' in e || 'obj' in e));

/** The parts of a template or a sum, one inside another laid flat and neighbouring text joined. */
function joined(parts) {
  const out = [];
  for (const p of parts.flatMap((x) => (x && typeof x === 'object' && 'tmpl' in x ? x.tmpl : [x && typeof x === 'object' && 'text' in x ? x.text : x]))) {
    if (typeof p === 'string' && typeof out.at(-1) === 'string') out[out.length - 1] += p;
    else if (p !== '') out.push(p);
  }
  if (out.every((p) => typeof p === 'string')) return { text: out.join('') };
  return out.some(Boolean) ? { tmpl: out } : null;
}

function templateOf(n, scope) {
  const parts = [];
  const text = n.text;
  let from = n.startIndex + 1;
  for (const s of kids(n, 'template_substitution')) {
    parts.push(text.slice(from - n.startIndex, s.startIndex - n.startIndex), exprOf(real(s)[0], scope));
    from = s.endIndex;
  }
  return joined([...parts, text.slice(from - n.startIndex, -1)]);
}

function objectOf(n, scope) {
  const obj = [];
  const spread = [];
  for (const p of real(n)) {
    const type = p.type;
    if (type === 'spread_element') spread.push(exprOf(p, scope));
    else if (type === 'shorthand_property_identifier') obj.push([p.text, named(p.text, scope)]);
    else {
      const key = p.childForFieldName(type === 'pair' ? 'key' : 'name');
      if (!key || key.type === 'computed_property_name') continue;
      const e = exprOf(type === 'pair' ? p.childForFieldName('value') : p, scope);
      obj.push([nameOf(key), type === 'method_definition' && has(p, 'get') ? anyOf(e.fn) : e]);
    }
  }
  const known = spread.filter(Boolean);
  return { obj: Object.fromEntries(obj), ...(known.length && { with: known }) };
}

/** One of several; what was not read stands among them once, or the rest would pass for all there is. */
const anyOf = (es) => { const any = answers(es); return any.length > 1 ? { any } : any[0] ?? null; };
const answers = (es) => { const known = es.filter(Boolean); return known.length && known.length < es.length ? [...known, null] : known; };
/** Whether a function says nowhere in its body that it returns. */
const answersNothing = (fn) => { const body = fn.childForFieldName('body'); return body?.type === 'statement_block' && !/\breturn\b/.test(body.text); };
const isNothing = (n) => !n || n.type === 'null' || n.type === 'undefined';
const named = (name, scope) => (scope.has(name) ? scope.get(name)() : { ref: name });

/**
 * @param {import('web-tree-sitter').Node|null|undefined} n
 * @param {Scope} [scope]
 * @returns {Expr|null} null for what cannot be read, or stands for nothing of interest
 */
export function exprOf(n, scope = new Map()) {
  if (!n) return null;
  const go = (x) => exprOf(x, scope);
  const field = (name) => n.childForFieldName(name);
  const type = n.type; // every read of it crosses into the parser
  const orId = (x) => go(x) ?? (namesId(x) ? { id: true } : null);
  if (SEEN_THROUGH.has(type)) return go(real(n)[0]);
  if (FUNCTIONS.has(type)) return { fn: answersNothing(n) || (scope.has(NO_PROMISES) && has(n, 'async')) ? [] : readFunction(n, scope).found };
  const text = stringOf(n, type);
  if (text !== null) return text.length > LONGEST_TEXT ? null : { text };
  switch (type) {
    case 'identifier': case 'shorthand_property_identifier': return named(n.text, scope);
    case 'member_expression': {
      const at = field('property').text;
      const on = field('object');
      if (on.type === 'this') return scope.get('this')?.(at) ?? null;
      const env = ENV.exec(on.text);
      return env ? { env: at } : member(go(on), at);
    }
    case 'subscript_expression': {
      const at = field('index');
      const key = at.type === 'number' ? Number(at.text) : stringOf(at);
      return key === null ? null : member(go(field('object')), key);
    }
    case 'array': return { list: real(n).map((c) => { const e = orId(c); return e && c.type === 'spread_element' && !isId(e) ? { spread: e } : e; }) };
    case 'object': return objectOf(n, scope);
    case 'template_string': return templateOf(n, scope);
    case 'ternary_expression': return anyOf([field('consequence'), field('alternative')].filter((x) => !isNothing(x)).map(orId));
    case 'binary_expression': switch (field('operator')?.type) {
      case '&&': return go(field('right'));
      case '||': case '??': return anyOf([field('left'), field('right')].filter((x) => !isNothing(x)).map(orId));
      case '+': return joined([go(field('left')), go(field('right'))]);
      default: return null;
    }
    case 'new_expression': case 'call_expression': {
      const made = type === 'new_expression';
      const callee = go(field(made ? 'constructor' : 'function'));
      const args = real(field('arguments')).map(go);
      while (args.length && !args.at(-1)) args.pop();
      return { [made ? 'new' : 'call']: callee?.ref ?? '', ...(args.length && { args }) };
    }
    default: return null;
  }
}

/** Every name a pattern declares, with the part of `from` it takes. */
function bound(pattern, from) {
  if (!pattern) return [];
  switch (pattern.type) {
    case 'identifier': return [[pattern.text, from]];
    case 'assignment_pattern': return bound(pattern.childForFieldName('left'), from);
    case 'rest_pattern': return bound(real(pattern)[0], () => null);
    case 'object_pattern': return real(pattern).flatMap((p) => {
      const plain = p.type === 'object_assignment_pattern' ? p.childForFieldName('left') : p;
      if (plain.type === 'shorthand_property_identifier_pattern') return [[plain.text, () => member(from(), plain.text)]];
      if (p.type !== 'pair_pattern') return bound(p, () => null);
      const key = p.childForFieldName('key');
      return bound(p.childForFieldName('value'), key.type === 'computed_property_name' ? () => null : () => member(from(), nameOf(key)));
    });
    case 'array_pattern': {
      let at = 0;
      const out = [];
      for (const c of pattern.children) {
        const i = at;
        if (c.type === ',') at++;
        else if (c.isNamed && c.type !== 'comment') out.push(...bound(c, () => member(from(), i)));
      }
      return out;
    }
    default: return [];
  }
}

const walks = new WeakMap();

/**
 * Have the functions of a tree read from a walk of it already made: one of its own for every function costs more.
 * @param {import('web-tree-sitter').Node} root
 * @param {{nodes: import('web-tree-sitter').Node[], types: string[]}} walk every node of the types in IN_BODY, in document order
 */
export function shareWalk(root, walk) { walks.set(root.tree, { walk }); }

/** The nodes within a body of the types that are read of it. */
function nodesIn(body) {
  const shared = walks.get(body.tree);
  if (!shared) return body.descendantsOfType(IN_BODY);
  shared.nodes ??= shared.walk.nodes.filter((_, i) => READ_OF_BODY.has(shared.walk.types[i]));
  const { nodes } = shared;
  let from = 0;
  for (let to = nodes.length; from < to;) { const mid = (from + to) >> 1; if (nodes[mid].startIndex < body.startIndex) from = mid + 1; else to = mid; }
  const end = body.endIndex;
  let to = from;
  while (to < nodes.length && nodes[to].startIndex < end) to++;
  return nodes.slice(from, to);
}

/** Has a scope hold the names of a pattern, unless the text they are known in changes them. */
const binder = (scope, text) => (pattern, from, start, declarator) => {
  for (const [name, value] of bound(pattern, from)) {
    let reading = false;
    scope.set(name, () => {
      if (reading) return null;
      reading = true;
      const e = value();
      reading = false;
      return e && changes(name, text, start, holdsMore(e), declarator && isConst(declarator)) ? null : e;
    });
  }
};
const bindDeclared = (bind, n, body, scope) => bind(n.childForFieldName('name'), () => exprOf(n.childForFieldName('value'), scope), n.endIndex - body.startIndex, n);

/** Each element of an array, by the pattern that takes it. */
const eachOf = (list, scope, pattern) => {
  const each = exprOf(list, scope);
  return each && { each, ...(pattern.type === 'identifier' && NAMES_ID.test(pattern.text) && { id: true }) };
};

/** The names within a loop over the elements of an array: another loop of the function may use them for another array. */
function loopScope(loop, around) {
  const scope = new Map(around);
  const body = loop.childForFieldName('body');
  const left = loop.childForFieldName('left');
  const bind = binder(scope, body.text);
  bind(left, () => eachOf(loop.childForFieldName('right'), around, left), 0);
  let inside = -1;
  for (const n of nodesIn(body)) {
    if (n.startIndex < inside) continue;
    if (FUNCTIONS.has(n.type) || n.type === 'class_body') inside = n.endIndex;
    else if (n.type === 'variable_declarator') bindDeclared(bind, n, body, scope);
  }
  return scope;
}

/** The array a function is called for each element of, in place: `KEYS.map((key) => …)`. */
function calledForEach(fn) {
  const args = fn.parent?.type === 'arguments' ? fn.parent : null;
  const callee = args && real(args)[0]?.id === fn.id ? args.parent.childForFieldName('function') : null;
  return callee?.type === 'member_expression' && FOR_EACH.test(callee.childForFieldName('property').text) ? callee.childForFieldName('object') : null;
}

/**
 * What a function returns, and what the names in it hold. A name is read only when something returned
 * leads to it: most of a function has no part in what it returns.
 * @param {import('web-tree-sitter').Node} fn
 * @param {Scope} [around] names of the functions around it, which are not known within
 * @param {{running?: boolean, given?: boolean, answers?: boolean}} [opts] running: read from within, where `around` holds
 *   what it says and the parameters are what only the run knows, unless they are asked for as `given`; answers: what it
 *   returns is asked for as well
 * @returns {{found: Array<Expr|null>, scope: Scope}} found: null last when one of the answers was not read
 */
export function readFunction(fn, around = new Map(), { running = false, given = !running, answers: asked = !running } = {}) {
  const scope = running ? new Map(around) : new Map([...around.keys()].map((name) => [name, () => null]));
  const body = fn.childForFieldName('body');
  const text = body?.text ?? '';
  const bind = binder(scope, text);
  const params = fn.childForFieldName('parameters') ? real(fn.childForFieldName('parameters')) : [fn.childForFieldName('parameter')].filter(Boolean);
  params.forEach((p, i) => {
    const pattern = p.childForFieldName('pattern') ?? p;
    // looked for when the name is asked for: most functions are called for no array
    if (running && !given && !i) { bind(pattern, () => { const over = calledForEach(fn); return over && eachOf(over, around, pattern); }, 0); return; }
    const rest = pattern.type === 'rest_pattern';
    const id = pattern.type === 'identifier' && NAMES_ID.test(pattern.text);
    bind(rest ? real(pattern)[0] : pattern, () => (given ? { param: i, ...(rest && { rest }), ...(id && { id }) } : null), 0);
  });
  if (!body) return { found: [], scope };
  if (body.type !== 'statement_block') return { found: [exprOf(body, scope)].filter(Boolean), scope };
  const found = [];
  let inside = -1; // the end of the function within that is being passed over
  for (const n of nodesIn(body)) {
    if (n.startIndex < inside) continue;
    if (n.type === 'return_statement') { if (asked && !isNothing(real(n)[0])) found.push(exprOf(real(n)[0], scope)); }
    else if (n.type === 'variable_declarator') bindDeclared(bind, n, body, scope);
    else if (n.type === 'for_in_statement') bind(n.childForFieldName('left'), () => null, 0);
    else {
      if (n.type === 'function_declaration' || n.type === 'generator_function_declaration') scope.set(n.childForFieldName('name').text, () => null);
      inside = n.endIndex;
    }
  }
  return { found: answers(found), scope };
}

/** What was read of the functions of a tree, for the next node in one of them. */
const scopes = new WeakMap();

/**
 * The names the functions around a node hold, as they are when it runs.
 * @param {import('web-tree-sitter').Node} n
 * @param {import('web-tree-sitter').Node} [given] one of those functions, whose parameters stand for what it is called with
 * @returns {Scope}
 */
export function scopeAt(n, given) {
  let from = n;
  let around = n.parent;
  let type; // every read of it crosses into the parser
  for (; around; from = around, around = around.parent) {
    type = around.type;
    // what a loop goes over is read outside of it
    if (FUNCTIONS.has(type) || type === 'class_body' || (type === 'for_in_statement' && has(around, 'of') && around.childForFieldName('body').id === from.id)) break;
  }
  if (!around) return forKeys();
  if (!scopes.has(n.tree)) scopes.set(n.tree, new Map());
  const known = scopes.get(n.tree);
  const id = given ? `${given.id} ${around.id}` : around.id;
  if (!known.has(id)) {
    const outer = scopeAt(around, given);
    known.set(id, type === 'for_in_statement' ? loopScope(around, outer) : type === 'class_body' ? new Map(outer).set('this', fieldsOf(around)) : readFunction(around, outer, { running: true, given: around.id === given?.id }).scope);
  }
  return known.get(id);
}

/** Whether a field starts as empty text that code outside the class may fill: the property of a component. */
const awaitsText = (field, name, value) => value && stringOf(value) === '' && !name.startsWith('#') && !has(field, 'readonly') && !/^pr/.test(kids(field, 'accessibility_modifier')[0]?.text ?? '');

/** What a field of a class is made with, where nothing sets it again. */
function fieldsOf(body) {
  const reading = new Set();
  return (name) => {
    const at = body.namedChildren.find((m) => m.childForFieldName('name')?.text === name || m.childForFieldName('property')?.text === name);
    if (!at || reading.has(name) || awaitsText(at, name, at.childForFieldName('value')) || changes(`this.${name}`, body.text, 0, true)) return null;
    reading.add(name);
    const e = at.type === 'method_definition' ? (has(at, 'get') ? anyOf(readFunction(at, scopeAt(at), { running: true, answers: true }).found) : null) : exprOf(at.childForFieldName('value'), scopeAt(at));
    reading.delete(name);
    return e;
  };
}

/** Whether following names could tell more of an expression than it says itself. */
export const leads = (e) => Boolean(e && ('ref' in e || e.call || e.each || [...(e.any ?? e.list ?? e.tmpl ?? []), e.of, e.spread].some((x) => typeof x === 'object' && leads(x))));

// --- Values of a file ---

const isName = (e) => Boolean(e && ('text' in e || 'ref' in e || 'tmpl' in e));
/** Whether an array is among what an expression gives, other than by a call. */
const givesList = (e) => Boolean(e && (e.list || (e.any ?? e.fn ?? Object.values(e.obj ?? {})).some(givesList)));
// a parameter, or a part of one, says no more of an object's member than its absence
const starts = (e) => Boolean(e && !('param' in e || 'of' in e));

/**
 * An expression without the parts no key can come from; null when nothing is left.
 * @param {{given?: boolean, names?: boolean, asked?: boolean, answer?: boolean, cells?: boolean}} [at] cells: of an array, what is
 *   known of a cell that leads nowhere is kept, that it is an object or an id; answer: what a function a
 *   call is given returns, where an array may be the end of a key a library starts; asked: a call is kept though nothing it
 *   is given is known; given: inside what a call is given; names: beside
 *   something to be named by, where a library may make a key of a member's name alone
 */
function keyed(e, { given = false, names = false, asked = false, answer = false, cells = false } = {}) {
  if (!e) return null;
  const go = (x) => keyed(x, { given, asked, answer, cells });
  if (e.each) { const each = go(e.each); return each ? { ...e, each } : e.id ? { id: true } : null; }
  if ('text' in e) return e.text.includes('\n') ? null : e;
  if ('ref' in e || 'param' in e || 'env' in e) return e;
  if (e.any) return anyOf(e.any.map(go));
  if (e.fn) {
    if (given && !givesList(e)) return null;
    const fn = e.fn.map((x) => {
      const kept = keyed(x, { answer: given });
      // that a function makes a function says it makes no key
      if (!kept && x?.fn && !given) return { fn: [] };
      if (!kept?.obj) return kept?.of || kept?.new ? null : kept;
      const obj = Object.entries(kept.obj).filter(([, v]) => starts(v));
      const spread = kept.with?.filter(starts);
      return obj.length || spread?.length ? { obj: Object.fromEntries(obj), ...(spread?.length && { with: spread }) } : null;
    });
    const told = answers(fn);
    return told.length && told.length <= MOST_ANSWERS && JSON.stringify(told).length <= LARGEST_FUNCTION ? { fn: told } : null;
  }
  if ('new' in e) return e.new ? { new: e.new } : null;
  if (e.url) { const url = go(e.url); return url && { url, under: go(e.under) }; }
  if (e.of) { const of = go(e.of); return of && { of, at: e.at }; }
  if (e.tmpl) return e.tmpl.some((p) => typeof p === 'string' && p.includes('\n')) ? null : { tmpl: e.tmpl.map((p) => (typeof p === 'string' ? p : go(p))) };
  if (e.list) {
    // what is known of a cell that leads nowhere
    const cell = (x) => (x?.any ? anyOf(x.any.map(cell)) : isId(x) ? x : go(x) ?? (x?.obj ? { obj: {} } : null));
    const list = e.list.map((x, i) => { if (!x?.spread) return cells && i ? cell(x) : go(x); const spread = go(x.spread); return spread && { spread }; });
    if (answer) return { list: list.map((x) => (x?.obj || x?.list ? null : x)) };
    // a key whose first cell is not known is none, and a list of objects or of rows is data
    return list[0] && !list[0].obj && !list[0].list ? { list } : null;
  }
  if (e.obj) {
    const obj = Object.entries(e.obj).map(([k, v]) => [k, keyed(v, { given, answer, names: given && Object.values(e.obj).some(isName) })]).filter(([, v]) => v || names);
    const spread = (e.with ?? []).map(go).filter(Boolean);
    return obj.length || spread.length ? { obj: Object.fromEntries(obj), ...(spread.length && { with: spread }) } : null;
  }
  if (!e.call || BUILT_IN.test(e.call)) return null;
  const args = (e.args ?? []).map((a) => keyed(a, { given: true, names: e.args.some(isName) }));
  while (args.length && !args.at(-1)) args.pop();
  if (e.args && !args.length && !asked) return null;
  return { call: e.call, ...(args.length && { args }) };
}

/**
 * What is worth keeping of the key of one call. Past its start a call is a parameter as good as always,
 * and is not kept to be followed.
 * @param {Expr|null} e
 * @returns {Expr|null}
 */
export function keptKey(e) {
  const rest = (x, i) => (i && x && typeof x === 'object' && !x.spread && isCall(x) ? null : x);
  const kept = keyed(e, { asked: true, cells: true });
  if (isId(kept)) return null; // it says something of a cell, and is no key alone
  if (kept?.list) return { list: kept.list.map((x, i) => rest(x, i) ?? (NAMES_ID.test(x?.at) ? { id: true } : null)) };
  return kept?.tmpl ? { tmpl: kept.tmpl.map(rest) } : kept;
}

/**
 * What is worth keeping of an action named or made where it is used. The objects it is made with are what
 * it carries, and say nothing of its type.
 * @param {Expr|null} e
 * @returns {Expr|null}
 */
export function keptAction(e) {
  if (!e?.args || 'new' in e) return keptKey(e);
  const args = e.args.map((a) => (a?.obj ? null : a));
  while (args.length && !args.at(-1)) args.pop();
  return keptKey({ call: e.call, ...(args.length && { args }) });
}

/**
 * What is worth keeping of options a hook is given: the options they are made of elsewhere. Those written
 * in place say no key, or there would be nothing to follow.
 * @param {Expr|null} e
 * @returns {Expr|null}
 */
export const keptOptions = (e) => (e?.obj ? e.with && keyed(e.with.length > 1 ? { obj: {}, with: e.with } : e.with[0], { asked: true }) : keptKey(e)) ?? null;

const isId = (e) => Boolean(e?.id && !('param' in e || e.each));
const isCall = (e) => 'call' in e || Boolean(e.of && isCall(e.of));

/** A value small enough to keep: of a large object, what may be keys. */
function sized(e) {
  if (!e || JSON.stringify(e).length <= LARGEST_VALUE) return e;
  const obj = Object.entries(e.obj ?? {}).filter(([, v]) => givesList(v));
  return obj.length ? { ...e, obj: Object.fromEntries(obj) } : null;
}

/**
 * What the constants, functions, enum members and static fields a file declares at its top stand for,
 * by name; a member of a type under `Type.member`, the `type` its instances have as well, and what is exported by default under `default`.
 * @param {import('web-tree-sitter').Node} root
 * @param {{every?: boolean}} [opts] every: also what no key can come from, for a file whose values are
 *   injected
 * @returns {Record<string, Expr>}
 */
export function valuesOf(root, { every = false } = {}) {
  const values = [];
  const text = root.text;
  const read = (n) => exprOf(n, every ? new Map() : forKeys());
  const keep = (name, e, after, constant) => {
    const kept = every ? e : sized(keyed(e));
    if (kept && !(after !== undefined && changes(name, text, after, holdsMore(kept), constant))) values.push([name, kept]);
  };
  const renders = (name) => !every && RENDERS.test(name);

  function readMembers(type, body) {
    for (const m of body?.namedChildren ?? []) {
      if (m.type === 'enum_assignment') { const e = read(m.childForFieldName('value')); if (e && 'text' in e) keep(`${type}.${nameOf(m.childForFieldName('name'))}`, e); }
      else if ((m.type === 'public_field_definition' || m.type === 'field_definition' || m.type === 'method_definition') && has(m, 'static')) {
        const name = m.childForFieldName('name') ?? m.childForFieldName('property');
        const e = read(m.type === 'method_definition' ? m : m.childForFieldName('value'));
        keep(`${type}.${name.text}`, m.type === 'method_definition' && has(m, 'get') ? anyOf(e.fn) : e);
      } else if (m.type === 'public_field_definition' || m.type === 'field_definition') {
        // the type of an action a class makes is that of each it makes
        const name = m.childForFieldName('name') ?? m.childForFieldName('property');
        if (name?.text === ACTION_TYPE) keep(`${type}.${ACTION_TYPE}`, read(m.childForFieldName('value')));
      }
    }
  }

  function readTop(n) {
    const type = n.type;
    if (NO_VALUE.has(type)) return;
    if (type === 'export_statement') {
      const d = n.childForFieldName('declaration');
      if (d) readTop(d);
      if (!has(n, 'default')) return;
      const name = d?.childForFieldName('name')?.text;
      keep('default', name ? { ref: name } : read(n.childForFieldName('value')));
    } else if (type === 'lexical_declaration' || type === 'variable_declaration') {
      const constant = has(n, 'const');
      for (const d of kids(n, 'variable_declarator')) {
        const name = d.childForFieldName('name');
        const value = d.childForFieldName('value');
        if (!value || (renders(name.text) && FUNCTIONS.has(value.type))) continue;
        const from = read(value);
        if (!PATTERNS.has(name.type)) keep(name.text, from, d.endIndex, constant);
        else if (from) for (const [own, part] of bound(name, () => from)) keep(own, part(), d.endIndex, constant);
      }
    } else {
      const name = n.childForFieldName('name')?.text;
      if (!name) return;
      if (CLASSES.has(type) || type === 'enum_declaration') readMembers(name, n.childForFieldName('body'));
      else if (FUNCTIONS.has(type) && !renders(name)) keep(name, read(n));
    }
  }
  root.namedChildren.forEach(readTop);
  return Object.fromEntries(values);
}
