import test from 'node:test';
import assert from 'node:assert/strict';
import { getHealthyBanner } from '../status.ts';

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
