import test from 'node:test';
import assert from 'node:assert/strict';
import { formatOrderCode, cancelledDescription } from '../status.ts';
import { countCartItems } from '../useCartCount.ts';

test('mã đơn dễ đọc qua điện thoại', () => {
  assert.equal(formatOrderCode('ord-85686f31'), '8568 6F31');
  assert.equal(formatOrderCode('ORD-abcd'), 'ABCD');
  assert.equal(formatOrderCode('khac-123'), 'khac-123');
  assert.equal(formatOrderCode(null), '');
});

test('hủy đơn trả khi nhận hàng không nhắc chuyển khoản', () => {
  assert.doesNotMatch(cancelledDescription('COD'), /chuyển khoản/);
  assert.match(cancelledDescription('VIETQR'), /chuyển khoản/);
});

test('đếm số món trong giỏ', () => {
  assert.equal(countCartItems(null), 0);
  assert.equal(countCartItems('hỏng'), 0);
  assert.equal(countCartItems(JSON.stringify([{ product: { id: 'a' }, quantity: 2 }, { product: { id: 'b' }, quantity: 1 }, { quantity: 5 }])), 3);
});
