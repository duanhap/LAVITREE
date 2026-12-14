import assert from 'node:assert/strict';
import test from 'node:test';
import { daysUntil, isoDateAfter } from '../harvestDate.ts';

// 13/12/2026 23:30 và 14/12/2026 00:30 giờ Việt Nam
const late = Date.parse('2026-12-13T16:30:00Z');
const early = Date.parse('2026-12-13T17:30:00Z');

test('đổi qua lại giữa ngày và số ngày theo giờ Việt Nam', () => {
  assert.equal(isoDateAfter(0, late), '2026-12-13');
  assert.equal(isoDateAfter(0, early), '2026-12-14');
  assert.equal(daysUntil('2027-01-20', late), 38);
  assert.equal(daysUntil('2026-12-13', late), 0);
  for (const n of [0, 3, 365]) assert.equal(daysUntil(isoDateAfter(n, early), early), n);
});

test('ngày trống, sai hoặc đã qua là chưa rõ', () => {
  for (const bad of ['', 'abc', '2026-12-12', '2060-01-01']) assert.equal(daysUntil(bad, late), null);
});

test('nút chọn nhanh ngày thu hoạch và ngày kiểu Việt Nam (P2)', async () => {
  const { HARVEST_QUICK_PICKS, vnDateAfter, daysUntil, isoDateAfter } = await import('../harvestDate.ts');
  assert.deepEqual(HARVEST_QUICK_PICKS.map((p) => p.days), [7, 14, 30, 60, 90]);
  const now = Date.parse('2026-12-14T16:30:00Z'); // 23:30 giờ Việt Nam ngày 14/12
  assert.equal(vnDateAfter(0, now), '14/12/2026');
  assert.equal(vnDateAfter(30, now), '13/01/2027');
  for (const p of HARVEST_QUICK_PICKS) assert.equal(daysUntil(isoDateAfter(p.days, now), now), p.days);
});
