/** ASP.NET's route tokens, spelled out where a file is read and again where its controller is known. Pure. */

/**
 * Route tokens spelled out: `[controller]` is the class name without its suffix, `[action]` the
 * method's without `Async`. A name not given leaves its token as written.
 * @param {import('./link.mjs').Part[]} parts
 * @param {{cls?: string, fn?: string}} names
 */
export function routeTokens(parts, { cls, fn }) {
  return parts.map((p) => {
    if (!('lit' in p)) return p;
    let text = p.lit;
    if (cls !== undefined) text = text.replace(/\[controller\]/gi, cls.replace(/Controller$/, ''));
    if (fn !== undefined) text = text.replace(/\[action\]/gi, fn.replace(/Async$/, ''));
    return { lit: text };
  });
}
