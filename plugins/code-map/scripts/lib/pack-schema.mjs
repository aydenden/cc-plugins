/**
 * The format of a pack: what a state library means by its functions, as data. A pack is written by whoever
 * read the library's documents, a model as often as not, so whatever this file does not name is refused.
 * pack-rows.mjs turns a pack into the rows points are read by.
 *
 * A pack:
 * - `format` the format it is written in, FORMAT
 * - `name` the first word of its keys in output (`query/todos`); those of actions and of paths into a store
 *   start with `action` and `store`, whatever the pack
 * - `packages` the packages its rules are about, each with the versions they were read for
 * - `optionsKey` the option that holds the key in options made elsewhere than where they are given
 * - `points` where state is read or written; `values` what functions of the library make
 * - `ignores` functions left without a rule on purpose, each with the reason
 * - `gaps` what touches state and cannot be said here; `sources` the documents that say what the rules say
 *
 * A row of `points` is about one of:
 * - `call` a function a package exports, by the way to it: `useQuery`, `StoreModule.forFeature`; `useDispatch()`
 *   what a call of it returns, `Dispatch#` an object of that class or type, `ActionsSubject#.next` a member of one;
 *   `package/sub#name` the one of a subpath. A default export goes by the name it is documented with,
 *   and so do its members (`Cookies.get`). A file may rename it
 *   in the import or keep what `useDispatch()` returns under any name; an alias of the repository's own in another file is
 *   not followed
 * - `method` with `on`, a method of what the functions of `on` return, or of an object of those classes or types
 * - `property` a property of an object literal, its value argument 0
 * - `variable` a variable, its value argument 0
 * A `*` in a variable, or in a call that is `distinct`, is the rest of a name given by convention, from a capital
 * on: `select*`, `use*Selector`.
 *
 * and has besides:
 * - `role` read, write or both; `noted` touches state in a way not said here, and is reported as not read
 * - `compare` how keys are: `cells` an array, cell by cell; `whole` one text; `path` names with `/` between; `action`
 *   the type of an action; `declaration` a GraphQL document passed by name, by the last word of it
 * - `distinct` where nothing says what a call is of, its name is enough
 * - `key` the argument's index, the name of an option, or a list of these to try in order
 * - `prefix` a write reaches every key under its own: true, the option that turns this off when true, or `partial`
 *   for an element of `each` that names fewer fields
 * - `optional` a missing key is an empty one
 * - `selector` the key is the path the function passed returns, past its parameter
 * - `each` a point for every element of an array; an object element is keyed by these fields, in order
 * - `perArgument` the call is read once for each argument: `all`, or `front` for all but the last
 * - `named` the key is what the name, the call or the class passed stands for
 * - `literal` the key is written in place; `follow` or is a name that leads to text elsewhere, and with `text` one that
 *   leads to none makes no point. A path is read so without being told
 *
 * A row of `values`:
 * - `call` the function
 * - `type` the type of the action it makes, a template: `$0` its first argument, `$member` the name the action is
 *   reached by, any other `$name` that option. With `$member` it makes several, one per member
 * - `under` the member that holds the actions (`slice.actions`)
 * - `each` the option whose entries `$member` stands for, where a member is spelled from the words of its entry:
 *   `loadTodos` for `Load Todos`. The case is not compared, for a library may change how it spells them
 * - `members` actions of their own under each action, `type/member`
 * - `gives` the function it makes, by the `call` of another row
 * - `is` what it makes when that is no action: `argument` its first argument as it is, `queryKeys` the keys of a query
 *   key factory, which values.mjs puts together
 */

import { rangeOf } from './versions.mjs';

export const FORMAT = 1;

// --- What a field may hold ---

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v !== '';
const isIndex = (v) => Number.isInteger(v) && v >= 0;
const listOf = (is) => (v) => Array.isArray(v) && v.length > 0 && v.every(is);
const oneOrMore = (is) => (v) => is(v) || listOf(is)(v);
const recordOf = (is) => (v) => isObject(v) && Object.values(v).every(is);
const oneOf = (...values) => ({ is: (v) => values.includes(v), says: values.map((v) => JSON.stringify(v)).join(', ') });

const WAY = /^(?:(?:@[\w.-]+\/)?[\w.-]+(?:\/[\w.-]+)*#(?=[\w$]))?[\w$*]+(?:\.[\w$]+|\(\)|#(?![\w$]))*$/;
const NAME = /^[\w$]+$/;
const NAMING = /^[\w$]*\*?[\w$]*$/;
const names = (pattern) => ({ is: oneOrMore((v) => isText(v) && pattern.test(v)), says: 'a name or a list of names' });
const TRUE = { is: (v) => v === true, says: 'true, or left out' };
const TEXT = { is: isText, says: 'a text' };
const TEXTS = { is: listOf(isText), says: 'a list of texts' };

const PACK = {
  format: { is: (v) => v === FORMAT, says: `${FORMAT}, the one this version of code-map reads` },
  name: { is: (v) => isText(v) && /^[a-z][a-z\d-]*$/.test(v), says: 'a name in small letters' },
  packages: { is: (v) => recordOf((r) => isText(r) && rangeOf(r) !== null)(v) && Object.keys(v).length > 0, says: 'an object of package names, each with a range of versions (">=4 <6", "*")' },
  optionsKey: TEXT,
  points: { is: listOf(isObject), says: 'a list of rows' },
  values: { is: listOf(isObject), says: 'a list of rows, or left out' },
  ignores: { is: recordOf(isText), says: 'an object of names, each with a reason' },
  gaps: TEXTS,
  sources: TEXTS,
};

const POINT = {
  call: names(WAY),
  method: names(NAME),
  on: names(WAY),
  property: names(NAME),
  variable: names(NAMING),
  role: oneOf('read', 'write', 'both', 'noted'),
  compare: oneOf('cells', 'whole', 'path', 'action', 'declaration'),
  distinct: TRUE,
  key: { is: oneOrMore((v) => isIndex(v) || isText(v)), says: 'the index of an argument, the name of an option, or a list of these' },
  prefix: { is: (v) => v === true || isText(v), says: 'true, the name of an option, or "partial"' },
  optional: TRUE,
  selector: TRUE,
  each: { is: oneOrMore(isText), says: 'names of fields' },
  perArgument: oneOf('all', 'front'),
  named: TRUE,
  literal: TRUE,
  follow: oneOf(true, 'text'),
};

const VALUE = {
  call: { is: (v) => isText(v) && WAY.test(v), says: 'a name' },
  type: TEXT,
  under: TEXT,
  each: TEXT,
  members: TEXTS,
  gives: TEXT,
  is: oneOf('argument', 'queryKeys'),
};

/** What a row is about: one of these, and `on` with `method`. */
const SUBJECTS = ['call', 'method', 'property', 'variable'];
const MAKES = ['type', 'gives', 'is'];

// --- Checking ---

/** What is wrong with the fields of one object: not known, missing, or of another kind. */
function fieldErrors(at, object, fields, needed) {
  return [
    ...Object.keys(object).filter((k) => !Object.hasOwn(fields, k)).map((k) => `${at}: no field is called "${k}"; there are ${Object.keys(fields).join(', ')}`),
    ...needed.filter((k) => object[k] === undefined).map((k) => `${at}: "${k}" is missing`),
    ...Object.keys(fields).filter((k) => object[k] !== undefined && !fields[k].is(object[k])).map((k) => `${at}: "${k}" must be ${fields[k].says}`),
  ];
}

const exactlyOne = (at, row, of) => (of.filter((k) => row[k] !== undefined).length === 1 ? [] : [`${at}: needs exactly one of ${of.join(', ')}`]);

function pointErrors(at, row) {
  const noted = row.role === 'noted';
  const errors = [...fieldErrors(at, row, POINT, ['role', ...(noted ? [] : ['compare', 'key'])]), ...exactlyOne(at, row, SUBJECTS)];
  const rule = (broken, text) => { if (broken) errors.push(`${at}: ${text}`); };
  rule((row.method === undefined) !== (row.on === undefined), '"method" and "on" go together');
  rule([row.call].flat().some((c) => String(c).includes('*')) && !row.distinct, 'a "*" in "call" needs "distinct", for only the name says what it is');
  rule(row.named && row.compare !== 'action', '"named" is for "compare": "action"');
  rule(row.selector && row.compare !== 'path', '"selector" is for "compare": "path"');
  rule(row.prefix === 'partial' && !row.each, '"prefix": "partial" is for a row with "each"');
  rule(row.follow && !row.literal && row.compare !== 'path', '"follow" goes beside "literal"');
  rule([row.named, row.selector, row.literal].filter(Boolean).length > 1, 'only one of "named", "selector" and "literal"');
  return errors;
}

function valueErrors(at, row, calls) {
  return [
    ...fieldErrors(at, row, VALUE, ['call']), ...exactlyOne(at, row, MAKES),
    ...(isText(row.gives) && !calls.includes(row.gives) ? [`${at}: "gives" names ${row.gives}, which no row of "values" is about`] : []),
  ];
}

/**
 * What is wrong with a pack, one sentence for each thing; empty for one that can be read.
 * @param {unknown} pack
 * @returns {string[]}
 */
export function errorsOf(pack) {
  if (!isObject(pack)) return ['a pack is an object'];
  if (pack.format !== FORMAT) return [`pack: "format" must be ${PACK.format.says}`];
  const rows = (k) => (Array.isArray(pack[k]) ? pack[k].filter(isObject) : []);
  const calls = rows('values').map((r) => r.call);
  return [
    ...fieldErrors('pack', pack, PACK, ['name', 'packages', 'points']),
    ...rows('points').flatMap((r, i) => pointErrors(`points[${i}]`, r)),
    ...rows('values').flatMap((r, i) => valueErrors(`values[${i}]`, r, calls)),
    ...calls.filter((c, i) => calls.indexOf(c) < i).map((c) => `values: ${c} has two rows`),
  ];
}
