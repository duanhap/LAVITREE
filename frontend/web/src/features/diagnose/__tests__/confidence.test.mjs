import test from 'node:test';
import assert from 'node:assert/strict';
import { formatConfidence, resultTitle } from '../confidence.ts';

test('một số lẻ, cắt chứ không làm tròn lên', () => {
  assert.equal(formatConfidence(0.9865), '98,6%');
  assert.equal(formatConfidence(0.873), '87,3%');
  assert.equal(formatConfidence(0.57), '57,0%');
  assert.equal(formatConfidence(67.3), '67,3%');
});

test('từ 99% trở lên không ghi 99,99%', () => {
  assert.equal(formatConfidence(0.99), 'Trên 99%');
  assert.equal(formatConfidence(0.99996), 'Trên 99%');
  assert.equal(formatConfidence(1), 'Trên 99%');
});

test('số rất nhỏ', () => {
  assert.equal(formatConfidence(0.0004), 'Dưới 0,1%');
  assert.equal(formatConfidence(0), 'Dưới 0,1%');
});

test('thiếu số thì báo không rõ', () => {
  assert.equal(formatConfidence(null), 'Không rõ');
  assert.equal(formatConfidence(undefined), 'Không rõ');
});

test('cây máy chưa học bệnh nào thì không kết luận khỏe mạnh', () => {
  assert.equal(resultTitle('Cây khỏe mạnh', false, 'Soybean___healthy'), 'Chưa rõ lá có bệnh hay không');
  assert.equal(resultTitle('Cây khỏe mạnh', false, 'Tomato___healthy'), 'Cây khỏe mạnh');
});
