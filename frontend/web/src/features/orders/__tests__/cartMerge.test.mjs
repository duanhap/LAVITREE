import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeCartLines, mergeGuestCartInto, GUEST_CART_KEY } from '../cartMerge.ts';

function memStorage(init = {}) {
  const data = new Map(Object.entries(init));
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
    data,
  };
}

const p = (id, stock) => ({ id, name: id, stock_quantity: stock });

test('món trùng thì cộng số lượng, món mới thêm vào', () => {
  const merged = mergeCartLines([{ product: p('a', 10), quantity: 2 }], [
    { product: p('a', 10), quantity: 3 },
    { product: p('b', 5), quantity: 1 },
  ]);
  assert.deepEqual(merged.map((l) => [l.product.id, l.quantity]), [['a', 5], ['b', 1]]);
});

test('không vượt tồn kho', () => {
  const merged = mergeCartLines([{ product: p('a', 4), quantity: 3 }], [
    { product: p('a', 4), quantity: 3 },
    { product: p('b', 2), quantity: 9 },
  ]);
  assert.deepEqual(merged.map((l) => [l.product.id, l.quantity]), [['a', 4], ['b', 2]]);
});

test('hết hàng thì bỏ món của khách, không làm giảm món đã có', () => {
  const merged = mergeCartLines([{ product: p('a', 0), quantity: 1 }], [
    { product: p('a', 0), quantity: 2 },
    { product: p('b', 0), quantity: 1 },
  ]);
  assert.deepEqual(merged.map((l) => [l.product.id, l.quantity]), [['a', 1]]);
});

test('đăng ký xong vẫn còn 2 món khách đã chọn, giỏ khách bị xóa', () => {
  const s = memStorage({
    [GUEST_CART_KEY]: JSON.stringify([
      { product: p('a', 10), quantity: 1 },
      { product: p('b', 10), quantity: 2 },
    ]),
  });
  assert.equal(mergeGuestCartInto('u1', s), 2);
  const userCart = JSON.parse(s.getItem('lavitree_cart_u1'));
  assert.deepEqual(userCart.map((l) => [l.product.id, l.quantity]), [['a', 1], ['b', 2]]);
  assert.equal(s.getItem(GUEST_CART_KEY), null);
});

test('gọi lần hai (tải lại trang, đăng nhập lại) không cộng đôi', () => {
  const s = memStorage({ [GUEST_CART_KEY]: JSON.stringify([{ product: p('a', 10), quantity: 2 }]) });
  mergeGuestCartInto('u1', s);
  assert.equal(mergeGuestCartInto('u1', s), 0);
  assert.equal(JSON.parse(s.getItem('lavitree_cart_u1'))[0].quantity, 2);
});

test('không có userId hoặc giỏ hỏng thì không làm gì', () => {
  const s = memStorage({ [GUEST_CART_KEY]: '{hỏng' });
  assert.equal(mergeGuestCartInto(null, s), 0);
  assert.equal(mergeGuestCartInto('u1', s), 0);
  assert.equal(s.getItem('lavitree_cart_u1'), null);
});
