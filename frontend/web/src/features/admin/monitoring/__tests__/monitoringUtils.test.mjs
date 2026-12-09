import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDrilldownSearch,
  computeBudgetView,
  formatBucketRange,
  formatBucketTick,
  formatMs,
  formatPct,
  normalizeWindowHours,
  resolveAutoBucket,
} from '../monitoringUtils.ts';

test('resolveAutoBucket: khớp quy tắc auto của backend', () => {
  assert.equal(resolveAutoBucket(1), '5m');
  assert.equal(resolveAutoBucket(6), '5m');
  assert.equal(resolveAutoBucket(24), '1h');
  assert.equal(resolveAutoBucket(48), '1h');
  assert.equal(resolveAutoBucket(168), '6h');
  assert.equal(resolveAutoBucket(720), '1d');
});

test('normalizeWindowHours: chỉ nhận preset hợp lệ, còn lại về 24h', () => {
  assert.equal(normalizeWindowHours('168'), 168);
  assert.equal(normalizeWindowHours('5'), 24);
  assert.equal(normalizeWindowHours(null), 24);
});

test('formatMs: ms dưới 1 giây, giây có dấu phẩy thập phân', () => {
  assert.equal(formatMs(null), '—');
  assert.equal(formatMs(undefined), '—');
  assert.equal(formatMs(0), '0 ms');
  assert.equal(formatMs(849.6), '850 ms');
  assert.equal(formatMs(4500), '4,5 s');
  assert.equal(formatMs(9120.4), '9,1 s');
  assert.equal(formatMs(125000), '125 s');
});

test('formatPct: số nguyên không có phần thập phân', () => {
  assert.equal(formatPct(98), '98%');
  assert.equal(formatPct(31.82), '31,8%');
  assert.equal(formatPct(null), '—');
});

test('computeBudgetView: còn X% ngân sách, kẹp thanh tiến độ, báo vượt', () => {
  const ok = computeBudgetView(75, 7);
  assert.equal(ok.label, 'Còn 75% ngân sách lỗi trong 7 ngày');
  assert.equal(ok.barPct, 75);
  assert.equal(ok.tone, 'ok');

  assert.equal(computeBudgetView(40, 7).tone, 'warning');
  assert.equal(computeBudgetView(10, 7).tone, 'critical');

  const over = computeBudgetView(-50, 7);
  assert.equal(over.barPct, 0);
  assert.equal(over.tone, 'critical');
  assert.match(over.label, /Đã vượt ngân sách lỗi 7 ngày/);

  const none = computeBudgetView(null, 7);
  assert.equal(none.remainingPct, null);
  assert.equal(none.tone, 'none');
});

test('formatBucketTick/formatBucketRange: đọc giờ VN từ chuỗi +07:00', () => {
  const iso = '2026-12-10T14:00:00+07:00';
  assert.equal(formatBucketTick(iso, '1h'), '14:00');
  assert.equal(formatBucketTick(iso, '1d'), '10/12');
  assert.equal(formatBucketTick(iso, '6h'), '10/12 14:00');
  assert.equal(formatBucketRange(iso, 3600), '14:00–15:00 10/12');
  assert.equal(formatBucketRange('2026-12-10T23:55:00+07:00', 300), '23:55–00:00 10/12');
  assert.equal(formatBucketRange('2026-12-10T00:00:00+07:00', 86400), 'Ngày 10/12');
});

test('buildDrilldownSearch: chuyển tab danh sách kèm khung giờ', () => {
  assert.equal(buildDrilldownSearch(1796886000, 1796889600), 'tab=traces&from_epoch=1796886000&to_epoch=1796889600');
  assert.equal(
    buildDrilldownSearch(1796886000.4, 1796889600.2, 'slow'),
    'tab=traces&from_epoch=1796886000&to_epoch=1796889601&filter=slow',
  );
});
