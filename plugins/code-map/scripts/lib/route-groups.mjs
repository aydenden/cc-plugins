/**
 * What an ASP.NET minimal API registers its routes on: a route group, the builder a method is handed,
 * or the application. Two methods of a file may each have a `group`, so a name is told with the
 * method around it.
 */

const GROUP = 'MapGroup';
const METHOD = 'method_declaration';
const CLASSES = new Set(['class_declaration', 'struct_declaration', 'record_declaration', 'interface_declaration']);
/** The builder a method registers routes on: what comes first. On an application, its routes start at the root. */
const HANDED = /^\(\s*(?:this\s+)?[\w.]*(RouteBuilder|RouteGroupBuilder)\??\s+(\w+)/;

const nameOf = (n) => n.childForFieldName('name')?.text;
const paramsOf = (method) => method.childForFieldName('parameters')?.text ?? '';

/** The class a node is in, by its name; '' for none. */
function classAround(n) {
  let cls = n.parent;
  while (cls && !CLASSES.has(cls.type)) cls = cls.parent;
  return cls ? nameOf(cls) : '';
}

/** The builder a static method is handed, by its own name for it, and the router the method makes of it. */
function routerOf(method) {
  const [, type, param] = HANDED.exec(paramsOf(method)) ?? [];
  if (!param || !method.children.some((c) => c.type === 'modifier' && c.text === 'static')) return null;
  return { param, group: type === 'RouteGroupBuilder', name: `${classAround(method)}.${nameOf(method)}()` };
}

/**
 * @param {import('web-tree-sitter').Node} method a method declaration
 * @returns {string|null} the name of its router, `Class.Method()`; null for one that is handed no builder of routes
 */
export const extensionOf = (method) => routerOf(method)?.name ?? null;

function methodAround(n) {
  for (let p = n.parent; p; p = p.parent) if (p.type === METHOD) return p;
  return null;
}

function scoped(name, method) {
  return method ? `${classAround(method)}.${nameOf(method)}/${name}` : name;
}

/** A call's own name and what it is called on; null for a call of a bare name. */
function calledOn(call) {
  const f = call.childForFieldName('function');
  return f?.type === 'member_access_expression' ? { name: f.childForFieldName('name')?.text, on: f.childForFieldName('expression') } : null;
}

/**
 * The name of a group: the variable it is put in, more said of it on the way or not, or else its place.
 * @param {import('web-tree-sitter').Node} call the call of `MapGroup`
 * @returns {string}
 */
export function groupOf(call) {
  let at = call;
  while (at.parent?.type === 'member_access_expression' && at.parent.parent?.type === 'invocation_expression') {
    at = at.parent.parent;
    if (calledOn(at).name === GROUP) return scoped(`@${call.startIndex}`, methodAround(call));
  }
  let to = at.parent;
  if (to?.type === 'equals_value_clause') to = to.parent;
  const name = to?.type === 'variable_declarator' ? nameOf(to) ?? to.namedChildren[0]?.text : to?.type === 'assignment_expression' ? to.childForFieldName('left')?.text : null;
  return scoped(name ?? `@${call.startIndex}`, methodAround(call));
}

/**
 * What a call registering routes is called on, past what is said of it on the way (`.WithTags("x")`).
 * @param {import('web-tree-sitter').Node} call
 * @returns {{name: string, unknown?: true}|null} unknown: a group handed in by whoever calls the method
 */
export const builderOf = (call) => builderAt(call, calledOn(call)?.on);

function builderAt(call, written) {
  let on = written;
  while (on?.type === 'invocation_expression') {
    const inner = calledOn(on);
    if (inner?.name === GROUP) return { name: groupOf(on) };
    on = inner?.on;
  }
  if (!on) return null;
  const method = methodAround(call);
  const params = method ? paramsOf(method) : '';
  const router = method && routerOf(method);
  if (router?.param === on.text) return { name: router.name, ...(router.group && { unknown: true }) };
  const unknown = on.type === 'identifier' && new RegExp(`\\bRouteGroupBuilder\\??\\s+${on.text}\\b`).test(params);
  return { name: scoped(on.text, method), ...(unknown && { unknown }) };
}

/**
 * What a call hands a builder of routes on to: an extension method called on it, or a method of a class it is given to.
 * @param {import('web-tree-sitter').Node} call
 * @returns {{onto: string, base?: string, unknown?: true}|null} onto: `Method()`, with its class where that is said
 */
export function mountOf(call) {
  const called = calledOn(call);
  const f = call.childForFieldName('function');
  if (called && !/^[A-Z][\w.]*$/.test(called.on.text)) {
    const { name: base, unknown } = builderAt(call, called.on) ?? {};
    return { onto: `${called.name}()`, base, unknown };
  }
  const cls = called ? called.on.text.split('.').pop() : f?.type === 'identifier' ? classAround(call) : null;
  const given = call.childForFieldName('arguments')?.namedChildren[0]?.namedChildren.at(-1);
  if (cls === null || !['identifier', 'invocation_expression'].includes(given?.type)) return null;
  const { name: base, unknown } = builderAt(call, given) ?? {};
  return { onto: `${cls}.${called?.name ?? f.text}()`, base, unknown };
}
