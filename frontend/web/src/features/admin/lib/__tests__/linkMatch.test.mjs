import assert from 'node:assert/strict';
import test from 'node:test';
import { compareLinkMatch, isSureMatch, linkMatchLevel } from '../linkMatch.ts';

const ridomil = { name: 'Thuốc trừ bệnh Ridomil Gold 68WG', active_ingredient: 'Metalaxyl-M (Mefenoxam) 40g/kg + Mancozeb 640g/kg' };
const dithane = { name: 'Thuốc trừ bệnh Dithane M-45 80WP', active_ingredient: 'Mancozeb 800 g/kg' };

test('đúng hoạt chất, kể cả khi bài ghi thêm chữ thuốc hoặc quy cách', () => {
  for (const m of ['Mancozeb', 'thuốc Mancozeb 80WP', 'hoạt chất mancozeb']) {
    assert.equal(linkMatchLevel(m, ridomil), 'ingredient');
    assert.equal(linkMatchLevel(m, dithane), 'ingredient');
  }
});

test('đúng tên thương mại; chỉ trùng một phần thì là gần giống', () => {
  assert.equal(linkMatchLevel('Ridomil Gold 68WG', ridomil), 'name');
  assert.equal(linkMatchLevel('Ridomil Gold', dithane), 'none');
  assert.equal(linkMatchLevel('Mancozeb hoặc Metalaxyl', ridomil), 'ingredient');
  assert.equal(linkMatchLevel('Mancozeb hoặc Metalaxyl', dithane), 'partial');
});

test('chỉ trùng chữ chung chung thì không khớp (trước đây "thuốc trừ bệnh" được 75%)', () => {
  assert.equal(linkMatchLevel('thuốc trừ bệnh', ridomil), 'none');
  assert.equal(linkMatchLevel('Thuốc trừ bệnh Score', ridomil), 'none');
  assert.equal(linkMatchLevel('', ridomil), 'none');
  assert.equal(linkMatchLevel(null, ridomil), 'none');
});

test('cùng tên gốc nhưng khác hàm lượng thì chỉ là gần giống, không tự chọn', () => {
  const top = { name: 'Thuốc trừ bệnh Amistar Top 325SC', active_ingredient: 'Azoxystrobin 200 g/L + Difenoconazole 125 g/L' };
  assert.equal(linkMatchLevel('Amistar 250SC', top), 'partial');
  assert.equal(linkMatchLevel('Amistar Top 325SC', top), 'name');
  // 68WP và 68WG là hai dạng của cùng một thuốc
  assert.equal(linkMatchLevel('Ridomil Gold 68WP', ridomil), 'name');
  assert.equal(linkMatchLevel('thuốc diệt nấm', { name: 'Bạt trải diệt cỏ', active_ingredient: null }), 'none');
});

test('xếp hạng: mức khớp, rồi đã gắn bệnh, rồi tên; chỉ tự chọn khi khớp chắc', () => {
  const list = [
    { level: 'partial', treatsDisease: true, name: 'A' },
    { level: 'ingredient', treatsDisease: false, name: 'B' },
    { level: 'ingredient', treatsDisease: true, name: 'C' },
    { level: 'none', treatsDisease: true, name: 'D' },
  ];
  assert.deepEqual(list.sort(compareLinkMatch).map((x) => x.name), ['C', 'B', 'A', 'D']);
  assert.deepEqual(['ingredient', 'name', 'partial', 'none'].map(isSureMatch), [true, true, false, false]);
});
