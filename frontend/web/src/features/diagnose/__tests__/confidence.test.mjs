import test from 'node:test';
import assert from 'node:assert/strict';
import { formatConfidence } from '../confidence.ts';

test('không làm tròn lên 100%', () => {
  assert.equal(formatConfidence(0.9996), 'Trên 99%');
  assert.equal(formatConfidence(1), 'Trên 99%');
  assert.equal(formatConfidence(99.5), 'Trên 99%');
});

test('dưới 99% giữ đúng con số', () => {
  assert.equal(formatConfidence(0.873), '87,3%');
  assert.equal(formatConfidence(0.99), '99,0%');
  assert.equal(formatConfidence(0), '0,0%');
});

test('thiếu số thì báo không rõ', () => {
  assert.equal(formatConfidence(null), 'Không rõ');
  assert.equal(formatConfidence(undefined), 'Không rõ');
});
