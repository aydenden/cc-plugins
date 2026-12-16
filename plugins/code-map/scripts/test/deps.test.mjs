import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { lockProblems } from '../lib/deps.mjs';

const pluginFile = (name) => JSON.parse(fs.readFileSync(new URL(`../../${name}`, import.meta.url), 'utf8'));

const pkgOf = (dependencies) => ({ name: 'p', private: true, dependencies });
const lockOf = (dependencies, extra = {}) => ({
  name: 'p',
  lockfileVersion: 3,
  requires: true,
  packages: {
    '': { name: 'p', dependencies },
    ...Object.fromEntries(Object.entries(dependencies).map(([n, v]) => [`node_modules/${n}`, {
      version: v,
      resolved: `https://registry.npmjs.org/${n}/-/${n}-${v}.tgz`,
      integrity: 'sha512-x',
    }])),
    ...extra,
  },
});

// --- the plugin's own files ---

test('the plugin package and lockfile satisfy the auto-install rules', () => {
  assert.deepEqual(lockProblems(pluginFile('package.json'), pluginFile('package-lock.json')), []);
});

test('the plugin depends on exactly the three approved packages', () => {
  assert.deepEqual(pluginFile('package.json').dependencies, {
    'web-tree-sitter': '0.27.3',
    'tree-sitter-wasm': '2.0.5',
    xstate: '5.33.5',
  });
});

// --- rule violations ---

test('a clean pair has no problems', () => {
  assert.deepEqual(lockProblems(pkgOf({ a: '1.2.3' }), lockOf({ a: '1.2.3' })), []);
});

test('a range instead of an exact version is reported', () => {
  const problems = lockProblems(pkgOf({ a: '^1.2.3' }), lockOf({ a: '^1.2.3' }));
  assert.ok(problems.some((p) => p.includes('a') && p.includes('exact')), problems.join('\n'));
});

test('git and file dependencies are reported', () => {
  for (const spec of ['git+https://github.com/x/a.git', 'file:../a', 'github:x/a']) {
    const problems = lockProblems(pkgOf({ a: spec }), lockOf({ a: spec }));
    assert.ok(problems.length > 0, spec);
  }
});

test('overrides in package.json are reported', () => {
  const problems = lockProblems({ ...pkgOf({ a: '1.0.0' }), overrides: { b: '2.0.0' } }, lockOf({ a: '1.0.0' }));
  assert.ok(problems.some((p) => p.includes('overrides')), problems.join('\n'));
});

test('a lockfile that is not v3 is reported', () => {
  const problems = lockProblems(pkgOf({ a: '1.0.0' }), { ...lockOf({ a: '1.0.0' }), lockfileVersion: 2 });
  assert.ok(problems.some((p) => p.includes('lockfileVersion')), problems.join('\n'));
});

test('a lockfile out of step with package.json is reported', () => {
  const missing = lockProblems(pkgOf({ a: '1.0.0', b: '1.0.0' }), lockOf({ a: '1.0.0' }));
  assert.ok(missing.some((p) => p.includes('b')), missing.join('\n'));
  const stale = lockProblems(pkgOf({ a: '1.0.1' }), lockOf({ a: '1.0.0' }));
  assert.ok(stale.some((p) => p.includes('a')), stale.join('\n'));
});

test('a locked package without an integrity hash or from outside the registry is reported', () => {
  const lock = lockOf({ a: '1.0.0' });
  delete lock.packages['node_modules/a'].integrity;
  assert.ok(lockProblems(pkgOf({ a: '1.0.0' }), lock).some((p) => p.includes('integrity')));
  const elsewhere = lockOf({ a: '1.0.0' });
  elsewhere.packages['node_modules/a'].resolved = 'https://example.com/a.tgz';
  assert.ok(lockProblems(pkgOf({ a: '1.0.0' }), elsewhere).some((p) => p.includes('registry')));
});
