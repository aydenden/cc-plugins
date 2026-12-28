/**
 * The rows of link-forms.mjs written another way that means the same, by machine: each variant takes a
 * row's files and gives them back changed, or null where the row has nothing of what it changes. Every
 * line stays at its number, so the row's own outcome is still the one expected.
 */

import path from 'node:path/posix';

const JS = /\.(tsx?|jsx?)$/;
const OWN_IMPORT = /^import (\w+)?(?:, )?(?:\{ ([^}]*) \})? ?from '(\.\.?\/[^']+)';$/;

/** The names a line imports from a file of the row; null for any other line. */
function ownImport(line) {
  const [, whole, list, from] = OWN_IMPORT.exec(line) ?? [];
  return from ? { whole, from, names: (list ?? '').split(', ').filter(Boolean).map((s) => s.split(' as ')).map(([orig, own = orig]) => ({ orig, own })) } : null;
}

/** Every use of a name in a line of code: not a member of something, a key of an object, or in a string. */
function renamed(line, own, to) {
  return line.split(/('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")/).map((part, i) => (i % 2 ? part
    : part.replace(new RegExp(`(?<![\\w$.]|\\.\\.\\.)${own}(?![\\w$]|:)|(?<=\\.\\.\\.)${own}(?![\\w$])`, 'g'), to))).join('');
}

const mapJs = (files, change) => {
  const out = Object.fromEntries(Object.entries(files).map(([file, lines]) => [file, JS.test(file) ? change(lines, file) : lines]));
  return JSON.stringify(out) === JSON.stringify(files) ? null : out;
};

/** Each import of names from a file of the row, by what `form` makes of it: the line, and what each name is called after. */
const reimported = (form) => (files) => mapJs(files, (lines) => {
  let out = lines;
  lines.forEach((line, at) => {
    const got = ownImport(line);
    if (!got?.names.length || got.whole) return;
    const { text, names } = form(got, at);
    out = out.map((l, i) => (i === at ? text : ownImport(l) ? l : names.reduce((s, [own, to]) => renamed(s, own, to), l)));
  });
  return out;
});

/** Files with another file's import led through what `lead` says. */
const redirected = (lead, more) => (files) => {
  const added = {};
  const out = mapJs(files, (lines, file) => lines.map((line) => {
    const got = ownImport(line);
    if (!got) return line;
    const target = path.join(path.dirname(file), got.from);
    return line.replace(`'${got.from}'`, `'${lead(target, file, added, got)}'`);
  }));
  return out && { ...out, ...added, ...more };
};

const KEY = /(?<!import .*)'(?!(?:GET|POST|PUT|PATCH|DELETE)')((?:\/|\[|\w)[^'\\]*)'/;
const VERB = /(?<!import .*)'(GET|POST|PUT|PATCH|DELETE)'/;
/**
 * The first string of each marked line said by a name in its place, `declare` making what is put before
 * the first line of the file from the names and their strings.
 */
const named = (use, declare, what = KEY) => (files) => {
  const added = {};
  const out = mapJs(files, (lines, file) => {
    const keys = [];
    const next = lines.map((line) => {
      if (!/\/\/ @/.test(line) || !what.test(line)) return line;
      return line.replace(what, (_, text) => { keys.push([`KEY_${keys.length + 1}`, text]); return use(keys.at(-1)[0]); });
    });
    if (!keys.length) return lines;
    return [`${declare(keys, file, added)} ${next[0]}`, ...next.slice(1)];
  });
  return out && { ...out, ...added };
};
const relative = (file, to) => { const r = path.relative(path.dirname(file), to); return r.startsWith('.') ? r : `./${r}`; };
const inFile = (say) => (keys, file, added) => {
  const to = `${file.replace(JS, '')}.keys`;
  added[`${to}.ts`] = keys.map(([name, text]) => say(name, text));
  return `import { ${keys.map(([name]) => name).join(', ')} } from '${relative(file, to)}';`;
};

const CS_KEY = /(\[(?:Route|Http\w+)\(|\.Map(?:Get|Post|Put|Patch|Delete|Group)\()"([^"]*)"/g;

/** @type {Record<string, {does: string, make: (files: Record<string, string[]>) => Record<string, string[]>|null, path?: (file: string) => string}>} */
export const VARIANTS = {
  moved: {
    does: 'every file in a folder further down', path: (file) => `deep/er/${file}`,
    make: (files) => Object.fromEntries(Object.entries(files).map(([file, lines]) => [`deep/er/${file}`, lines])),
  },
  reversed: { does: 'the files read in the other order', make: (files) => Object.fromEntries(Object.entries(files).reverse()) },
  renamed: {
    does: 'imports under another name',
    make: reimported(({ names, from }) => ({ text: `import { ${names.map(({ orig, own }) => `${orig} as ${own}Too`).join(', ')} } from '${from}';`, names: names.map(({ own }) => [own, `${own}Too`]) })),
  },
  namespace: {
    does: 'imports as a namespace',
    make: reimported(({ names, from }, at) => ({ text: `import * as Ns${at} from '${from}';`, names: names.map(({ orig, own }) => [own, `Ns${at}.${orig}`]) })),
  },
  barrel: {
    does: 'imports through a file that exports them on',
    make: redirected((target, file, added, { whole }) => {
      const to = `${target}.barrel`;
      added[`${to}.ts`] = [`export * from './${path.basename(target)}';`, ...(whole ? [`export { default } from './${path.basename(target)}';`] : [])];
      return relative(file, to);
    }),
  },
  alias: {
    does: 'imports by a path of the tsconfig',
    make: redirected((target) => `@own/${target}`, { 'tsconfig.json': ['{ "compilerOptions": { "baseUrl": ".", "paths": { "@own/*": ["./*"] } } }'] }),
  },
  constant: { does: 'the key in a constant of the file', make: named((name) => name, (keys) => keys.map(([name, text]) => `const ${name} = '${text}';`).join(' ')) },
  imported: { does: 'the key in a constant of another file', make: named((name) => name, inFile((name, text) => `export const ${name} = '${text}';`)) },
  method: { does: 'the method in a constant of the file', make: named((name) => name, (keys) => keys.map(([name, text]) => `const ${name} = '${text}';`).join(' '), VERB) },
  function: { does: 'the key returned by a function of another file', make: named((name) => `${name}()`, inFile((name, text) => `export function ${name}() { return '${text}'; }`)) },
  member: { does: 'the key a member of an object of another file', make: named((name) => `KEYS.${name}`, (keys, file, added) => {
    const to = `${file.replace(JS, '')}.keys`;
    added[`${to}.ts`] = [`export const KEYS = { ${keys.map(([name, text]) => `${name}: '${text}'`).join(', ')} };`];
    return `import { KEYS } from '${relative(file, to)}';`;
  }) },
  field: {
    does: 'the URL in a field of the class',
    make: (files) => mapJs(files, (lines) => {
      const cls = lines.findIndex((l) => /^export class .*\{$/.test(l));
      const at = lines.findIndex((l, i) => i > cls && /\/\/ @http/.test(l) && KEY.test(l));
      if (cls < 0 || at < 0) return lines;
      const url = KEY.exec(lines[at])[1];
      return lines.map((l, i) => (i === cls ? `${l} private readonly keyUrl = '${url}';` : i === at ? l.replace(KEY, 'this.keyUrl') : l));
    }),
  },
  'cs-constant': {
    does: 'the template of a route in a constant of another file',
    make: (files) => {
      const keys = [];
      const out = Object.fromEntries(Object.entries(files).map(([file, lines]) => {
        if (!file.endsWith('.cs')) return [file, lines];
        const before = keys.length;
        const next = lines.map((l) => l.replace(CS_KEY, (_, call, text) => { keys.push(text); return `${call}RouteKeys.Key${keys.length}`; }));
        return [file, keys.length > before ? [`using Shared.Routing; ${next[0]}`, ...next.slice(1)] : lines];
      }));
      return keys.length ? { ...out, 'RouteKeys.cs': [`namespace Shared.Routing; public static class RouteKeys { ${keys.map((t, i) => `public const string Key${i + 1} = "${t}";`).join(' ')} }`] } : null;
    },
  },
};
