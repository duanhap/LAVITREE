import assert from 'node:assert/strict';
import test from 'node:test';
import { splitSafetyBlock } from '../safetyBlock.ts';

const PHI =
  '⛔ NGUY CƠ TỒN DƯ THUỐC BVTV (KHÔNG KỊP THỜI GIAN CÁCH LY TRƯỚC NGÀY HÁI):\n' +
  'Nông sản dự kiến thu hoạch trong 2 ngày tới.\n- Không kịp: Ridomil Gold 68WG cần cách ly 7 ngày, còn 2 ngày nữa hái.\n' +
  '🌿 GIẢI PHÁP AN TOÀN THAY THẾ:\n- Cắt tỉa lá bệnh.';

test('tách khối ⛔ của hệ thống khỏi phần trả lời', () => {
  const r = splitSafetyBlock(`Cây bị mốc sương.\n\n1. Cắt lá bệnh.\n\n${PHI}`);
  assert.equal(r.body, 'Cây bị mốc sương.\n\n1. Cắt lá bệnh.');
  assert.ok(r.warning.startsWith('NGUY CƠ TỒN DƯ THUỐC BVTV'));
  assert.ok(r.warning.includes('Không kịp: Ridomil Gold 68WG'));
  assert.ok(r.warning.includes('🌿 GIẢI PHÁP AN TOÀN THAY THẾ'));
});

test('nhận ra cả khi mô hình in đậm hay câu trả lời chỉ có cảnh báo', () => {
  assert.ok(splitSafetyBlock(`**⛔ CHẤT CẤM: Paraquat** thuộc danh mục cấm.`).warning.startsWith('CHẤT CẤM: Paraquat'));
  const only = splitSafetyBlock(PHI);
  assert.equal(only.body, '');
  assert.ok(only.warning);
});

test('không có dấu ⛔ đầu dòng thì giữ nguyên', () => {
  assert.deepEqual(splitSafetyBlock('Bình thường, nói về dấu ⛔ giữa câu.'), {
    body: 'Bình thường, nói về dấu ⛔ giữa câu.',
    warning: null,
  });
  assert.deepEqual(splitSafetyBlock(undefined), { body: '', warning: null });
});
