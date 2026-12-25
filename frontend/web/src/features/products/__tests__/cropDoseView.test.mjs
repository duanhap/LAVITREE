import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cropDoseHeadline, cropDoseState, doseChips } from '../cropDoseView.ts';

test('tình trạng liều rõ ràng: có liều riêng, cần xem lại, chưa có số, chỉ có liều chung', () => {
  assert.equal(cropDoseState({ is_verified: true, hasNumbers: true }, true), 'verified');
  assert.equal(cropDoseState({ is_verified: false, hasNumbers: true }, true), 'pending');
  assert.equal(cropDoseState({ is_verified: true, hasNumbers: false }, false), 'no-numbers');
  assert.equal(cropDoseState(null, true), 'general-only');
  assert.equal(cropDoseState(null, false), 'none');
  assert.match(cropDoseHeadline('general-only', 'Cà chua').hint, /Dùng liều chung/);
});

test('không còn bước duyệt; người chỉ xem không bị nhắc bấm nút', () => {
  for (const s of ['verified', 'pending', 'no-numbers', 'general-only', 'none']) {
    const { title, hint } = cropDoseHeadline(s, 'Ngô');
    assert.doesNotMatch(title + hint, /duyệt/i, s);
    assert.doesNotMatch(cropDoseHeadline(s, 'Ngô', true).hint, /Bấm/, s);
  }
});

test('ô số gọn, thiếu thì bỏ', () => {
  assert.deepEqual(
    doseChips({ dose_amount: 50, dose_unit: 'ml', water_liters: 16, spray_volume_per_ha: { min: 400, max: 600 }, interval_days: { min: 7, max: 10 }, max_applications_per_season: null }),
    ['50 ml / bình 16 L', 'nước 400–600 L/ha', 'cách 7–10 ngày']
  );
  assert.deepEqual(doseChips(null), []);
});
