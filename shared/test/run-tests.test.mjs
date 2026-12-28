/** Which tests a change needs: the areas its files belong to, and the test files of each area. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { areaNames, areasOf, testsOf } from '../run-tests.mjs';

const TESTS = [
  'plugins/code-map/scripts/test/link.test.mjs', 'plugins/llm-wiki/scripts/lint.test.mjs', 'plugins/llm-wiki/scripts/guard.test.sh',
  'plugins/wf/scripts/test/spec.test.mjs', 'shared/test/link-corpus.test.mjs', 'shared/test/link-score.test.mjs',
  'shared/test/leak-rules.test.mjs', 'shared/test/sync.test.mjs',
];

test('a change asks for the plugin it is in, and the accuracy tools are of code-map', () => {
  assert.deepEqual(areasOf(['plugins/wf/scripts/lib/a.mjs', 'plugins/wf/README.md'], TESTS), ['wf']);
  assert.deepEqual(areasOf(['shared/import-accuracy/link-score.mjs'], TESTS), ['code-map']);
  assert.deepEqual(areasOf(['shared/test/link-score.test.mjs', 'plugins/llm-wiki/x.mjs'], TESTS), ['code-map', 'llm-wiki']);
  assert.deepEqual(areasOf(['shared/leak-guard/leak-guard.mjs'], TESTS), ['repo']);
  assert.deepEqual(areasOf(['.githooks/pre-push'], TESTS), ['repo']);
});

test('a document outside the plugins asks for nothing, any other file no area owns for everything', () => {
  assert.deepEqual(areasOf(['README.md', 'docs/plans/a.md'], TESTS), []);
  assert.deepEqual(areasOf(['tooling.json'], TESTS), areaNames(TESTS));
});

test('an original two plugins share asks for the plugins that hold a copy', () => {
  assert.deepEqual(areasOf(['shared/scripts/lib/skill-locate.mjs'], TESTS), ['long-run', 'repo', 'wf']);
});

test('the tests of an area: its folder and its share of shared/test, with the copies checked whatever changed', () => {
  assert.deepEqual(testsOf(['code-map'], TESTS), [TESTS[0], TESTS[4], TESTS[5], 'shared/test/sync.test.mjs']);
  assert.deepEqual(testsOf(['code-map'], TESTS, { corpora: false }), [TESTS[0], TESTS[5], 'shared/test/sync.test.mjs']);
  assert.deepEqual(testsOf(['llm-wiki'], TESTS), [TESTS[1], TESTS[2], 'shared/test/sync.test.mjs']);
  assert.deepEqual(testsOf([], TESTS), []);
});

test('every test of the repository is in an area, so all the areas are all the tests', () => {
  const root = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
  const all = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '*.test.mjs', '*.test.sh'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean).sort();
  assert.ok(all.length > 100);
  assert.deepEqual(testsOf(areaNames(all), all), all);
});
