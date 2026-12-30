import assert from 'node:assert/strict';
import test from 'node:test';

import { extractFacts } from '../lib/facts.mjs';
import { buildGraph, langOf, makeContext, resolve } from '../lib/graph.mjs';
import { specsOf } from '../lib/regex-imports.mjs';

const ctxOf = (files, manifests) => makeContext(files, manifests);

// --- langOf / specsOf ---

test('languages are picked by extension, unknown files are skipped', () => {
  assert.equal(langOf('a/b.tsx'), 'js');
  assert.equal(langOf('x.kt'), 'java');
  assert.equal(langOf('README.md'), null);
});

test('JS specifiers: import/export from, bare import, require and dynamic import; type-only imports are skipped', () => {
  const text = [
    "import a from './a';",
    "export { b } from '../b.js';",
    "import './side';",
    "const c = require('c-lib');",
    "const d = await import('./d');",
    "import type { T } from './types';",
  ].join('\n');
  assert.deepEqual(specsOf('js', text).sort(), ['../b.js', './a', './d', './side', 'c-lib'].sort());
});

test('Python specifiers include the package and each named submodule candidate', () => {
  const specs = specsOf('py', 'from .models import User, Group\nimport os, json\nfrom pkg import (a,\n b)');
  for (const s of ['.models', '.models.User', 'os', 'json', 'pkg', 'pkg.a', 'pkg.b']) assert.ok(specs.includes(s), s);
});

test('Go, Java, C and Rust specifiers', () => {
  assert.deepEqual(specsOf('go', 'import (\n  "fmt"\n  x "example.com/m/pkg/util"\n)').sort(), ['example.com/m/pkg/util', 'fmt']);
  assert.deepEqual(specsOf('java', 'import com.acme.billing.Invoice;\nimport static com.acme.Util.max;\nimport com.acme.model.*;'),
    ['com.acme.billing.Invoice', 'com.acme.Util.max', 'com.acme.model.*']);
  assert.deepEqual(specsOf('c', '#include "util.h"\n#include <stdio.h>'), ['"util.h"', '<stdio.h>']);
  assert.deepEqual(specsOf('rust', 'mod net;\npub mod db;\nuse crate::db::pool;\nuse serde::Serialize;'),
    ['mod:net', 'mod:db', 'crate::db::pool', 'serde::Serialize']);
});

// --- resolve ---

test('JS relative specifiers resolve through extensions, .js→.ts and index files; bare ones are packages', () => {
  const ctx = ctxOf(['src/a.ts', 'src/b/index.tsx', 'src/c.ts', 'src/main.ts']);
  assert.deepEqual(resolve('js', 'src/main.ts', './a', ctx), { files: ['src/a.ts'] });
  assert.deepEqual(resolve('js', 'src/main.ts', './b', ctx), { files: ['src/b/index.tsx'] });
  assert.deepEqual(resolve('js', 'src/main.ts', './c.js', ctx), { files: ['src/c.ts'] });
  assert.deepEqual(resolve('js', 'src/main.ts', '@scope/pkg/deep', ctx), { external: '@scope/pkg' });
  assert.deepEqual(resolve('js', 'src/main.ts', 'node:fs', ctx), { external: 'node' });
  assert.equal(resolve('js', 'src/main.ts', './missing', ctx), null);
});

test('one relative JS specifier asked from two folders resolves in each folder, the second ask included', () => {
  const ctx = ctxOf(['web/util.ts', 'web/main.ts', 'api/util.js', 'api/main.ts', 'api/deep/x.ts']);
  for (let round = 0; round < 2; round++) {
    assert.deepEqual(resolve('js', 'web/main.ts', './util', ctx), { files: ['web/util.ts'] });
    assert.deepEqual(resolve('js', 'api/main.ts', './util', ctx), { files: ['api/util.js'] });
    assert.equal(resolve('js', 'api/deep/x.ts', './util', ctx), null);
  }
});

test('JS paths that normalize to a folder find its index, at the root and through ..', () => {
  const ctx = ctxOf(['index.ts', 'main.ts', 'src/b/index.tsx', 'src/b/c/d.ts', 'src/e.mjs']);
  assert.deepEqual(resolve('js', 'main.ts', './', ctx), { files: ['index.ts'] });
  assert.deepEqual(resolve('js', 'src/b/c/d.ts', '..', ctx), { files: ['src/b/index.tsx'] });
  assert.deepEqual(resolve('js', 'src/b/c/d.ts', '../../e.mjs', ctx), { files: ['src/e.mjs'] });
  assert.deepEqual(resolve('js', 'src/b/c/d.ts', './.././c/./d', ctx), { files: ['src/b/c/d.ts'] });
  assert.equal(resolve('js', 'main.ts', '../outside', ctx), null);
});

test('🚨 Python "from pkg import Name" on a local package is not reported as an outside package', () => {
  const ctx = ctxOf(['app/__init__.py', 'app/models.py', 'app/views.py']);
  assert.deepEqual(resolve('py', 'app/views.py', 'app.models', ctx), { files: ['app/models.py'] });
  assert.equal(resolve('py', 'app/views.py', 'app.models.User', ctx), null);
  assert.deepEqual(resolve('py', 'app/views.py', '.models', ctx), { files: ['app/models.py'] });
  assert.deepEqual(resolve('py', 'app/views.py', 'requests', ctx), { external: 'requests' });
});

test('JS workspace packages resolve to their source by exports, then main, then src/index', () => {
  const files = [
    'packages/common/package.json', 'packages/common/src/index.ts', 'packages/common/src/utils.ts',
    'packages/plain/package.json', 'packages/plain/src/index.ts', 'packages/plain/src/deep/x.tsx',
    'packages/app/src/main.ts',
  ];
  const ctx = ctxOf(files, {
    'packages/common/package.json': JSON.stringify({
      name: '@ex/common',
      main: './dist/prod/index.js',
      exports: {
        '.': { source: './src/index.ts', default: './dist/prod/index.js' },
        './*': { source: './src/*.js', default: './dist/prod/index.js' },
      },
    }),
    'packages/plain/package.json': '{ "name": "plain", "main": "./dist/index.js" }',
    'package.json': '{ not json',
  });
  const from = 'packages/app/src/main.ts';
  assert.deepEqual(resolve('js', from, '@ex/common', ctx), { files: ['packages/common/src/index.ts'] });
  assert.deepEqual(resolve('js', from, '@ex/common/utils', ctx), { files: ['packages/common/src/utils.ts'] });
  assert.deepEqual(resolve('js', from, 'plain', ctx), { files: ['packages/plain/src/index.ts'] });
  assert.deepEqual(resolve('js', from, 'plain/deep/x', ctx), { files: ['packages/plain/src/deep/x.tsx'] });
  assert.equal(resolve('js', from, '@ex/common/missing', ctx), null);
  assert.deepEqual(resolve('js', from, '@ex/other', ctx), { external: '@ex/other' });
});

test('JS path aliases resolve by the nearest tsconfig/jsconfig above the file, through extends', () => {
  const files = [
    'apps/www/tsconfig.json', 'apps/www/app/page.tsx', 'apps/www/components/ui/button.tsx', 'apps/www/lib/utils.ts',
    'tsconfig.base.json', 'packages/ui/jsconfig.json', 'packages/ui/src/x.ts', 'packages/ui/src/y.ts',
  ];
  const ctx = ctxOf(files, {
    'apps/www/tsconfig.json': `{
      // shadcn-style alias; "@/*" holds a slash-star that is not a comment
      "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["./*"], "@/lib": ["./lib/utils.ts"], }, },
    }`,
    'tsconfig.base.json': '{ "compilerOptions": { "paths": { "#ui/*": ["packages/ui/src/*"] } } }',
    'packages/ui/jsconfig.json': '{ "extends": "../../tsconfig.base.json" }',
  });
  const page = 'apps/www/app/page.tsx';
  assert.deepEqual(resolve('js', page, '@/components/ui/button', ctx), { files: ['apps/www/components/ui/button.tsx'] });
  assert.deepEqual(resolve('js', page, '@/lib', ctx), { files: ['apps/www/lib/utils.ts'] });
  assert.deepEqual(resolve('js', 'packages/ui/src/y.ts', '#ui/x', ctx), { files: ['packages/ui/src/x.ts'] });
  assert.deepEqual(resolve('js', 'packages/ui/src/y.ts', '@/components/ui/button', ctx), { external: '@/components' });
});

test('SvelteKit $lib names src/lib of the app, whether or not a tsconfig extends the generated one', () => {
  const files = [
    'apps/a/svelte.config.js', 'apps/a/tsconfig.json', 'apps/a/scripts/tsconfig.json', 'apps/a/scripts/gen.ts',
    'apps/a/src/routes/+page.svelte', 'apps/a/src/lib/index.ts', 'apps/a/src/lib/ui/Button.svelte',
    'apps/b/svelte.config.js', 'apps/b/src/app.js', 'apps/b/src/lib/index.js',
    'other/src/lib/index.ts', 'other/main.ts',
  ];
  const ctx = ctxOf(files, {
    'apps/a/svelte.config.js': 'export default { kit: {} };\n',
    'apps/a/tsconfig.json': '{ "extends": "./.svelte-kit/tsconfig.json" }',
    'apps/a/scripts/tsconfig.json': '{ "extends": "../.svelte-kit/tsconfig.json" }',
    'apps/b/svelte.config.js': 'export default { kit: {} };\n',
  });
  const page = 'apps/a/src/routes/+page.svelte';
  assert.deepEqual(resolve('js', page, '$lib', ctx), { files: ['apps/a/src/lib/index.ts'] });
  assert.deepEqual(resolve('js', page, '$lib/ui/Button.svelte', ctx), { files: ['apps/a/src/lib/ui/Button.svelte'] });
  assert.deepEqual(resolve('js', 'apps/a/scripts/gen.ts', '$lib', ctx), { files: ['apps/a/src/lib/index.ts'] });
  assert.deepEqual(resolve('js', 'apps/b/src/app.js', '$lib', ctx), { files: ['apps/b/src/lib/index.js'] });
  assert.deepEqual(resolve('js', 'other/main.ts', '$lib', ctx), { external: '$lib' }, 'a folder without svelte.config has no $lib');
});

test('SvelteKit aliases written as literals in svelte.config resolve; computed ones are left alone', () => {
  const files = [
    'svelte.config.js', 'tsconfig.json', 'src/app.ts', 'src/lib/index.ts', '.velite/index.js', 'src/parts/a.ts', 'src/one.ts',
    'src/exact/index.ts', 'elsewhere/b.ts', 'src/late.ts', 'src/commented.ts',
  ];
  const ctx = ctxOf(files, {
    'tsconfig.json': '{ "extends": "./.svelte-kit/tsconfig.json" }',
    'svelte.config.js': `import path from 'node:path';
      const quote = /["']/; // alias: { $commented: 'src/commented.ts' }
      export default { kit: {
        adapter: adapter({ alias: true }),
        alias: {
          '$content/*': '.velite/*',
          $parts: './src/parts',
          "$one": "src/one.ts", /* $commented: 'src/commented.ts', */
          $exact: 'src/exact',
          '$exact/*': 'elsewhere/*',
          $computed: path.resolve('./src/one.ts'),
          $joined: 'src/' + 'one.ts',
          $nested: { $inner: 'src/one.ts' },
          ...more,
          $late: \`src/late.ts\`,
        },
        paths: { base: 'src/one.ts' },
      } };`,
  });
  const at = (spec) => resolve('js', 'src/app.ts', spec, ctx);
  assert.deepEqual(at('$content/index.js'), { files: ['.velite/index.js'] });
  assert.deepEqual(at('$parts/a'), { files: ['src/parts/a.ts'] }, 'a folder alias covers what is under it');
  assert.deepEqual(at('$one'), { files: ['src/one.ts'] });
  assert.deepEqual(at('$exact'), { files: ['src/exact/index.ts'] });
  assert.deepEqual(at('$exact/b'), { files: ['elsewhere/b.ts'] });
  assert.deepEqual(at('$late'), { files: ['src/late.ts'] });
  assert.deepEqual(at('$lib'), { files: ['src/lib/index.ts'] });
  for (const spec of ['$computed', '$joined', '$nested', '$inner', '$commented', 'base']) assert.deepEqual(at(spec), { external: spec });
});

test('a committed .svelte-kit/tsconfig.json is believed over svelte.config', () => {
  const ctx = ctxOf(['svelte.config.js', '.svelte-kit/tsconfig.json', 'src/app.js', 'src/lib/index.js', 'src/kept/index.js'], {
    'svelte.config.js': "export default { kit: { alias: { $x: 'src/lib' } } };",
    '.svelte-kit/tsconfig.json': '{ "compilerOptions": { "paths": { "$lib": ["../src/kept"] } } }',
  });
  assert.deepEqual(resolve('js', 'src/app.js', '$lib', ctx), { files: ['src/kept/index.js'] });
  assert.deepEqual(resolve('js', 'src/app.js', '$x', ctx), { external: '$x' });
});

test('Nuxt names the source folder ~ and @, the app root ~~ and @@, whether or not a tsconfig extends the generated one', () => {
  const files = [
    'a/nuxt.config.ts', 'a/tsconfig.json', 'a/app/app.vue', 'a/app/utils/date.ts', 'a/config/env.ts', 'a/shared/types.ts',
    'a/server/utils/db.ts', 'a/server/api/x.ts', 'a/sw/tsconfig.json', 'a/sw/sw.ts',
    'b/nuxt.config.js', 'b/app/router.options.ts', 'b/app.vue', 'b/utils/date.ts',
    'c/nuxt.config.ts', 'c/src/app.vue', 'c/src/utils/date.ts', 'c/app/utils/date.ts',
    'other/utils/date.ts', 'other/main.ts',
  ];
  const ctx = ctxOf(files, {
    'a/nuxt.config.ts': 'export default defineNuxtConfig({ modules: [] })',
    'a/tsconfig.json': '{ "files": [], "references": [{ "path": "./.nuxt/tsconfig.app.json" }] }',
    'a/sw/tsconfig.json': '{ "extends": "../.nuxt/tsconfig.app.json" }',
    'b/nuxt.config.js': 'export default {}',
    'c/nuxt.config.ts': "export default defineNuxtConfig({ srcDir: 'src/' })",
  });
  const page = 'a/app/app.vue';
  for (const spec of ['~/utils/date', '@/utils/date', '~~/app/utils/date', '@@/app/utils/date']) {
    assert.deepEqual(resolve('js', page, spec, ctx), { files: ['a/app/utils/date.ts'] }, spec);
  }
  assert.deepEqual(resolve('js', 'a/server/api/x.ts', '~~/config/env', ctx), { files: ['a/config/env.ts'] });
  assert.deepEqual(resolve('js', page, '#shared/types', ctx), { files: ['a/shared/types.ts'] });
  assert.deepEqual(resolve('js', 'a/server/api/x.ts', '#server/utils/db', ctx), { files: ['a/server/utils/db.ts'] });
  assert.deepEqual(resolve('js', 'a/sw/sw.ts', '~/utils/date', ctx), { files: ['a/app/utils/date.ts'] });
  assert.equal(resolve('js', page, '#imports', ctx), null, 'a file Nuxt generates is not in the repo');
  assert.deepEqual(resolve('js', 'b/app.vue', '~/utils/date', ctx), { files: ['b/utils/date.ts'] }, 'an app folder with only router options is no source folder');
  assert.deepEqual(resolve('js', 'c/src/app.vue', '~/utils/date', ctx), { files: ['c/src/utils/date.ts'] });
  assert.deepEqual(resolve('js', 'other/main.ts', '~/utils/date', ctx), { external: '~' }, 'a folder without nuxt.config has no ~');
});

test('Nuxt aliases written as literals at the top of nuxt.config resolve; computed and nested ones are left alone', () => {
  const ctx = ctxOf(['nuxt.config.ts', 'app/app.vue', 'app/ui/a.ts', 'mocks/b.ts', 'lib/c.ts'], {
    'nuxt.config.ts': `const { resolve } = createResolver(import.meta.url)
      export default defineNuxtConfig({
        nitro: { alias: { inner: './mocks/b.ts' }, srcDir: 'lib' },
        alias: { ui: '~/ui', '#mocks': './mocks', top: '~~/lib', 'change-case': 'scule', computed: resolve('./lib/c') },
      })`,
  });
  const at = (spec) => resolve('js', 'app/app.vue', spec, ctx);
  assert.deepEqual(at('ui/a'), { files: ['app/ui/a.ts'] });
  assert.deepEqual(at('#mocks/b'), { files: ['mocks/b.ts'] });
  assert.deepEqual(at('top/c'), { files: ['lib/c.ts'] });
  for (const spec of ['inner', 'change-case', 'computed']) assert.deepEqual(at(spec), { external: spec });
});

test('a committed .nuxt/tsconfig.json is believed over nuxt.config', () => {
  const ctx = ctxOf(['nuxt.config.ts', '.nuxt/tsconfig.json', 'app/app.vue', 'app/x.ts', 'kept/x.ts'], {
    'nuxt.config.ts': 'export default defineNuxtConfig({})',
    '.nuxt/tsconfig.json': '{ "compilerOptions": { "paths": { "~/*": ["../kept/*"] } } }',
  });
  assert.deepEqual(resolve('js', 'app/app.vue', '~/x', ctx), { files: ['kept/x.ts'] });
});

test('a JS path written .jsx finds the .tsx source, the file as written first', () => {
  const ctx = ctxOf(['src/a.tsx', 'src/b.jsx', 'src/b.tsx', 'src/main.ts']);
  assert.deepEqual(resolve('js', 'src/main.ts', './a.jsx', ctx), { files: ['src/a.tsx'] });
  assert.deepEqual(resolve('js', 'src/main.ts', './b.jsx', ctx), { files: ['src/b.jsx'] });
});

test('JS # imports resolve by the nearest package.json, after tsconfig aliases; an unresolved one is no outside package', () => {
  const files = [
    'package.json', 'root.ts', 'app/package.json', 'app/tsconfig.json', 'app/src/main.ts', 'app/src/env.node.ts',
    'app/src/lib/x.ts', 'app/src/aliased.ts', 'app/src/not-aliased.ts', 'app/lodash/index.js', 'bare/package.json', 'bare/main.ts',
  ];
  const ctx = ctxOf(files, {
    'package.json': '{ "imports": { "#root": "./root.ts" } }',
    'app/package.json': JSON.stringify({
      name: 'app',
      imports: {
        '#env': { browser: './dist/env.js', default: './src/env.node.js' },
        '#lib/*': './src/lib/*.js',
        '#both': './src/not-aliased.ts',
        '#dep': 'lodash',
      },
    }),
    'app/tsconfig.json': '{ "compilerOptions": { "paths": { "#both": ["./src/aliased.ts"] } } }',
    'bare/package.json': '{ "name": "bare" }',
  });
  const from = 'app/src/main.ts';
  assert.deepEqual(resolve('js', from, '#env', ctx), { files: ['app/src/env.node.ts'] });
  assert.deepEqual(resolve('js', from, '#lib/x', ctx), { files: ['app/src/lib/x.ts'] });
  assert.deepEqual(resolve('js', from, '#both', ctx), { files: ['app/src/aliased.ts'] });
  assert.equal(resolve('js', from, '#dep', ctx), null, 'a target outside the package is not a folder of the same name');
  assert.equal(resolve('js', from, '#missing', ctx), null);
  assert.equal(resolve('js', from, '#root', ctx), null, 'only the nearest package.json counts');
  assert.deepEqual(resolve('js', 'root.ts', '#root', ctx), { files: ['root.ts'] });
  assert.equal(resolve('js', 'bare/main.ts', '#root', ctx), null, 'a package.json without imports still ends the search');
});

test('a folder import follows the main of the package.json in that folder, then its index', () => {
  const ctx = ctxOf([
    'package.json', 'lib/api.js', 'tools/run.js', 'packages/js/package.json', 'packages/js/src/index.js', 'packages/js/index.js',
    'packages/built/package.json', 'packages/built/index.js', 'packages/dir/package.json', 'packages/dir/lib/index.js', 'packages/self/package.json', 'packages/self/index.js',
  ], {
    'package.json': '{ "main": "./lib/api.js" }',
    'packages/js/package.json': '{ "name": "@x/js", "main": "./src/index.js" }',
    'packages/built/package.json': '{ "main": "./dist/index.js" }',
    'packages/dir/package.json': '{ "main": "lib" }',
    'packages/self/package.json': '{ "main": "." }',
  });
  const from = (spec) => resolve('js', 'tools/run.js', spec, ctx);
  assert.deepEqual(from('../packages/js'), { files: ['packages/js/src/index.js'] });
  assert.deepEqual(from('../packages/js/'), { files: ['packages/js/src/index.js'] });
  assert.deepEqual(from('..'), { files: ['lib/api.js'] });
  assert.deepEqual(from('../packages/built'), { files: ['packages/built/index.js'] }, 'a main that is not committed falls back to the index');
  assert.deepEqual(from('../packages/dir'), { files: ['packages/dir/lib/index.js'] });
  assert.deepEqual(from('../packages/self'), { files: ['packages/self/index.js'] });
});

test('a type declaration is the answer only when no other file is', () => {
  const ctx = ctxOf(['a.ts', 'both.js', 'both.d.ts', 'only.d.ts', 'esm.d.mts', 'types/index.d.ts']);
  const from = (spec) => resolve('js', 'a.ts', spec, ctx);
  assert.deepEqual(from('./both'), { files: ['both.js'] });
  assert.deepEqual(from('./only'), { files: ['only.d.ts'] });
  assert.deepEqual(from('./only.js'), { files: ['only.d.ts'] });
  assert.deepEqual(from('./esm.mjs'), { files: ['esm.d.mts'] });
  assert.deepEqual(from('./types'), { files: ['types/index.d.ts'] });
});

test('a bare import is looked for under baseUrl after paths, inherited through extends', () => {
  const ctx = ctxOf([
    'app/tsconfig.json', 'app/src/a.ts', 'app/src/config/site.ts', 'app/src/types/index.d.ts', 'app/src/lib/x.ts', 'app/src/alias/x.ts',
    'app/sub/tsconfig.json', 'app/sub/b.ts', 'app/other/x.ts', 'plain/c.ts',
  ], {
    'app/tsconfig.json': '{ "compilerOptions": { "baseUrl": "./src", "paths": { "lib/*": ["alias/*"] } } }',
    'app/sub/tsconfig.json': '{ "extends": "../tsconfig.json", "compilerOptions": { "paths": { "o/*": ["../other/*"] } } }',
  });
  const from = (spec, file = 'app/src/a.ts') => resolve('js', file, spec, ctx);
  assert.deepEqual(from('config/site'), { files: ['app/src/config/site.ts'] });
  assert.deepEqual(from('types'), { files: ['app/src/types/index.d.ts'] });
  assert.deepEqual(from('lib/x'), { files: ['app/src/alias/x.ts'] });
  assert.deepEqual(from('react'), { external: 'react' });
  assert.deepEqual(from('config/site', 'app/sub/b.ts'), { files: ['app/src/config/site.ts'] });
  assert.deepEqual(from('o/x', 'app/sub/b.ts'), { files: ['app/other/x.ts'] }, 'paths are relative to an inherited baseUrl');
  assert.deepEqual(from('config/site', 'plain/c.ts'), { external: 'config' });
});

test('Go imports inside the module link to every non-test file of the package; the standard library is dropped', () => {
  const ctx = ctxOf(['go.mod', 'pkg/util/a.go', 'pkg/util/b.go', 'pkg/util/a_test.go', 'cmd/main.go'], { 'go.mod': 'module example.com/m\n' });
  assert.deepEqual(resolve('go', 'cmd/main.go', 'example.com/m/pkg/util', ctx), { files: ['pkg/util/a.go', 'pkg/util/b.go'] });
  assert.equal(resolve('go', 'cmd/main.go', 'fmt', ctx), null);
  assert.deepEqual(resolve('go', 'cmd/main.go', 'github.com/x/y/z', ctx), { external: 'github.com/x/y' });
});

test('two go modules of one name: a file means its own, any other file the one nearest the root', () => {
  const ctx = ctxOf(
    ['go.mod', 'main.go', 'pkg/util/a.go', 'pkg/only/o.go', 'test/stub/go.mod', 'test/stub/main.go', 'test/stub/pkg/util/s.go', 'tools/go.mod', 'tools/t.go'],
    { 'test/stub/go.mod': 'module example.com/m\n', 'go.mod': 'module example.com/m\n', 'tools/go.mod': 'module example.com/tools\n' },
  );
  const util = (from) => resolve('go', from, 'example.com/m/pkg/util', ctx);
  assert.deepEqual(util('main.go'), { files: ['pkg/util/a.go'] });
  assert.deepEqual(util('test/stub/main.go'), { files: ['test/stub/pkg/util/s.go'] });
  assert.deepEqual(util('tools/t.go'), { files: ['pkg/util/a.go'] });
  assert.deepEqual(resolve('go', 'test/stub/main.go', 'example.com/m/pkg/only', ctx), { files: ['pkg/only/o.go'] });
});

test('a go module reads the packages in its own vendor folder, and only it does', () => {
  const ctx = ctxOf(
    ['go.mod', 'main.go', 'sub/go.mod', 'sub/s.go', 'sub/vendor/github.com/x/y/z/z.go', 'sub/vendor/github.com/x/y/z/z_test.go', 'sub/vendor/github.com/x/y/w/w.go'],
    { 'go.mod': 'module example.com/m\n', 'sub/go.mod': 'module example.com/sub\n' },
  );
  assert.deepEqual(resolve('go', 'sub/s.go', 'github.com/x/y/z', ctx), { files: ['sub/vendor/github.com/x/y/z/z.go'] });
  assert.deepEqual(resolve('go', 'sub/vendor/github.com/x/y/z/z.go', 'github.com/x/y/w', ctx), { files: ['sub/vendor/github.com/x/y/w/w.go'] });
  assert.deepEqual(resolve('go', 'main.go', 'github.com/x/y/z', ctx), { external: 'github.com/x/y' });
});

test('Java imports resolve by package path, including wildcards and static members', () => {
  const ctx = ctxOf(['src/main/java/com/acme/billing/Invoice.java', 'src/main/java/com/acme/Util.java', 'src/main/java/com/acme/model/A.kt']);
  assert.deepEqual(resolve('java', 'x.java', 'com.acme.billing.Invoice', ctx), { files: ['src/main/java/com/acme/billing/Invoice.java'] });
  assert.deepEqual(resolve('java', 'x.java', 'com.acme.Util.max', ctx), { files: ['src/main/java/com/acme/Util.java'] });
  assert.deepEqual(resolve('java', 'x.java', 'com.acme.model.*', ctx), { files: ['src/main/java/com/acme/model/A.kt'] });
  assert.equal(resolve('java', 'x.java', 'java.util.List', ctx), null);
  assert.deepEqual(resolve('java', 'x.java', 'org.springframework.Bean', ctx), { external: 'org.springframework' });
});

test('Java imports pick the class by its whole package path, the first listed file when several end alike', () => {
  const ctx = ctxOf([
    'a/src/main/java/com/x/Util.java', 'b/src/main/java/com/y/Util.kt', 'b/src/test/java/com/y/Util.kt',
    'c/com/x/model/A.java', 'c/other/model/B.java',
  ]);
  assert.deepEqual(resolve('java', 'm.java', 'com.y.Util', ctx), { files: ['b/src/main/java/com/y/Util.kt'] });
  assert.deepEqual(resolve('java', 'm.java', 'com.x.Util', ctx), { files: ['a/src/main/java/com/x/Util.java'] });
  assert.deepEqual(resolve('java', 'm.java', 'x.Util', ctx), { files: ['a/src/main/java/com/x/Util.java'] });
  assert.deepEqual(resolve('java', 'm.java', 'model.*', ctx), { files: ['c/com/x/model/A.java', 'c/other/model/B.java'] });
  assert.deepEqual(resolve('java', 'm.java', 'com.x.model.*', ctx), { files: ['c/com/x/model/A.java'] });
  assert.deepEqual(resolve('java', 'm.java', 'org.z.Util', ctx), { external: 'org.z' });
});

test('Swift and Dart imports resolve to their module or lib files', () => {
  const ctx = ctxOf(['Sources/Core/A.swift', 'Pkg/Sources/Core/B.swift', 'Sources/CoreX/C.swift', 'app/lib/src/w.dart', 'lib/src/w.dart']);
  assert.deepEqual(resolve('swift', 'x.swift', 'Core', ctx), { files: ['Sources/Core/A.swift', 'Pkg/Sources/Core/B.swift'] });
  assert.equal(resolve('swift', 'x.swift', 'Foundation', ctx), null);
  assert.deepEqual(resolve('swift', 'x.swift', 'Alamofire', ctx), { external: 'Alamofire' });
  assert.deepEqual(resolve('dart', 'x.dart', 'package:app/src/w.dart', ctx), { files: ['app/lib/src/w.dart'] });
  assert.deepEqual(resolve('dart', 'x.dart', 'package:http/http.dart', ctx), { external: 'http' });
});

test('C includes look beside the file then at the include roots; unresolved headers are dropped', () => {
  const ctx = ctxOf(['src/net/sock.c', 'src/net/sock.h', 'include/proj/api.h']);
  assert.deepEqual(resolve('c', 'src/net/sock.c', '"sock.h"', ctx), { files: ['src/net/sock.h'] });
  assert.deepEqual(resolve('c', 'src/net/sock.c', '<proj/api.h>', ctx), { files: ['include/proj/api.h'] });
  assert.equal(resolve('c', 'src/net/sock.c', '<stdio.h>', ctx), null);
});

test('Rust mod lines and crate paths resolve to module files; outside crates are packages', () => {
  const ctx = ctxOf(['Cargo.toml', 'src/main.rs', 'src/db/mod.rs', 'src/db/pool.rs', 'src/net.rs']);
  assert.deepEqual(resolve('rust', 'src/main.rs', 'mod:net', ctx), { files: ['src/net.rs'] });
  assert.deepEqual(resolve('rust', 'src/main.rs', 'crate::db::pool::Pool', ctx), { files: ['src/db/pool.rs'] });
  assert.deepEqual(resolve('rust', 'src/db/pool.rs', 'super::Thing', ctx), null);
  assert.deepEqual(resolve('rust', 'src/main.rs', 'serde::Serialize', ctx), { external: 'serde' });
  assert.equal(resolve('rust', 'src/main.rs', 'std::fs', ctx), null);
});

// --- buildGraph ---

test('the graph has unique file edges, no self edges, and outside packages with their users', async () => {
  const sources = [
    { path: 'a.ts', text: "import b from './b';\nimport b2 from './b';\nimport x from 'lodash';" },
    { path: 'b.ts', text: "import a from './a';\nimport self from './b';" },
  ];
  const g = buildGraph(await extractFacts(sources), ctxOf(['a.ts', 'b.ts']));
  assert.deepEqual(g.edges, [{ from: 'a.ts', to: 'b.ts', kind: 'import' }, { from: 'b.ts', to: 'a.ts', kind: 'import' }]);
  assert.deepEqual(g.externals, { lodash: ['a.ts'] });
  assert.deepEqual(g.langs, { js: 2 });
});

test('🚨 root-absolute and empty JS specifiers make no edge and no outside package, and do not stop the graph', async () => {
  const sources = [{ path: 'src/main.tsx', text: "import logo from '/vite.svg';\nimport x from '';\nimport b from './b';" }];
  const g = buildGraph(await extractFacts(sources), ctxOf(['src/main.tsx', 'src/b.ts']));
  assert.deepEqual(g.edges, [{ from: 'src/main.tsx', to: 'src/b.ts', kind: 'import' }]);
  assert.deepEqual(g.externals, {});
});

// --- Integration links ---

const lit = (s) => ({ lit: s });
// a fact as a grammar read it, with the points the file holds
const fact = (path, points, extra = {}) => ({
  path, lang: 'js', extractor: 'tree-sitter', imports: [], modules: [], uses: [], tags: [], defs: [], refs: [], binds: {}, exports: [],
  points: points.map((p) => ({ conf: 'fact', rule: 'test', ...p })), ...extra,
});
const linksOf = (facts) => buildGraph({ facts, extractors: { js: 'tree-sitter' } }, ctxOf(facts.map((f) => f.path))).links
  .map((l) => `${l.from}:${l.lines[0]} -> ${l.to}:${l.lines[1]} ${l.kind} ${l.key} ${l.conf}${l.ambiguous ? ' ambiguous' : ''}`);

test('integration links join points across files, apart from the import edges', () => {
  const facts = [
    fact('web/users.ts', [{ kind: 'http', role: 'call', method: 'GET', parts: [lit('/api/users')], line: 3 }]),
    fact('srv/users.ts', [{ kind: 'http', role: 'serve', method: 'GET', parts: [lit('/api/users')], line: 5 }]),
  ];
  const g = buildGraph({ facts, extractors: { js: 'tree-sitter' } }, ctxOf(facts.map((f) => f.path)));
  assert.deepEqual(linksOf(facts), ['web/users.ts:3 -> srv/users.ts:5 http GET /api/users fact']);
  assert.deepEqual(g.edges, []);
  assert.equal(g.coverage.http.complete, true);
});

test('a prefix name is its own file\'s; an imported name is the prefix the import reaches, or the one prefix of that name', () => {
  const GET = { kind: 'http', role: 'call', method: 'GET' };
  const serve = (key, line) => ({ kind: 'http', role: 'serve', method: 'GET', parts: [lit(key)], line });
  assert.deepEqual(linksOf([
    fact('web/a.ts', [{ kind: 'http', role: 'prefix', id: 'api', parts: [lit('/a')], line: 1 }, { ...GET, base: 'api', parts: [lit('x')], line: 2 }]),
    fact('web/b.ts', [{ kind: 'http', role: 'prefix', id: 'api', parts: [lit('/b')], line: 1 }, { ...GET, base: 'api', parts: [lit('y')], line: 2 }]),
    fact('web/c.ts', [{ ...GET, base: 'api', parts: [lit('z')], line: 4 }], { imports: ['./a'], binds: { api: './a' } }),
    fact('web/d.ts', [{ ...GET, base: 'client', parts: [lit('w')], line: 6 }], { imports: ['./gen'], binds: { client: './gen' } }),
    fact('web/gen/index.ts', [], { exports: ['client'] }),
    fact('web/gen/client.ts', [{ kind: 'http', role: 'prefix', id: 'client', parts: [lit('/gen')], line: 1 }]),
    fact('srv/r.ts', [serve('/a/x', 1), serve('/b/y', 2), serve('/a/z', 3), serve('/b/x', 4), serve('/gen/w', 5)]),
  ]), [
    'web/a.ts:2 -> srv/r.ts:1 http GET /a/x fact',
    'web/b.ts:2 -> srv/r.ts:2 http GET /b/y fact',
    'web/c.ts:4 -> srv/r.ts:3 http GET /a/z fact',
    'web/d.ts:6 -> srv/r.ts:5 http GET /gen/w fact',
  ]);
});

test('an HTTP base no file defines — an injected client, a router passed in — is dropped and the link inferred; elsewhere it stays unknown', () => {
  const facts = [
    fact('web/user.service.ts', [{ kind: 'http', role: 'call', method: 'GET', base: 'this.http', parts: [lit('/api/x')], line: 3 }]),
    fact('srv/r.ts', [{ kind: 'http', role: 'serve', method: 'GET', base: 'app', parts: [lit('/api/x')], line: 1 }]),
    fact('web/a.ts', [{ kind: 'state', role: 'write', base: 'load', parts: [lit('action/fulfilled')], line: 7 }]),
  ];
  assert.deepEqual(linksOf(facts), ['web/user.service.ts:3 -> srv/r.ts:1 http GET /api/x inferred']);
  const g = buildGraph({ facts, extractors: { js: 'tree-sitter' } }, ctxOf(facts.map((f) => f.path)));
  assert.deepEqual(g.unresolved, [{ file: 'web/a.ts', line: 7, kind: 'state', why: 'base-unknown', role: 'write' }]);
});

test('through an unknown receiver, only a URL-shaped string is an HTTP call: a map read with a plain key is no point at all', () => {
  const GET = { kind: 'http', role: 'call', method: 'GET' };
  const facts = [
    fact('web/a.ts', [{ ...GET, base: 'result', parts: [lit('users')], line: 1 }, { ...GET, base: 'this.http', parts: [lit('api/users')], line: 2 }]),
    fact('srv/r.ts', [{ kind: 'http', role: 'serve', method: 'GET', parts: [lit('/users')], line: 1 }, { kind: 'http', role: 'serve', method: 'GET', parts: [lit('/api/users')], line: 2 }]),
  ];
  assert.deepEqual(linksOf(facts), ['web/a.ts:2 -> srv/r.ts:2 http GET /api/users inferred']);
  assert.deepEqual(buildGraph({ facts, extractors: { js: 'tree-sitter' } }, ctxOf(facts.map((f) => f.path))).unresolved, []);
});

test('a file a grammar did not read leaves a gap in the kinds its language could hold, so their absence is not claimed', () => {
  const facts = [
    fact('srv/legacy.py', [], { lang: 'py', extractor: 'regex' }),
    fact('cmd/main.go', [], { lang: 'go', extractor: 'regex' }),
    fact('web/a.ts', [{ kind: 'http', role: 'call', method: 'GET', parts: [lit('/x')], line: 1 }]),
  ];
  const g = buildGraph({ facts, extractors: { js: 'tree-sitter', py: 'regex', go: 'regex' } }, ctxOf(facts.map((f) => f.path)));
  assert.deepEqual(g.coverage.http, { complete: false, gaps: [{ file: 'srv/legacy.py', why: 'unread' }] });
  assert.deepEqual(g.coverage.table.gaps, [{ file: 'srv/legacy.py', why: 'unread' }]);
});

test('an environment value a key names is filled from the values given; without it the key is unresolved', () => {
  const facts = [
    fact('web/a.ts', [{ kind: 'http', role: 'call', method: 'GET', parts: [{ env: 'VITE_API' }, lit('/users')], line: 2 }]),
    fact('srv/r.ts', [{ kind: 'http', role: 'serve', method: 'GET', parts: [lit('/api/users')], line: 9 }]),
  ];
  const build = (env) => buildGraph({ facts, extractors: { js: 'tree-sitter' } }, ctxOf(facts.map((f) => f.path)), { env });
  assert.deepEqual(build({ VITE_API: '/api' }).links.map((l) => l.key), ['GET /api/users']);
  assert.deepEqual(build(undefined).unresolved, [{ file: 'web/a.ts', line: 2, kind: 'http', why: 'env-missing' }]);
});

test('the graph records which extractor read each language', async () => {
  const sources = [{ path: 'a.ts', text: '' }, { path: 'm.py', text: '' }];
  const g = buildGraph(await extractFacts(sources), ctxOf(['a.ts', 'm.py']));
  assert.deepEqual(g.extractors, { js: 'regex', py: 'regex' });
});
