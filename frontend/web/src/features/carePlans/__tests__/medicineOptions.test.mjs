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

test('Liều: ưu tiên đúng cây, chưa có thì dùng liều chung và báo là liều chung', () => {
  assert.deepEqual(doseForPlan(ridomil, { plantName: 'Táo' }), { text: '50 g / bình 16 lít', general: false });
  const withGuide = {
    ...ridomil,
    dosage_instruction:
      'Mô tả: pha 50-75g (thuốc lá).\n\nHướng dẫn sử dụng:\n• Liều lượng: Không có liều riêng cho cà chua trên các trang đã đọc; tham khảo mức 50g/ bình 16 lít (lúa) hoặc 100g/ bình 16 lít (ngô, lạc)\n• Cách dùng: phun đều',
  };
  assert.deepEqual(doseForPlan(withGuide, { plantName: 'Cà chua' }), {
    text: 'Liều chung, xem lại nhãn: 50g/ bình 16 lít (lúa) hoặc 100g/ bình 16 lít (ngô, lạc)',
    general: true,
  });
  const daconil = { ...ridomil, usage_profile: null, dosage_instruction: 'Mô tả: x\n\nHướng dẫn sử dụng:\nPha 1 gói 15g cho bình 16 lít nước.' };
  assert.deepEqual(doseForPlan(daconil, { plantName: 'Cà chua' }), { text: 'Liều chung, xem lại nhãn: Pha 1 gói 15g cho bình 16 lít nước.', general: true });
  // Không có con số thì để trống, không điền câu "không có liều" hay thời gian cách ly vào ô liều
  const noNumber = (guide) => ({ ...ridomil, usage_profile: null, dosage_instruction: `Hướng dẫn sử dụng:\n${guide}` });
  assert.equal(doseForPlan(noNumber('• Liều lượng: Không có liều riêng cho cà chua trên các trang đã đọc.'), { plantName: 'Cà chua' }).text, '');
  assert.equal(doseForPlan(noNumber('Phun đều hai mặt lá. Cách ly: 7 ngày.'), { plantName: 'Cà chua' }).text, '');
  assert.deepEqual(doseForPlan(tarp, { plantName: 'Táo' }), { text: '', general: false });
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
