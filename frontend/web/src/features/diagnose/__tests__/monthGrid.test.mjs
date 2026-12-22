import test from 'node:test';
import assert from 'node:assert/strict';
import { monthCells, shiftMonth } from '../monthGrid.ts';

test('sang tháng sau và tháng trước qua năm mới', () => {
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
  assert.equal(shiftMonth('2027-01', -1), '2026-12');
});

test('tuần bắt đầu thứ Hai: 01/12/2026 là thứ Ba, có 1 ô trống', () => {
  const cells = monthCells('2026-12');
  assert.deepEqual(cells.slice(0, 2), [null, '2026-12-01']);
  assert.equal(cells.at(-1), '2026-12-31');
});

test('tháng 2 năm nhuận có 29 ngày; tháng bắt đầu Chủ nhật có 6 ô trống', () => {
  assert.equal(monthCells('2028-02').filter(Boolean).length, 29);
  assert.equal(monthCells('2026-11').indexOf('2026-11-01'), 6);
});
