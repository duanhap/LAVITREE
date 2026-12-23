import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markBannedSubstances } from '../guardrails.ts';

test('ghi rõ thuốc cấm ngay sau tên chất trong bài Sổ tay (UAT 23/12)', () => {
  assert.equal(
    markBannedSubstances('chỉ phun thuốc (Captan, lưu huỳnh) khi cần'),
    'chỉ phun thuốc (Captan (thuốc cấm, không dùng), lưu huỳnh) khi cần'
  );
  assert.equal(
    markBannedSubstances('thuốc diệt cỏ (**Glyphosate**)'),
    'thuốc diệt cỏ (**Glyphosate (thuốc cấm, không dùng)**)'
  );
  assert.equal(markBannedSubstances('| Captan | Thuốc trừ nấm |'), '| Captan (thuốc cấm, không dùng) | Thuốc trừ nấm |');
});

test('không đụng link, chỗ đã ghi cấm và thuốc được phép', () => {
  for (const text of ['xem https://a.vn/captan-50wp nhé', 'Paraquat đã bị cấm', 'Dithane M-45, 2,4-DB, Captano', '']) {
    assert.equal(markBannedSubstances(text), text);
  }
});
