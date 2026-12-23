import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const skills = new URL('../../skills/', import.meta.url);
const read = (path) => readFileSync(new URL(path, skills), 'utf8');

// 갈림길 표에 없는 참조 파일은 아무도 읽지 않고, 표에만 있는 파일은 읽다가 막힌다.
test('map-run 의 갈림길 표는 references 의 파일을 빠짐없이, 있는 것만 가리킨다', () => {
  const table = read('map-run/SKILL.md').split('\n').filter((line) => line.startsWith('| ')).join('\n');
  const routed = new Set([...table.matchAll(/`([a-z-]+\.md)`/g)].map((m) => m[1]));
  assert.deepEqual([...routed].sort(), readdirSync(new URL('map-run/references/', skills)).sort());
});

// 단계 번호로 가리키면 SKILL.md 의 절이 바뀔 때 조용히 엉뚱한 곳을 가리킨다.
test('map-run 의 참조 파일은 SKILL.md 의 절을 번호로 가리키지 않는다', () => {
  for (const name of readdirSync(new URL('map-run/references/', skills))) {
    assert.doesNotMatch(read(`map-run/references/${name}`), /SKILL\.md \d/, name);
  }
});
