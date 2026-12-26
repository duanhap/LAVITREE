import test from 'node:test';
import assert from 'node:assert/strict';
import { doseLine, howLine } from '../stepHow.ts';

test('liều có nhãn đúng loại việc, không lặp chữ "liều"', () => {
  assert.equal(doseLine('SPRAY', '50 g / bình 16 lít'), 'Liều pha: 50 g / bình 16 lít');
  assert.equal(doseLine('FERTILIZE', '1 kg/m²'), 'Liều bón: 1 kg/m²');
  assert.equal(doseLine('SPRAY', 'Liều chung, xem lại nhãn: 50 g'), 'Liều chung, xem lại nhãn: 50 g');
  assert.equal(doseLine('SPRAY', 'Cửa hàng chưa có liều: xem trên nhãn hoặc hỏi kỹ sư'), 'Cửa hàng chưa có liều: xem trên nhãn hoặc hỏi kỹ sư');
  assert.equal(doseLine('CULTURAL', null), '');
  assert.equal(doseLine('SPRAY', '  '), '');
});

test('ghi chú bỏ câu dời ngày, giữ cách làm', () => {
  assert.equal(howLine('Dời từ 28/12/2026 vì trùng lịch phun khác. Phun ướt đều hai mặt lá.'), 'Phun ướt đều hai mặt lá.');
  assert.equal(howLine('Thu gom lá bệnh.'), 'Thu gom lá bệnh.');
  assert.equal(howLine('Dời từ 31/12/2026 để làm sau khi phun.'), '');
  assert.equal(howLine(undefined), '');
});
