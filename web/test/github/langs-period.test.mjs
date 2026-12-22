// 언어 가중 합과 로컬 날짜 계산
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weightLangs, roundToTotal } from '../../src/github/langs.mjs';
import { dayIndex, dayCount, lastDayYMD, monthRanges } from '../../src/github/period.mjs';

/**
 * TZ 를 잠깐 바꿔 fn 을 돈다. Node 는 process.env.TZ 를 바꾸면 시간대를 다시 읽는다.
 * @template T
 * @param {string} tz
 * @param {() => T} fn
 * @returns {T}
 */
function withTZ(tz, fn) {
  const prev = process.env.TZ;
  process.env.TZ = tz;
  try {
    return fn();
  } finally {
    if (prev === undefined) delete process.env.TZ;
    else process.env.TZ = prev;
  }
}

test('roundToTotal 은 합을 정확히 맞춘다', () => {
  assert.deepEqual(roundToTotal([1, 1, 1], 1000), [334, 333, 333]);
  assert.equal(roundToTotal([0.3, 7, 2.2, 9.9, 1e-6], 1000).reduce((a, b) => a + b, 0), 1000);
  assert.deepEqual(roundToTotal([0, 0], 1000), [0, 0]);
});

test('언어는 저장소 바이트 비율 x 내 커밋 수로 더한다', () => {
  const langs = new Map([
    ['me/big', { totalSize: 1000, edges: [{ name: 'TypeScript', color: '#3178c6', size: 1000 }] }],
    ['me/tiny', { totalSize: 10, edges: [{ name: 'Python', color: '#3572A5', size: 10 }] }],
  ]);
  const rows = weightLangs(langs, new Map([['me/big', 99], ['me/tiny', 1]]));
  assert.deepEqual(rows, [['TypeScript', 99, '#3178C6'], ['Python', 1, '#3572A5']]);
});

test('언어가 열 개여도 최대 8개, 합 100, 많은 순, 색 없으면 회색', () => {
  const edges = Array.from({ length: 10 }, (_, k) => ({ name: `L${k}`, color: k === 3 ? null : '#abcdef', size: 10 + k * 7 }));
  const total = edges.reduce((a, e) => a + e.size, 0);
  const rows = weightLangs(new Map([['me/a', { totalSize: total, edges }]]), new Map([['me/a', 3]]));
  assert.equal(rows.length, 8);
  assert.ok(Math.abs(rows.reduce((a, r) => a + r[1], 0) - 100) < 1e-9);
  rows.forEach((r, k) => k && assert.ok(rows[k - 1][1] >= r[1]));
  rows.forEach((r) => assert.match(r[2], /^#[0-9A-F]{6}$/));
  rows.forEach((r) => assert.equal(Math.round(r[1] * 10) / 10, r[1]));
  assert.ok(!rows.some((r) => r[0] === 'L0' || r[0] === 'L1'), '가장 작은 둘은 8위 밖');
  assert.equal(rows.find((r) => r[0] === 'L3')?.[2], '#8A8A8A');
  const gray = weightLangs(new Map([['me/a', { totalSize: 5, edges: [{ name: 'X', color: null, size: 5 }] }]]), new Map([['me/a', 1]]));
  assert.deepEqual(gray, [['X', 100, '#8A8A8A']]);
});

test('언어 정보가 없거나 커밋이 없으면 빈 목록', () => {
  assert.deepEqual(weightLangs(new Map(), new Map([['me/a', 3]])), []);
  assert.deepEqual(weightLangs(new Map([['me/a', { totalSize: 0, edges: [] }]]), new Map([['me/a', 3]])), []);
});

test('날짜 번호는 서머타임 날에도 하루씩 (로스앤젤레스)', () => {
  withTZ('America/Los_Angeles', () => {
    assert.equal(dayIndex(new Date(2026, 0, 1, 0, 0)), 0);
    assert.equal(dayIndex(new Date(2026, 2, 8, 1, 59)), 66); // 서머타임 시작 직전
    assert.equal(dayIndex(new Date(2026, 2, 8, 3, 0)), 66);
    assert.equal(dayIndex(new Date(2026, 2, 9, 0, 0)), 67);
    assert.equal(dayIndex(new Date(2026, 10, 1, 23, 0)), 304); // 서머타임 끝나는 날
    assert.equal(dayIndex(new Date(2026, 10, 2, 0, 30)), 305);
  });
});

test('Y 길이 = 1월 1일부터 오늘까지(오늘 포함), 해를 넘기면 365', () => {
  for (const tz of ['Asia/Seoul', 'America/Los_Angeles']) {
    withTZ(tz, () => {
      assert.equal(dayCount(new Date(2026, 0, 1, 0, 0)), 1);
      assert.equal(dayCount(new Date(2026, 11, 22, 23, 59)), 356);
      assert.equal(dayCount(new Date(2026, 11, 31, 12)), 365);
      assert.equal(dayCount(new Date(2027, 0, 5, 12)), 365);
      assert.equal(lastDayYMD(new Date(2026, 11, 22, 9)), '2026-12-22');
      assert.equal(lastDayYMD(new Date(2027, 0, 5, 9)), '2026-12-31');
    });
  }
});

test('달 경계는 오늘이 든 달까지', () => {
  withTZ('Asia/Seoul', () => {
    const r = monthRanges(new Date(2026, 2, 15));
    assert.equal(r.length, 3);
    assert.equal(r[0].from.toISOString(), '2025-12-31T15:00:00.000Z');
    assert.equal(r[2].to.toISOString(), '2026-03-31T15:00:00.000Z');
  });
});
