import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampQuantity } from '../quantity.ts';

test('số lượng trong giỏ từ 1 tới tồn kho', () => {
  assert.equal(clampQuantity(0, 9), 1);
  assert.equal(clampQuantity(-3, 9), 1);
  assert.equal(clampQuantity(99999, 9), 9);
  assert.equal(clampQuantity(Number.NaN, 9), 1);
  assert.equal(clampQuantity(4, 9), 4);
});
