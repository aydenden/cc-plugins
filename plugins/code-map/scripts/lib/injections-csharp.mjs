/**
 * What one C# file says about dependency injection. ASP.NET registers by calls, so a file of
 * top-level statements that declares no type may still register. The shapes are those of injections.mjs.
 */

const TYPES = new Set(['class_declaration', 'record_declaration', 'interface_declaration', 'struct_declaration', 'enum_declaration']);
const MADE = new Set(['class_declaration', 'record_declaration']);
// a `return` inside one of these does not leave the lambda around it
const OWN_RETURNS = new Set(['lambda_expression', 'anonymous_method_expression', 'local_function_statement']);

const line = (n) => n.startPosition.row + 1;
const kids = (n, type) => n?.namedChildren.filter((c) => c.type === type) ?? [];
const hasWord = (n, word) => kids(n, 'modifier').some((m) => m.text === word);
const lastOf = (name) => name.slice(name.lastIndexOf('.') + 1);
const attributesOf = (n) => kids(n, 'attribute_list').flatMap((l) => kids(l, 'attribute')).map((a) => lastOf(a.childForFieldName('name').text));

// `Foo` and `Foo<T>` are two types, told apart as the runtime names them: Foo and Foo`1
const withArity = (name, n) => (n ? `${name}\`${n}` : name);

/**
 * The name a type node stands for, looking through the wrappers around it: `IEnumerable<A.B<C>>` → A.B`1.
 * @returns {string|null} null for a predefined type, or a wrapper that names no type
 */
function typeName(n, wrappers = []) {
  switch (n?.type) {
    case 'identifier': return n.text;
    case 'generic_name': {
      const name = n.namedChildren[0].text;
      const list = kids(n, 'type_argument_list')[0];
      if (wrappers.includes(name)) return typeName(list.namedChildren.at(-1), wrappers);
      // `typeof(I<,>)` writes only the commas between its arguments
      return withArity(name, list.namedChildren.length || list.text.split(',').length);
    }
    case 'qualified_name': {
      const own = n.childForFieldName('name');
      // what a wrapper holds is not in the namespace written before the wrapper
      if (own.type === 'generic_name' && wrappers.includes(own.namedChildren[0].text)) return typeName(own, wrappers);
      return `${typeName(n.childForFieldName('qualifier'))}.${typeName(own)}`;
    }
    case 'alias_qualified_name': return typeName(n.childForFieldName('name'), wrappers);
    case 'primary_constructor_base_type': case 'nullable_type': case 'array_type':
      return typeName(n.childForFieldName('type') ?? n.namedChildren[0], wrappers);
    default: return null;
  }
}

/** The method a call names, with the nodes of its type arguments and what it is called on. */
function calleeOf(call) {
  const f = call.childForFieldName('function');
  const member = f?.type === 'member_access_expression';
  const n = member ? f.childForFieldName('name') : f;
  const on = member ? f.childForFieldName('expression').text : '';
  if (n?.type === 'identifier') return { name: n.text, args: [], on };
  if (n?.type === 'generic_name') return { name: n.namedChildren[0].text, args: kids(n, 'type_argument_list')[0].namedChildren, on };
  return null;
}

/** The classes an argument of a registration makes: `new T()`, or a lambda giving one. */
function madeBy(n, pack) {
  switch (n?.type) {
    case 'lambda_expression': return madeBy(n.childForFieldName('body'), pack);
    case 'cast_expression': case 'parenthesized_expression': case 'return_statement': return madeBy(n.namedChildren.at(-1), pack);
    case 'object_creation_expression': return [typeName(n.childForFieldName('type'))].filter(Boolean);
    case 'invocation_expression': {
      const callee = calleeOf(n);
      return callee && (pack.locate.test(callee.name) || pack.create.includes(callee.name)) ? [typeName(callee.args[0])].filter(Boolean) : [];
    }
    case 'block': {
      const out = [];
      const stack = [n];
      while (stack.length) for (const c of stack.pop().namedChildren) {
        if (c.type === 'return_statement') out.push(...madeBy(c, pack));
        else if (!OWN_RETURNS.has(c.type)) stack.push(c);
      }
      return out;
    }
    default: return [];
  }
}

/**
 * @param {typeof import('./di-packs.mjs').DI_PACKS[number]} pack
 * @param {{nodes: import('web-tree-sitter').Node[], types: string[]}} walk
 * @returns {import('./injections.mjs').Injections}
 */
export function csharpInjections(pack, { nodes, types }) {
  const out = { types: [], wants: [], gives: [] };
  // `T` of a generic helper names no type, though a package may have one of that name
  const params = new Set(nodes.filter((_, i) => TYPES.has(types[i]) || types[i] === 'method_declaration')
    .flatMap((n) => kids(kids(n, 'type_parameter_list')[0], 'type_parameter')).map((p) => p.childForFieldName('name')?.text));
  const give = (g) => { if (!params.has(g.as)) out.gives.push(g); };
  const want = (at, typeNode, more) => {
    const type = typeName(typeNode, pack.wrappers);
    if (type && !params.has(type)) out.wants.push({ type, line: line(at), ...more });
  };
  const wantParams = (list, more) => { for (const p of kids(list, 'parameter')) want(p, p.childForFieldName('type'), more); };

  function readType(n) {
    const own = n.childForFieldName('name').text;
    const name = withArity(own, kids(kids(n, 'type_parameter_list')[0], 'type_parameter').length);
    const anns = attributesOf(n);
    const makes = MADE.has(n.type) && !hasWord(n, 'abstract') && !hasWord(n, 'static');
    const constructors = kids(n.childForFieldName('body'), 'constructor_declaration').filter((c) => !hasWord(c, 'static')).map((c) => c.childForFieldName('parameters'));
    // the container takes the constructor with the most parameters it can fill
    const list = kids(n, 'parameter_list')[0] ?? constructors.toSorted((a, b) => kids(b, 'parameter').length - kids(a, 'parameter').length)[0];
    const supers = kids(n, 'base_list').flatMap((b) => b.namedChildren.map((t) => typeName(t))).filter(Boolean);
    out.types.push({
      name, line: line(n), ...(!makes && { abstract: true }), ...(supers.length && { supers }), ...(hasWord(n, 'partial') && { partial: true }),
      ...(kids(list, 'parameter').length && { built: true }),
      ...((anns.some((a) => pack.activated.includes(a)) || pack.activatedName.test(own)) && { activated: true }),
    });
    if (makes) wantParams(list, { by: name, ifGiven: true });
  }

  function readCall(n) {
    const callee = calleeOf(n);
    if (!callee) return;
    const args = kids(n.childForFieldName('arguments'), 'argument').map((a) => a.namedChildren.at(-1));
    const { name } = callee;
    if (pack.register.test(name) || (pack.describe.test(name) && callee.on.endsWith('ServiceDescriptor'))) {
      const typeofs = args.filter((a) => a?.type === 'typeof_expression').map((a) => typeName(a.childForFieldName('type')));
      const written = callee.args.length ? callee.args.map((a) => typeName(a)) : typeofs;
      const made = args.flatMap((a) => madeBy(a, pack));
      const as = written[0] ?? made[0];
      // a type registered alone is its own class, unless something else is handed over for it
      const alone = callee.args.length ? !args.length : args.length === 1;
      const makes = written[1] ? [written[1]] : made.length ? made : alone && as ? [as] : [];
      if (as) give({ as, makes, line: line(n) });
    } else if (pack.registerItself.test(name) && callee.args[0]) {
      const [as, make = as] = callee.args.map((a) => typeName(a));
      if (as) give({ as, makes: [make].filter(Boolean), line: line(n) });
    }
    if (pack.locate.test(name)) want(n, callee.args[0]);
    if (pack.endpoint.test(name)) for (const a of args) {
      if (a?.type === 'lambda_expression') wantParams(a.childForFieldName('parameters'), { ifGiven: true });
      else if (a?.type === 'identifier') handlers.add(a.text);
    }
  }

  const handlers = new Set();
  const methods = [];
  nodes.forEach((n, i) => {
    if (TYPES.has(types[i]) && n.childForFieldName('name')) readType(n);
    else if (types[i] === 'invocation_expression') readCall(n);
    else if (types[i] === 'method_declaration') methods.push(n);
  });
  for (const m of methods) {
    const list = m.childForFieldName('parameters');
    if (handlers.has(m.childForFieldName('name').text)) wantParams(list, { ifGiven: true });
    else for (const p of kids(list, 'parameter')) if (attributesOf(p).some((a) => pack.inject.includes(a))) want(p, p.childForFieldName('type'));
  }
  return out;
}
