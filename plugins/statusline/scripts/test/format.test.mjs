import test from 'node:test';
import assert from 'node:assert/strict';

import { bar, basename, formatDuration, formatMoney, formatPercent, formatTokens, prettyModel, shortenPath, tildePath, truncate } from '../lib/format.mjs';

test('토큰 수는 단위가 바뀌는 경계에서 꼴이 바뀐다', () => {
  assert.equal(formatTokens(999), '999');
  assert.equal(formatTokens(1000), '1k');
  assert.equal(formatTokens(179_440), '179.4k');
  assert.equal(formatTokens(1_000_000), '1M');
});

test('기간은 큰 단위 둘만 쓰고 음수는 0 이다', () => {
  assert.equal(formatDuration(40_000), '40s');
  assert.equal(formatDuration(12 * 60_000), '12m');
  assert.equal(formatDuration(65 * 60_000), '1hr 5m');
  assert.equal(formatDuration(51 * 3_600_000), '2d 3hr');
  assert.equal(formatDuration(-5000), '0s');
});

test('퍼센트는 소수 한 자리까지, .0 은 뗀다', () => {
  assert.equal(formatPercent(18), '18%');
  assert.equal(formatPercent(23.5), '23.5%');
});

test('막대는 범위 밖 값을 끝에 붙인다', () => {
  assert.equal(bar(18), '██░░░░░░░░');
  assert.equal(bar(150, 4), '████');
  assert.equal(bar(-3, 4), '░░░░');
});

test('금액은 USD 가 아니면 통화 코드를 붙인다', () => {
  assert.equal(formatMoney(2.6091976), '$2.61');
  assert.equal(formatMoney(3, 'EUR'), '3.00 EUR');
});

test('모델 id 를 읽기 좋게 쓰고 모르는 꼴은 둔다', () => {
  assert.equal(prettyModel('claude-opus-5-5'), 'Opus 5.5');
  assert.equal(prettyModel('claude-sonnet-5-5[1m]'), 'Sonnet 5.5');
  assert.equal(prettyModel('claude-haiku-5'), 'Haiku 5');
  assert.equal(prettyModel('Default (recommended)'), 'Default');
  assert.equal(prettyModel('my-gateway-model'), 'my-gateway-model');
});

test('경로를 줄인다', () => {
  assert.equal(basename('/a/b/cc-plugins'), 'cc-plugins');
  assert.equal(tildePath('/Users/u/dev', '/Users/u'), '~/dev');
  assert.equal(tildePath('/Users/u', '/Users/u'), '~');
  assert.equal(tildePath('/Users/uu/dev', '/Users/u'), '/Users/uu/dev');
  assert.equal(tildePath('/x', undefined), '/x');
});

test('Windows 경로도 홈을 ~ 로 줄이고, 드라이브 대소문자와 구분자 표기는 가리지 않는다', () => {
  assert.equal(tildePath('C:\\Users\\me\\dev\\repo', 'C:\\Users\\me'), '~\\dev\\repo');
  assert.equal(tildePath('c:\\Users\\me\\dev', 'C:\\Users\\me'), '~\\dev');
  assert.equal(tildePath('C:/Users/me/dev', 'C:\\Users\\me'), '~/dev');
  assert.equal(tildePath('C:\\Users\\me', 'C:\\Users\\me'), '~');
  assert.equal(tildePath('C:\\Users\\meme\\dev', 'C:\\Users\\me'), 'C:\\Users\\meme\\dev');
});

test('경로는 앞쪽 폴더를 통째로 빼고 …/ 로 줄인다', () => {
  assert.equal(shortenPath('~/dev/cc-plugins/plugins/statusline', 22), '…/plugins/statusline');
  assert.equal(shortenPath('~/dev/repo', 30), '~/dev/repo');
  assert.equal(shortenPath('~/dev/repo', undefined), '~/dev/repo');
  assert.equal(shortenPath('C:\\dev\\cc-plugins\\plugins\\statusline', 22), '…\\plugins\\statusline');
});

test('마지막 폴더만으로도 넘치면 그 폴더의 앞을 자른다', () => {
  assert.equal(shortenPath('/a/very-long-folder-name', 8), '…er-name');
  assert.equal(shortenPath('/a/나윤호의-작업-폴더', 6), '…작업-폴더');
  assert.equal(shortenPath('/a/b', 1), '…');
});

test('자르기는 한도가 없으면 그대로 둔다', () => {
  assert.equal(truncate('feature/long-branch', 8), 'feature…');
  assert.equal(truncate('main', 8), 'main');
  assert.equal(truncate('main', undefined), 'main');
});
