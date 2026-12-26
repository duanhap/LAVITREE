import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyUsageProfile, validateUsageProfile } from '../usage-profile.ts';

const base = typeof emptyUsageProfile === 'function' ? emptyUsageProfile() : emptyUsageProfile;
const check = (dose_amount, dose_unit, water_liters) => validateUsageProfile({ ...base, dose_amount, dose_unit, water_liters });

test('chặn liều và lượng nước vô lý (UAT 26/12: 50000 g / 0 lít vẫn lưu được)', () => {
  assert.match(check(50000, 'g', 0), /Pha với nước/);
  assert.match(check(50000, 'g', 16), /quá đặc/);
  assert.match(check(5, 'kg', 16), /quá đặc/);
  assert.match(check(0, 'g', 16), /Liều mỗi lần pha/);
});

test('liều thường, vôi quét gốc, gói và liều không pha nước vẫn lưu được', () => {
  for (const args of [[50, 'g', 16], [1, 'kg', 10], [2, 'gói', 1], [50000, 'g', null], [null, null, null]]) assert.equal(check(...args), null);
});
