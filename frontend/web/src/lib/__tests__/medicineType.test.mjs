import assert from 'node:assert/strict';
import test from 'node:test';
import { displayMedicineType, looksBiological } from '../medicineType.ts';

test('thuốc gốc đồng nhập nhầm "Sinh học" không hiện là sinh học', () => {
  assert.equal(displayMedicineType('Sinh học', 'Nano Đồng 3000ppm'), 'Gốc đồng');
  assert.equal(displayMedicineType('Sinh học', 'Giáp Đồng'), 'Gốc đồng');
  assert.equal(displayMedicineType('Sinh học', 'Kocide', 'Copper hydroxide'), 'Gốc đồng');
  assert.equal(looksBiological('Sinh học', 'Trichoderma Bacillus'), true);
  assert.equal(displayMedicineType('Hóa học', 'Nano Đồng'), 'Hóa học');
  assert.equal(displayMedicineType('Sinh học', 'Bacillus subtilis'), 'Sinh học');
});
