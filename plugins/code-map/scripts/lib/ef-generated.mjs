/** The files EF Core generates beside a migration, each holding the whole model again. */

/** Regex source on the path of such a file. */
export const EF_GENERATED = '(\\.Designer|ModelSnapshot)\\.cs$';

const GENERATED = new RegExp(EF_GENERATED);
// EF indents by one style: the first brace back at the method's own indent closes it
const MODEL = /^([ \t]*)protected override void Build(?:Target)?Model\(ModelBuilder \w+\)\r?\n\1\{\r?\n([^]*?)^\1\}\r?$/m;

/**
 * A source file without the model EF wrote into it, every other line where it was.
 * @param {string} path
 * @param {string} text
 * @returns {string} the text as it is when the file is not EF's or not of the shape EF writes
 */
export function withoutModel(path, text) {
  if (!GENERATED.test(path)) return text;
  const found = MODEL.exec(text);
  if (!found) return text;
  const end = found.index + found[0].lastIndexOf('}') - found[1].length;
  const start = end - found[2].length;
  return text.slice(0, start) + found[2].replace(/[^\n]+/g, '') + text.slice(end);
}
