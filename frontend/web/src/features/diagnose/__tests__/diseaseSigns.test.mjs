import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DISEASE_SIGNS, openByDefault, partLabel, pickCompareImages, signsOf } from '../diseaseSigns.ts';
import { isPlantDoubt } from '../confidence.ts';
import { buildDiagnosisSpeech } from '../speechSummary.ts';

const classes = Object.values(
  JSON.parse(readFileSync(new URL('../../../../../../backend/ai-service/app/models/class_indices.json', import.meta.url), 'utf8'))
);

test('mọi lớp của model đều có dấu hiệu nhận biết, không có mã lạ', () => {
  for (const c of classes) assert.ok(signsOf(c).length >= 2, c);
  for (const c of Object.keys(DISEASE_SIGNS)) assert.ok(classes.includes(c), c);
});

test('bệnh máy đoán luôn mở; bệnh khác mở khi còn phân vân', () => {
  assert.equal(openByDefault(0, 0.99, false), true);
  assert.equal(openByDefault(1, 0.004, false), false);
  assert.equal(openByDefault(1, 0.08, false), true);
  assert.equal(openByDefault(2, 0.004, true), true);
});

test('99% mà chưa chắc là do ảnh giống cây khác', () => {
  assert.equal(isPlantDoubt(0.998, true), true);
  assert.equal(isPlantDoubt(99.8, true), true);
  assert.equal(isPlantDoubt(0.998, false), false);
  assert.equal(isPlantDoubt(0.6, true), false);
  assert.equal(isPlantDoubt(null, true), false);
});

test('bài đọc không nói "chỉ trên 99 phần trăm" khi ảnh giống cây khác', () => {
  const text = buildDiagnosisSpeech(
    {
      success: true, is_ood: false, is_uncertain: true, treatment_guidelines: [], recommended_products: [], verified_sources: [],
      result: { plant_name: 'Khoai tây', disease_name: 'Bệnh mốc sương', class_code: 'Potato___Late_blight', confidence: 0.998, severity_level: '', is_uncertain: true, top3: [] },
    },
    null
  );
  assert.match(text, /giống lá của cây khác/);
  assert.doesNotMatch(text, /phần trăm/);
});

test('ảnh mẫu: 5 ảnh ngoài vườn trước, rồi ảnh lá đơn theo thứ tự nhẹ tới nặng', () => {
  const lab = [106, 105, 104, 103, 102, 101].map((id) => ({ id, credit: 'PlantVillage (CC BY-SA 3.0)' }));
  const field = [6, 5, 4, 3, 2, 1].map((id) => ({ id, credit: 'Khuyến nông' }));
  assert.deepEqual(pickCompareImages([...lab, ...field]).map((i) => i.id), [1, 2, 3, 4, 5, 101, 102, 103, 104]);
  assert.deepEqual(pickCompareImages([...lab, field[5]]).map((i) => i.id), [1, 101, 102, 103, 104, 105, 106]);
  assert.deepEqual(pickCompareImages([]), []);
});

test('nhãn ảnh mẫu ghi bộ phận và tên cây', () => {
  assert.equal(partLabel('FRUIT', 'Cà chua'), 'Quả cà chua');
  assert.equal(partLabel('WHOLE_PLANT', 'Nho'), 'Cả cây nho');
  assert.equal(partLabel(undefined, 'Cà chua'), 'Cà chua');
  assert.equal(partLabel('LEAF', null), 'Lá');
});
