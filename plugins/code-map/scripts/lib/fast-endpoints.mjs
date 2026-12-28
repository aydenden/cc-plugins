/**
 * What FastEndpoints is told of a route. An endpoint sets its verb and URL in `Configure`, a group its
 * prefix in its constructor, and the application one before them all.
 */

const CLASSES = new Set(['class_declaration', 'record_declaration']);
const MEMBERS = new Set(['method_declaration', 'constructor_declaration']);
const nameOf = (n) => n?.childForFieldName('name')?.text;

/** The nearest node of some types around another; null for none. */
function around(n, types) {
  let at = n.parent;
  while (at && !types.has(at.type)) at = at.parent;
  return at;
}

/** What else an endpoint's `Configure` says of its URL. */
function underOf(text) {
  const group = /(?<![.\w])Group<([\w.]+)>/.exec(text)?.[1];
  const prefix = /(?<![.\w])RoutePrefixOverride\(\s*(?:"([^"]*)"|(?:string\.Empty)|([^)]*))\s*\)/i.exec(text);
  // where a version goes is a setting of the application
  const unsaid = /(?<![.\w])Version\((?!\s*0\b)/.test(text) || Boolean(prefix?.[2]);
  return { ...(group && { group }), ...(prefix && !prefix[2] && { prefix: prefix[1] ?? '' }), ...(unsaid && { unsaid }) };
}

/**
 * @param {import('web-tree-sitter').Node} call a call of `Get`, `Routes` and the like
 * @returns {{cls: string, verbs: string[], under: {group?: string, prefix?: string, unsaid?: true}}|null} the endpoint it
 *   sets a route of; null for one that is in no endpoint's `Configure`
 */
export function endpointOf(call) {
  const method = around(call, MEMBERS);
  if (nameOf(method) !== 'Configure' || !/^\(\s*\)$/.test(method.childForFieldName('parameters')?.text ?? '')
    || !method.children.some((c) => c.type === 'modifier' && c.text === 'override')) return null;
  const text = method.text.replace(/(?<!:)\/\/.*/g, '');
  const verbs = [...(/(?<![.\w])Verbs\(([^)]*)\)/.exec(text)?.[1] ?? '').matchAll(/(?:\bHttp\.|")(\w+)/g)].map(([, v]) => v.toUpperCase());
  return { cls: nameOf(around(method, CLASSES)), verbs, under: underOf(text) };
}

/**
 * @param {import('web-tree-sitter').Node} call a call of `Configure`
 * @returns {{name: string, parent?: string}|null} the group whose constructor it is in, and the group that one is under
 */
export function endpointGroupOf(call) {
  const cls = around(call, MEMBERS)?.type === 'constructor_declaration' && around(call, CLASSES);
  const base = cls && /\b(?:Group\b(?!<)|SubGroup<([\w.]+)>)/.exec(cls.children.find((c) => c.type === 'base_list')?.text ?? '');
  return base ? { name: nameOf(cls), ...(base[1] && { parent: base[1] }) } : null;
}

/**
 * @param {import('web-tree-sitter').Node} call the call that adds the endpoints to the application
 * @returns {import('web-tree-sitter').Node|undefined} the prefix its settings give them all
 */
export const appPrefixOf = (call) => call.childForFieldName('arguments')?.descendantsOfType('assignment_expression')
  .find((a) => /(^|\.)RoutePrefix$/.test(a.childForFieldName('left')?.text ?? ''))?.childForFieldName('right');
