/**
 * Nest tokens and providers, followed from the expressions of exprs.mjs to what they stand
 * for. Pure. Two tokens are one when they lead to one declaration, or to one string however written:
 * in place, by a constant, an enum member or a static field.
 */

const DEPTH = 12; // a chain of constants and calls longer than this is a circle

/**
 * An expression as injection reads it: an array names any of its members, and an object, a string put
 * together or a part of another value names nothing.
 * @returns {import('./exprs.mjs').Expr|null}
 */
function plain(e) {
  if (!e || 'obj' in e || 'tmpl' in e || 'of' in e) return null;
  if ('list' in e || 'any' in e) return { any: (e.list ?? e.any).map((x) => plain(x?.spread ?? x)).filter(Boolean) };
  return 'fn' in e ? { fn: e.fn.filter(Boolean) } : e;
}

/** What a file declares under a name, looking into the objects it is a member of. */
function valueIn(values, name) {
  if (Object.hasOwn(values, name)) return values[name];
  const [head, ...rest] = name.split('.');
  return rest.reduce((e, key) => (e?.obj && Object.hasOwn(e.obj, key) ? e.obj[key] : undefined), Object.hasOwn(values, head) ? values[head] : undefined);
}

/**
 * @param {Array<{file: string, values?: Record<string, import('./exprs.mjs').Expr>}>} units
 * @param {(file: string, ref: string) => {file: string, name: string}|{outside: true}|null} find what a
 *   name written in a file is declared as, with the members after it; null when nothing says
 * @param {(at: {file: string, name: string}) => object|undefined} typeOf the declared type at a place
 */
export function tokenReader(units, find, typeOf) {
  const valuesOf = new Map(units.map((u) => [u.file, u.values ?? {}]));
  const valueAt = ({ file, name }) => { const v = valuesOf.get(file); return v && plain(valueIn(v, name)); };
  const isNest = (file, name) => { const at = find(file, name); return !at || 'outside' in at; };
  const text = (name) => ({ file: null, name, token: true, abstract: true });

  /**
   * What each token an expression stands for is: a declared type, or `{file, name, token}`.
   * `unread` when it cannot be told; nothing at all for a token of a library.
   * @returns {Array<object|'unread'>}
   */
  function tokens(file, expr, depth = 0) {
    const e = plain(expr);
    if (!e || depth > DEPTH) return ['unread'];
    const go = (x, at = file) => tokens(at, x, depth + 1);
    if ('text' in e) return [text(e.text)];
    if (e.any) return e.any.flatMap((x) => go(x));
    if (e.call === 'forwardRef') return (e.args?.[0]?.fn ?? []).flatMap((x) => go(x));
    if ('call' in e) return 'outside' in (find(file, e.call) ?? {}) ? [] : ['unread'];
    if (!e.ref) return ['unread'];
    const at = find(file, e.ref);
    if (!at) return ['unread'];
    if ('outside' in at) return [];
    const type = typeOf(at);
    if (type) return type.erased ? [] : [type];
    const value = valueAt(at);
    if (value && ('text' in value || 'ref' in value || value.any)) return go(value, at.file);
    if (e.ref.endsWith('.name')) { const cls = typeOf({ file: at.file, name: at.name.slice(0, -'.name'.length) }); if (cls) return [text(cls.name)]; }
    // a member of what a library call made, as `registerAs(…).KEY`
    const [head, ...rest] = at.name.split('.');
    const maker = rest.length ? valueAt({ file: at.file, name: head })?.call : null;
    if (maker && 'outside' in (find(at.file, maker) ?? {})) return [];
    return [{ ...at, line: 1, token: true, abstract: true }];
  }

  /** The classes named by an expression: `cond ? A : B` names two. */
  function named(file, expr, depth = 0) {
    const e = plain(expr);
    if (!e || depth > DEPTH) return [];
    if (e.any) return e.any.flatMap((x) => named(file, x, depth + 1));
    if (!e.ref) return [];
    const at = find(file, e.ref);
    if (!at || 'outside' in at) return [];
    const type = typeOf(at);
    return type ? [type] : named(at.file, valueAt(at), depth + 1);
  }

  /** The classes a value is made of: made itself, wrapped by what is made, or handed to a library to make. */
  function made(file, expr, depth = 0) {
    const e = plain(expr);
    if (!e || depth > DEPTH) return [];
    const go = (x, at = file) => made(at, x, depth + 1);
    if (e.any) return e.any.flatMap((x) => go(x));
    if ('new' in e) return [...named(file, { ref: e.new }), ...(e.args ?? []).flatMap((x) => go(x))];
    if ('call' in e) {
      const at = e.call && find(file, e.call);
      const fn = at && !('outside' in at) ? valueAt(at)?.fn : null;
      if (fn) return fn.flatMap((x) => go(x, at.file));
      return (e.args ?? []).flatMap((x) => (x && 'ref' in x ? named(file, x) : go(x)));
    }
    if (e.ref) { const at = find(file, e.ref); return at && !('outside' in at) && !typeOf(at) ? go(valueAt(at), at.file) : []; }
    return [];
  }

  /**
   * The tokens the decorators of a parameter name: `@Inject(T)`, or one of the repo that returns it.
   * A decorator of a library asks for something of the library's; null says none here is an injection.
   */
  function marked(file, marks) {
    for (const m of marks) {
      if (m.call === 'Inject' && isNest(file, 'Inject')) return plain(m.args?.[0]) ? tokens(file, m.args[0]) : null;
      const at = m.call && find(file, m.call);
      if (!at || 'outside' in at) return [];
      const inner = (valueAt(at)?.fn ?? []).find((x) => x.call === 'Inject');
      if (inner) return tokens(at.file, inner.args?.[0]);
    }
    return [];
  }

  return { tokens, named, made, marked };
}
