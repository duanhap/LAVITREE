import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hideMedicineUrls, medicineLine, splitMedicines, toggleMedicine } from '../medicineLinks.ts';

const O = 'https://lavitree.io.vn';
const A = { id: 12, name: 'Ridomil Gold 68WG', phi_days: 7 };
const B = { id: 5, name: 'Thuốc (dạng nước) 2.5SC', phi_days: null };

test('gắn hai thuốc rồi tách ra đúng lời dặn và đúng thuốc', () => {
  const text = toggleMedicine(toggleMedicine('Bác cắt lá bệnh nhé', A, O), B, O);
  assert.deepEqual(splitMedicines(text), {
    note: 'Bác cắt lá bệnh nhé',
    medicines: [
      { id: 12, label: 'Ridomil Gold 68WG, cách ly 7 ngày' },
      { id: 5, label: 'Thuốc (dạng nước) 2.5SC, chưa rõ số ngày cách ly' },
    ],
  });
});

test('bấm lại thì gỡ, chữ của chuyên gia giữ nguyên', () => {
  assert.equal(toggleMedicine(toggleMedicine('Dòng 1\n\n\nDòng 2', A, O), A, O), 'Dòng 1\n\n\nDòng 2');
  assert.equal(toggleMedicine(toggleMedicine('', A, O), A, O), '');
});

test('chỉ lấy mã thuốc, link lạ hoặc chữ thường không thành thẻ', () => {
  for (const s of ['Thuốc tham khảo: Ridomil', `Xem ${O}/store/12`, 'Thuốc tham khảo: X (javascript:alert(1)/store/1)', '']) {
    assert.deepEqual(splitMedicines(s), { note: s, medicines: [] });
  }
});

test('tin Windows xuống dòng CRLF vẫn nhận ra thuốc', () => {
  assert.equal(splitMedicines(`Dặn\r\n${medicineLine(A, O)}\r\n`).medicines.length, 1);
});

test('chỗ rút gọn không lộ địa chỉ web', () => {
  assert.equal(hideMedicineUrls(medicineLine(A, O)), 'Thuốc tham khảo: Ridomil Gold 68WG, cách ly 7 ngày');
});
