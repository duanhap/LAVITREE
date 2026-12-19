import test from 'node:test';
import assert from 'node:assert/strict';
import { formatConfidence } from '../confidence.ts';

test('ghi đúng số mô hình đưa ra, không làm tròn lên', () => {
  assert.equal(formatConfidence(0.9965), '99,65%');
  assert.equal(formatConfidence(0.99996), '99,99%');
  assert.equal(formatConfidence(0.873), '87,30%');
  assert.equal(formatConfidence(0.57), '57,00%');
  assert.equal(formatConfidence(99.5), '99,50%');
  assert.equal(formatConfidence(0), '0,00%');
});

test('không bao giờ ghi 100%', () => {
  assert.equal(formatConfidence(1), 'Trên 99,99%');
});

test('thiếu số thì báo không rõ', () => {
  assert.equal(formatConfidence(null), 'Không rõ');
  assert.equal(formatConfidence(undefined), 'Không rõ');
});
