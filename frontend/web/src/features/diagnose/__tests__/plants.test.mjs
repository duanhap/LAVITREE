import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OTHER_PLANT, PLANTS, UNKNOWN_PLANT, limitedPlantText, plantKeyFromText, plantKeyOf, plantNameOf, plantParam, singleClassOf, unsupportedPlantMessage } from '../plants.ts';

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

test('nhận ra cây người dùng nói khi gửi ảnh', () => {
  assert.equal(plantKeyFromText('lá dâu tây của tôi bị bệnh gi day a'), 'Strawberry');
  assert.equal(plantKeyFromText('Lá nho bị gì vậy'), 'Grape');
  assert.equal(plantKeyFromText('ruộng bắp nhà tôi cháy lá'), 'Corn_(maize)');
  assert.equal(plantKeyFromText('cây anh đào này sao vậy'), 'Cherry_(including_sour)');
});

test('không chắc cây nào thì để máy tự nhận', () => {
  assert.equal(plantKeyFromText('đốm này nhỏ, bị gì'), null);
  assert.equal(plantKeyFromText('đào lên thấy rễ thối'), null);
  assert.equal(plantKeyFromText('lá bắp cải bị sâu'), null);
  assert.equal(plantKeyFromText('cà chua hay khoai tây đây'), null);
  assert.equal(plantKeyFromText('không phải cà chua đâu'), null);
  assert.equal(plantKeyFromText('lá cam bị vàng'), null);
  assert.equal(plantKeyFromText(''), null);
  // Tên gần giống nhưng là cây khác
  for (const t of ['cây cà chua thân gỗ bị gì', 'cây táo ta rụng lá', 'lá đào lộn hột bị cháy', 'cây dâu da này sao vậy']) {
    assert.equal(plantKeyFromText(t), null, t);
  }
  assert.equal(plantKeyFromText('lá táo tây bị đốm'), 'Apple');
});

test('chỉ gửi mã cây có thật, không gửi "Cây khác" hay "Không biết"', () => {
  assert.equal(plantParam('Grape'), 'Grape');
  for (const v of [OTHER_PLANT, UNKNOWN_PLANT, '', null, 'Banana']) assert.equal(plantParam(v), null);
});

test('tin gửi chuyên gia khi cây ngoài danh sách', () => {
  assert.equal(unsupportedPlantMessage(' cà chua thân gỗ ', ' lá vàng '), 'Nhờ chuyên gia xem ảnh lá: cà chua thân gỗ (Lavi chưa học cây này).\nlá vàng');
  assert.equal(unsupportedPlantMessage('', ''), 'Nhờ chuyên gia xem ảnh lá: cây chưa rõ tên (Lavi chưa học cây này).');
});
