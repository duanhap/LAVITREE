import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLANTS, plantKeyOf, plantNameOf } from '../plants.ts';

test('đủ 14 cây, không trùng', () => {
  assert.equal(PLANTS.length, 14);
  assert.equal(new Set(PLANTS.map((p) => p.key)).size, 14);
});

test('lấy cây từ mã lớp', () => {
  assert.equal(plantKeyOf('Corn_(maize)___Common_rust_'), 'Corn_(maize)');
  assert.equal(plantKeyOf('Pepper,_bell___healthy'), 'Pepper,_bell');
  assert.equal(plantKeyOf('khong-hop-le'), null);
  assert.equal(plantNameOf('Grape'), 'Nho');
  assert.equal(plantNameOf('Banana'), null);
});
