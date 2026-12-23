import test from 'node:test';
import assert from 'node:assert/strict';
import { matchProducts } from '../productMention.ts';

const products = [
  { id: 1, name: 'Thuốc trừ bệnh Ridomil Gold 68WG', activeIngredient: 'Metalaxyl-M 40g/kg + Mancozeb 640g/kg' },
  { id: 7, name: 'Daconil 75WP', activeIngredient: 'Chlorothalonil 75%' },
  { id: 10, name: 'Thuốc trừ bệnh Ortiva® 600SC 100ml', activeIngredient: 'Azoxystrobin 100 g/L + Chlorothalonil 500 g/L' },
];

test('khớp tên thương mại, bỏ ký hiệu ®', () => {
  assert.deepEqual(matchProducts('Daconil 75WP', products).map((p) => p.id), [7]);
  assert.deepEqual(matchProducts('Ortiva® 600SC', products).map((p) => p.id), [10]);
  assert.deepEqual(matchProducts('Ridomil Gold 68WG', products).map((p) => p.id), [1]);
});

test('không có tên thì khớp hoạt chất', () => {
  assert.deepEqual(matchProducts('Mancozeb', products).map((p) => p.id), [1]);
  assert.deepEqual(matchProducts('Chlorothalonil', products).map((p) => p.id), [7, 10]);
});

test('nhãn mục, tên lạ hay quá ngắn thì không khớp', () => {
  assert.deepEqual(matchProducts('Nguyên tắc sử dụng:', products), []);
  assert.deepEqual(matchProducts('Aliette 80WG', products), []);
  assert.deepEqual(matchProducts('Cu', products), []);
});

test('cụm ghép nhiều tên thì dò từng tên, tên thương mại đứng trước', () => {
  assert.deepEqual(matchProducts('Metalaxyl + Mancozeb (ví dụ: Ridomil Gold 68WG)', products).map((p) => p.id), [1]);
  assert.deepEqual(matchProducts('Mancozeb / Chlorothalonil', products).map((p) => p.id), [1, 7]);
  assert.deepEqual(matchProducts('Chlorothalonil, ví dụ: Ortiva 600SC', products).map((p) => p.id), [10, 7]);
  assert.deepEqual(matchProducts('Hoạt chất Mancozeb:', products), []);
  assert.deepEqual(matchProducts('Có nên phun Mancozeb, Daconil 75WP không?', products), []);
});
