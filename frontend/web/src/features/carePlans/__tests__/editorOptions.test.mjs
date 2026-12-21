import assert from 'node:assert/strict';
import test from 'node:test';
import { diseasesForPlant, harvestDateWarning, harvestPassedNote, keepDiseaseForPlant, pastDateQuestion } from '../editorOptions.ts';

const diseases = [
  { classCode: 'Tomato___Late_blight', plantName: 'Cà chua', commonNameVi: 'Mốc sương' },
  { classCode: 'Tomato___Early_blight', plantName: 'Cà chua', commonNameVi: 'Đốm vòng' },
  { classCode: 'Corn___Common_rust', plantName: 'Ngô', commonNameVi: 'Gỉ sắt' },
];

test('chọn cây thì chỉ còn bệnh của cây đó (không phân biệt hoa thường / khoảng trắng)', () => {
  assert.deepEqual(diseasesForPlant(diseases, ' cà chua ').map((d) => d.classCode), ['Tomato___Late_blight', 'Tomato___Early_blight']);
  assert.deepEqual(diseasesForPlant(diseases, 'Ngô').map((d) => d.classCode), ['Corn___Common_rust']);
  assert.equal(diseasesForPlant(diseases, '').length, 3);
  assert.equal(diseasesForPlant(diseases, null).length, 3);
  assert.equal(diseasesForPlant(diseases, 'Lúa').length, 0);
});

test('đổi cây: bệnh không thuộc cây mới thì để trống, không tự chọn mục đầu', () => {
  assert.equal(keepDiseaseForPlant('Tomato___Late_blight', diseases, 'Ngô'), '');
  assert.equal(keepDiseaseForPlant('Tomato___Late_blight', diseases, 'Cà chua'), 'Tomato___Late_blight');
  assert.equal(keepDiseaseForPlant('', diseases, 'Cà chua'), '');
  assert.equal(keepDiseaseForPlant('Corn___Common_rust', diseases, ''), 'Corn___Common_rust');
});

test('ngày thu hoạch đã qua thì cảnh báo; hôm nay hoặc sau thì không', () => {
  assert.ok(harvestDateWarning('2026-12-13', '2026-12-14'));
  assert.equal(harvestDateWarning('2026-12-14', '2026-12-14'), null);
  assert.equal(harvestDateWarning('2027-01-01', '2026-12-14'), null);
  assert.equal(harvestDateWarning('', '2026-12-14'), null);
});

test('isoDateToVn: ngày ISO thành dd/mm/yyyy, không lệch múi giờ', async () => {
  const { isoDateToVn } = await import('../editorOptions.ts');
  assert.equal(isoDateToVn('2026-12-13'), '13/12/2026');
  assert.equal(isoDateToVn('2027-01-05T00:00:00Z'), '05/01/2027');
  assert.equal(isoDateToVn(null), '');
});

test('hỏi lại khi lưu ngày đã qua, chỉ khi ngày vừa nhập hoặc vừa đổi', () => {
  const today = '2026-12-21';
  assert.match(pastDateQuestion('harvest', '2026-12-01', null, today), /Ngày hái 01\/12\/2026 đã qua/);
  assert.match(pastDateQuestion('step', '2025-01-01', '', today), /Ngày 01\/01\/2025 đã qua/);
  assert.equal(pastDateQuestion('step', '2025-01-01', '2025-01-01', today), null);
  assert.equal(pastDateQuestion('harvest', '2026-12-21', null, today), null);
  assert.equal(pastDateQuestion('step', '', null, today), null);
});

test('ngày hái đã qua thì mời sửa ngày hái hoặc kết thúc vụ', () => {
  assert.match(harvestPassedNote('2026-12-01', '2026-12-21'), /Kết thúc vụ/);
  assert.equal(harvestPassedNote('2026-12-30', '2026-12-21'), null);
  assert.equal(harvestPassedNote(null, '2026-12-21'), null);
});
