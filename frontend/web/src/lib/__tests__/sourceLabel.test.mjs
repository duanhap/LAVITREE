import test from 'node:test';
import assert from 'node:assert/strict';
import { isForeignSource } from '../sourceLabel.ts';

test('nhận ra nguồn trường, viện nước ngoài', () => {
  assert.equal(isForeignSource('University of Minnesota Extension (Dean Malvick)'), true);
  assert.equal(isForeignSource('UMass Extension Vegetable Program'), true);
});

test('nguồn Việt Nam và nguồn trống thì không gắn nhãn', () => {
  assert.equal(isForeignSource('Phạm Văn Nam (Bắc Trung Nam Group)'), false);
  assert.equal(isForeignSource('Trung tâm Khuyến nông Quốc gia'), false);
  assert.equal(isForeignSource(null), false);
});
