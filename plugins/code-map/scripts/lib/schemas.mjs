/**
 * The database schemas of EF Core tables: two tables of one name in different schemas are not one table.
 * A mapping that writes no schema is in the default one of its context, which may stand in another file.
 */

const EF = /^ef-/;
const textOf = (parts) => parts.map((p) => p.lit ?? `<${p.name ?? p.param ?? p.env}>`).join('');

/**
 * The points with each EF table mapping given the default schema it falls into: that of a context in its
 * own file, else the one all contexts of its project agree on, as a context takes the mapping classes of
 * its assembly. A mapping without either is left without a schema, and the default schemas are left out.
 * @param {import('./link.mjs').Point[]} points
 * @param {(file: string) => string|null} projectOf
 * @returns {import('./link.mjs').Point[]}
 */
export function withSchemas(points, projectOf) {
  const defaults = points.filter((p) => p.role === 'schema');
  if (!defaults.length) return points;
  const agreed = (of) => new Map([...Map.groupBy(defaults, of)]
    .filter(([, ps]) => new Set(ps.map((p) => textOf(p.parts))).size === 1).map(([k, [p]]) => [k, p.parts]));
  const byFile = agreed((p) => p.file);
  const byProject = agreed((p) => projectOf(p.file));
  byProject.delete(null);
  return points.filter((p) => p.role !== 'schema').map((p) => {
    if (p.kind !== 'table' || p.role !== 'map' || p.schema || !EF.test(p.rule)) return p;
    const schema = byFile.get(p.file) ?? byProject.get(projectOf(p.file));
    return schema ? { ...p, schema } : p;
  });
}

/**
 * Whether two mappings of one table name are in one schema.
 * @param {import('./link.mjs').Part[]} [a] @param {import('./link.mjs').Part[]} [b]
 * @returns {'same'|'apart'|'unsure'} unsure when one side does not say, or not in text this repository spells
 */
export function compareSchemas(a, b) {
  if (!a && !b) return 'same';
  if (!a || !b) return 'unsure';
  if (textOf(a).toLowerCase() === textOf(b).toLowerCase()) return 'same';
  return [...a, ...b].every((p) => 'lit' in p) ? 'apart' : 'unsure';
}
