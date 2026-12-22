import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLANTS, limitedPlantText, plantKeyOf, plantNameOf, singleClassOf } from '../plants.ts';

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

test('5 cây máy chỉ biết một loại thì nói thật, cây khác thì không', () => {
  assert.equal(singleClassOf('Orange___Haunglongbing_(Citrus_greening)'), 'disease');
  assert.equal(singleClassOf('Blueberry___healthy'), 'healthy');
  assert.equal(singleClassOf('Tomato___healthy'), null);
  assert.equal(singleClassOf(null), null);
  assert.equal(PLANTS.filter((p) => singleClassOf(`${p.key}___x`)).length, 5);
  assert.match(limitedPlantText('Squash___Powdery_mildew').title, /mới biết đúng một bệnh/);
  assert.match(limitedPlantText('Soybean___healthy').title, /chưa biết bệnh nào của đậu nành/);
  assert.equal(limitedPlantText('Tomato___Late_blight'), null);
});
