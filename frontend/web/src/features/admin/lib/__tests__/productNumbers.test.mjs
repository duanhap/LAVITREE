import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstNumberError, parseWholeNumber, productNumberError } from '../productNumbers.ts';

test('đọc số ở kho: không tự đổi số âm hay chữ thành số khác', () => {
  assert.equal(parseWholeNumber('5000'), 5000);
  assert.equal(parseWholeNumber('50.000'), 50000);
  assert.equal(parseWholeNumber('1.250.000'), 1250000);
  assert.equal(parseWholeNumber(' '), '');
  for (const bad of ['-5000', '-3', 'abc', '1e9', '7,5', '5.00']) assert.ok(Number.isNaN(parseWholeNumber(bad)), bad);
});

test('chặn giá, tồn kho, PHI vô lý', () => {
  assert.match(productNumberError('price', parseWholeNumber('99999999999999999999')), /Giá bán/);
  assert.match(productNumberError('stock_quantity', 99999999999), /Tồn kho/);
  assert.match(productNumberError('phi_days', parseWholeNumber('-3')), /cách ly/);
  assert.equal(firstNumberError({ price: 14000, stock_quantity: 0, phi_days: 7 }), null);
  assert.equal(firstNumberError({ price: '', stock_quantity: 5 }), null);
  assert.match(firstNumberError({ price: 1, stock_quantity: NaN }), /Tồn kho/);
});
