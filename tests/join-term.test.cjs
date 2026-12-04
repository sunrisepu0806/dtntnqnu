const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers.cjs');
const { parseJoinTerm, joinTermLabel, termOf, previousTerm, nextTerm, joinTermOptions } = load('lib/join-term.ts');

test('đọc các cách ghi Kỳ vào Đội trong hồ sơ và Excel', () => {
  for (const [text, key] of [['2026-1', '2026-1'], ['HK1 2026-2027', '2026-1'], ['hk2 2025–2026', '2025-2'], ['Học kỳ 1 năm 2026-2027', '2026-1'],
    ['HOC KY 2 NAM 2026 - 2027', '2026-2'], ['1/2026-2027', '2026-1'], ['  ', ''], ['', ''], [undefined, ''], [null, '']]) assert.equal(parseJoinTerm(text), key, String(text));
  for (const bad of ['HK3 2026-2027', 'HK1 2026-2028', '2026-3', 'abc', '2026', 5, {}, 'x'.repeat(61)]) assert.equal(parseJoinTerm(bad), null, String(bad));
});

test('nhãn, học kỳ theo ngày, kỳ trước và sau', () => {
  assert.equal(joinTermLabel('2026-1'), 'HK1 2026–2027'); assert.equal(joinTermLabel('sai'), '');
  assert.equal(termOf(new Date(2026, 7, 1)), '2026-1'); assert.equal(termOf(new Date(2026, 11, 2)), '2026-1');
  assert.equal(termOf(new Date(2027, 0, 5)), '2026-2'); assert.equal(termOf(new Date(2027, 6, 31)), '2026-2');
  assert.deepEqual([previousTerm('2026-1'), previousTerm('2026-2'), nextTerm('2026-1'), nextTerm('2026-2')], ['2025-2', '2026-1', '2026-2', '2027-1']);
  const list = joinTermOptions(new Date(2026, 11, 2));
  assert.deepEqual(list.slice(0, 3), ['2026-2', '2026-1', '2025-2']);
  assert.equal(list.length, 12);
  assert.deepEqual([...list].sort().reverse(), list);
});
