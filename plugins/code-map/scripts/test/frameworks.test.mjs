import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { extractFacts } from '../lib/facts.mjs';
import { buildGraph, makeContext } from '../lib/graph.mjs';
import { openGrammars } from '../lib/grammars.mjs';

const installed = fileURLToPath(new URL('../../node_modules', import.meta.url));
const needsInstall = fs.existsSync(`${installed}/web-tree-sitter`) ? {} : { skip: 'run `npm ci --ignore-scripts` in plugins/code-map first' };

async function factOf(path, lines) {
  const grammars = await openGrammars(installed);
  const { facts } = await extractFacts([{ path, text: lines.join('\n') }], { grammars });
  return facts[0];
}

// --- template tags: the components a template renders ---

test('an Angular template uses its custom elements, not plain HTML or Angular built-ins', needsInstall, async () => {
  const f = await factOf('src/app/a.component.html', [
    '<mat-toolbar>',
    '  <app-user-card [user]="u" (select)="pick($event)"></app-user-card>',
    '  @if (ok) { <app-badge /> }',
    '  <ng-container *ngFor="let x of xs"><cdk-row></cdk-row><app-badge></app-badge></ng-container>',
    '  <ng-template #t><div>{{ title }}</div></ng-template><ng-content></ng-content>',
    '</mat-toolbar>',
  ]);
  assert.equal(f.extractor, 'tree-sitter');
  assert.deepEqual(f.uses, ['mat-toolbar', 'app-user-card', 'app-badge', 'cdk-row']);
});

test('a Vue template uses PascalCase and kebab-case components, not HTML or built-in elements', needsInstall, async () => {
  const f = await factOf('src/A.vue', [
    '<template>',
    '  <div><UserCard :user="u" /><user-list v-if="x"></user-list>',
    '  <component :is="Dyn" /><slot /><transition><UserCard /></transition></div>',
    '</template>',
    '<script setup>',
    "import UserCard from './UserCard.vue';",
    '</script>',
  ]);
  assert.deepEqual(f.uses, ['UserCard', 'user-list']);
});

test('a Svelte template uses its components, not svelte: elements', needsInstall, async () => {
  const f = await factOf('src/A.svelte', [
    '<script>',
    "  import Button from './Button.svelte';",
    '</script>',
    '{#if ok}<Button on:click={go}>Hi</Button><UI.Card />{/if}',
    '<svelte:head><title>x</title></svelte:head><div></div>',
  ]);
  assert.deepEqual(f.uses, ['Button', 'UI.Card']);
});

test('an Astro page uses its components', needsInstall, async () => {
  const f = await factOf('src/pages/index.astro', [
    '---',
    "import Layout from '../layouts/Layout.astro';",
    '---',
    '<Layout title="x"><Card client:load /><div>{x}</div></Layout>',
  ]);
  assert.deepEqual(f.uses, ['Layout', 'Card']);
});

test('a Razor component uses the components in its markup, nested or inside code blocks', needsInstall, async () => {
  const f = await factOf('Pages/Counter.razor', [
    '@page "/counter"',
    '@using MyApp.Shared',
    '',
    '<h1>Counter</h1>',
    '<NavMenu />',
    '<EditForm Model="model"><InputText @bind-Value="model.Name" /></EditForm>',
    '@if (ok) {',
    '  <Child Value="1" />',
    '}',
    '@code { private int count = 0; }',
  ]);
  assert.deepEqual(f.uses, ['NavMenu', 'EditForm', 'InputText', 'Child']);
});

// --- component definitions: the tag names other templates reach a file by ---

test('an Angular component defines its element selectors and reads its template inline or by URL', needsInstall, async () => {
  const f = await factOf('src/app/card.component.ts', [
    '@Component({',
    "  selector: 'app-user-card, [appUserCard], app-card-alt',",
    "  templateUrl: './card.component.html',",
    '  template: `<app-badge [x]="y"></app-badge><div></div>`,',
    '})',
    'export class Card {}',
    "@Directive({ selector: 'app-not-a-component' }) export class D {}",
  ]);
  assert.deepEqual(f.tags, ['app-user-card', 'app-card-alt']);
  assert.deepEqual(f.uses, ['app-badge']);
  assert.ok(f.imports.includes('./card.component.html'));
});

test('a single-file component is defined by its file name', needsInstall, async () => {
  const names = await Promise.all(['src/UserCard.vue', 'src/Button.svelte', 'src/Layout.astro', 'Shared/NavMenu.razor', 'src/a.ts']
    .map(async (p) => (await factOf(p, [''])).tags));
  assert.deepEqual(names, [['UserCard'], ['Button'], ['Layout'], ['NavMenu'], []]);
});

// --- template edges: a used tag reaches the file that defines it ---

const fact = (path, lang, { imports, uses = [], tags = [], binds = {} } = {}) =>
  ({ path, lang, extractor: 'tree-sitter', imports: imports ?? Object.values(binds), modules: [], uses, tags, binds });
const graphOf = (facts) => buildGraph({ facts, extractors: {} }, makeContext(facts.map((f) => f.path)));

test('an Angular template reaches the component whose selector it uses', () => {
  const g = graphOf([
    fact('app/list.component.ts', 'js', { imports: ['./list.component.html'] }),
    fact('app/list.component.html', 'html', { uses: ['app-card', 'mat-icon'] }),
    fact('app/card/card.component.ts', 'js', { tags: ['app-card'] }),
  ]);
  assert.deepEqual(g.edges, [
    { from: 'app/list.component.ts', to: 'app/list.component.html', kind: 'import' },
    { from: 'app/list.component.html', to: 'app/card/card.component.ts', kind: 'template' },
  ]);
});

test('a tag matches a component name regardless of case and dashes', () => {
  const g = graphOf([
    fact('pages/index.vue', 'js', { uses: ['user-list'] }),
    fact('components/UserList.vue', 'js', { tags: ['UserList'] }),
    fact('Pages/Counter.razor', 'cs', { uses: ['NavMenu'] }),
    fact('Shared/NavMenu.razor', 'cs', { tags: ['NavMenu'] }),
  ]);
  assert.deepEqual(g.edges.map((e) => `${e.from} → ${e.to} ${e.kind}`), [
    'pages/index.vue → components/UserList.vue template',
    'Pages/Counter.razor → Shared/NavMenu.razor template',
  ]);
});

test('of same-named components, the file imports one; otherwise the nearest by folder is used', () => {
  const button = (dir) => fact(`${dir}/Button.svelte`, 'js', { tags: ['Button'] });
  const g = graphOf([
    fact('src/forms/Form.svelte', 'js', { imports: ['../ui/Button.svelte'], uses: ['Button'] }),
    fact('src/forms/Other.svelte', 'js', { uses: ['Button'] }),
    button('src/ui'), button('src/forms'),
  ]);
  assert.deepEqual(g.edges.map((e) => `${e.from} → ${e.to} ${e.kind}`), [
    'src/forms/Form.svelte → src/ui/Button.svelte import',
    'src/forms/Other.svelte → src/forms/Button.svelte template',
  ]);
});

test('a tag bound to an import follows that import: a resolved one adds nothing, an outside one only reaches a file under its subpath', () => {
  const g = graphOf([
    fact('src/Form.svelte', 'js', { uses: ['Button', 'Card'], binds: { Button: 'bits-ui', Card: './Card.svelte' } }),
    fact('src/Card.svelte', 'js', { tags: ['Card'], uses: ['ActionIcon', 'Badge'], binds: { ActionIcon: '@org/ui/app/actions' } }),
    fact('src/ui/Button.svelte', 'js', { tags: ['Button'] }),
    fact('lib/ui/src/components/app/actions/ActionIcon.svelte', 'js', { tags: ['ActionIcon'] }),
    fact('src/legacy/ActionIcon.svelte', 'js', { tags: ['ActionIcon'] }),
    fact('src/App.vue', 'js', { uses: ['McpAppContainer'], binds: { McpAppContainer: '@mcp-apps/components/mcp-app-container.vue' } }),
    fact('apps/mcp/src/components/mcp-app-container.vue', 'js', { tags: ['mcp-app-container'] }),
    fact('src/Badge.svelte', 'js', { tags: ['Badge'] }),
  ]);
  assert.deepEqual(g.edges.map((e) => `${e.from} → ${e.to} ${e.kind}`), [
    'src/Form.svelte → src/Card.svelte import',
    'src/Card.svelte → lib/ui/src/components/app/actions/ActionIcon.svelte template',
    'src/Card.svelte → src/Badge.svelte template',
    'src/App.vue → apps/mcp/src/components/mcp-app-container.vue template',
  ]);
});

test('a script block binds the names it imports to their specifiers', needsInstall, async () => {
  const f = await factOf('src/A.svelte', [
    '<script>',
    "  import Card from './Card.svelte';",
    "  import { ActionIcon, Badge as B } from '@org/ui/app/actions';",
    "  import * as UI from './ui';",
    '</script>',
  ]);
  assert.deepEqual(f.binds, { Card: './Card.svelte', ActionIcon: '@org/ui/app/actions', B: '@org/ui/app/actions', UI: './ui' });
});

// --- script blocks: re-parsed by the script's own grammar ---

test('a Vue single-file component takes its imports from the script block', needsInstall, async () => {
  const f = await factOf('src/A.vue', [
    '<template><div>import x from "./not-code"</div></template>',
    '<script setup lang="ts">',
    "import UserCard from './UserCard.vue';",
    "import type { T } from './types';",
    "import { ref } from 'vue';",
    '</script>',
    '<script>',
    "export default { components: { X: require('./X.vue') } };",
    '</script>',
  ]);
  assert.equal(f.extractor, 'tree-sitter');
  assert.deepEqual(f.imports, ['./UserCard.vue', 'vue', './X.vue']);
});

test('a Svelte component takes its imports from both script blocks', needsInstall, async () => {
  const f = await factOf('src/A.svelte', [
    '<script context="module">',
    "  export { load } from './load.js';",
    '</script>',
    '<script lang="ts">',
    "  import Button from './Button.svelte';",
    "  import * as UI from './ui';",
    '</script>',
    '{#if ok}<Button>import x from "./not-code"</Button>{/if}',
  ]);
  assert.equal(f.extractor, 'tree-sitter');
  assert.deepEqual(f.imports, ['./load.js', './Button.svelte', './ui']);
});

test('an Astro component takes its imports from the frontmatter and its scripts', needsInstall, async () => {
  const f = await factOf('src/pages/index.astro', [
    '---',
    "import Layout from '../layouts/Layout.astro';",
    'const t = 1;',
    '---',
    '<Layout title={t}><p>import x from "./not-code"</p></Layout>',
    '<script>',
    "  import { init } from '../scripts/init.ts';",
    '</script>',
  ]);
  assert.equal(f.extractor, 'tree-sitter');
  assert.deepEqual(f.imports, ['../layouts/Layout.astro', '../scripts/init.ts']);
});

test('a Razor component imports its @using namespaces and declares its @namespace as C# does', needsInstall, async () => {
  const f = await factOf('Pages/Counter.razor', [
    '@namespace MyApp.Pages',
    '@using MyApp.Shared',
    '@using static MyApp.Util.Helpers',
    '@using Alias = MyApp.Other',
    '<p>@Model.Name</p>',
  ]);
  assert.equal(f.lang, 'cs');
  assert.equal(f.extractor, 'tree-sitter');
  assert.deepEqual(f.imports, ['MyApp.Shared', 'MyApp.Util.Helpers', 'MyApp.Other']);
  assert.deepEqual(f.modules, ['MyApp.Pages']);
});
