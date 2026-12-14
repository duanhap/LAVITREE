import test from 'node:test';
import assert from 'node:assert/strict';
import { getHealthyBanner, severityLabel } from '../status.ts';

test('lớp khỏe, chắc chắn -> khung chúc mừng', () => {
  assert.equal(getHealthyBanner('Soybean___healthy', 'Cây khỏe mạnh', false, false), 'healthy');
});

test('lớp khỏe nhưng chưa chắc chắn -> không chúc mừng, nhắc chụp lại (loi-code/18)', () => {
  assert.equal(getHealthyBanner('Soybean___healthy', 'Cây khỏe mạnh', false, true), 'maybe_healthy');
});

test('OOD hoặc lớp bệnh -> không có khung khỏe mạnh', () => {
  assert.equal(getHealthyBanner('Soybean___healthy', 'Cây khỏe mạnh', true, false), null);
  assert.equal(getHealthyBanner('Tomato___Late_blight', 'Bệnh mốc sương', false, false), null);
  assert.equal(getHealthyBanner('Tomato___Late_blight', 'Bệnh mốc sương', false, true), null);
});

test('kết quả chưa chắc chắn không hiện mức độ khẩn (bản ghi cũ vẫn còn chữ cũ)', () => {
  const old = 'Nghiêm trọng (Cần xử lý trong 24-48h)';
  assert.equal(severityLabel(old, false, true, null), 'Chưa chắc chắn (nên chụp lại để kiểm tra)');
  assert.equal(severityLabel('Cây khỏe mạnh (Không phát hiện bệnh)', false, true, 'maybe_healthy'), 'Có thể khỏe mạnh (chưa chắc chắn)');
  assert.equal(severityLabel(old, true, false, null), null);
  assert.equal(severityLabel(old, false, false, null), old);
  assert.equal(severityLabel('', false, false, null), null);
});
