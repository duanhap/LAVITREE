import test from 'node:test';
import assert from 'node:assert/strict';
import { canSchedule, doseForPlan, lastSprayDate, pickMedicines } from '../medicineOptions.ts';

const ridomil = {
  id: 1, name: 'Ridomil Gold 68WG', active_ingredient: 'Mancozeb', medicine_type: 'Hóa học', phi_days: 14,
  target_diseases: ['Tomato___Late_blight'],
  usage_profile: { plant_rules: { 'Táo': { is_verified: false, usage_profile: { dose_text: '50 g / bình 16 lít', interval_days: { min: 7, max: 10 } } } } },
};
const ortiva = {
  id: 10, name: 'Ortiva', active_ingredient: 'Azoxystrobin', medicine_type: 'Hóa học', phi_days: 7, target_diseases: [],
  usage_profile: { interval_days: { min: 7, max: 10 }, max_applications_per_season: 3 },
};
const tarp = { id: 12, name: 'Bạt trải diệt cỏ', active_ingredient: null, medicine_type: 'Vật tư canh tác', phi_days: null };

test('Liều chỉ lấy đúng cây của kế hoạch, cây khác thì để trống', () => {
  assert.equal(doseForPlan(ridomil, { plantName: 'Táo' }), '50 g / bình 16 lít');
  assert.equal(doseForPlan(ridomil, { plantName: 'Cà chua' }), '');
  assert.equal(doseForPlan(tarp, { plantName: 'Táo' }), '');
});

test('canSchedule: phiếu chưa duyệt hoặc thiếu số lần thì chưa xếp lịch được', () => {
  assert.equal(canSchedule(ridomil, { plantName: 'Táo' }), false);
  assert.equal(canSchedule(ortiva, { plantName: 'Cà chua' }), true);
  assert.equal(canSchedule(tarp, {}), false);
});

test('pickMedicines: gõ tên bệnh không dấu vẫn ra, việc phun không hiện bạt, thuốc đúng bệnh lên đầu', () => {
  const diseases = [{ classCode: 'Tomato___Late_blight', commonNameVi: 'Bệnh mốc sương' }];
  const all = [tarp, ortiva, ridomil];
  assert.deepEqual(pickMedicines(all, { stepType: 'SPRAY', search: 'moc suong', diseases }).map((m) => m.id), [1]);
  assert.deepEqual(pickMedicines(all, { stepType: 'SPRAY', search: '', diseaseCode: 'Tomato___Late_blight' }).map((m) => m.id), [1, 10]);
  assert.deepEqual(pickMedicines(all, { stepType: 'FERTILIZE', search: '' }).map((m) => m.id), [12]);
});

test('lastSprayDate: cùng luật với Core (phải còn hơn số ngày cách ly)', () => {
  assert.equal(lastSprayDate(ridomil, '2027-01-05'), '2026-12-21');
  assert.equal(lastSprayDate({ ...ortiva, medicine_type: 'Sinh học', phi_days: 0 }, '2027-01-05'), '2027-01-05');
  assert.equal(lastSprayDate(tarp, '2027-01-05'), null);
});
