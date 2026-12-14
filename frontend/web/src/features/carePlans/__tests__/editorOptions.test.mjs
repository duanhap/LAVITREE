import assert from 'node:assert/strict';
import test from 'node:test';
import { diseasesForPlant, harvestDateWarning, keepDiseaseForPlant } from '../editorOptions.ts';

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

test('shortDosage: chỉ lấy đoạn có liều, mô tả dài không đổ vào ô liều', async () => {
  const { shortDosage } = await import('../editorOptions.ts');
  assert.equal(shortDosage('Pha 50g cho bình 16L nước, phun ướt đều mặt lá khi bệnh chớm xuất hiện'), 'Pha 50g cho bình 16L nước');
  assert.equal(shortDosage('Pha 40-50g cho bình 16L nước, phun phòng trừ'), 'Pha 40-50g cho bình 16L nước');
  assert.equal(shortDosage('Bị cấm lưu hành theo QĐ 278/QĐ-BNN-BVTV, tuyệt đối không sử dụng'), '');
  const long = 'Thuốc trừ bệnh phổ rộng có tác dụng nội hấp và tiếp xúc, dùng cho nhiều loại cây trồng. Pha 25ml cho bình 16 lít nước và phun đều hai mặt lá';
  const out = shortDosage(long);
  assert.ok(out.length <= 80 && out.includes('25ml'));
  assert.equal(shortDosage(''), '');
});
