import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeVi, matchesSearch } from '../searchText.ts';

test('bỏ dấu, chữ thường, đ thành d', () => {
  assert.equal(normalizeVi('Bệnh Đốm Lá  Mốc Sương'), 'benh dom la moc suong');
  assert.equal(normalizeVi('ĐẠO ÔN'), 'dao on');
  assert.equal(normalizeVi(null), '');
});

test('gõ không dấu vẫn ra', () => {
  assert.ok(matchesSearch('moc suong', ['Bệnh mốc sương', 'Cà chua']));
  assert.ok(matchesSearch('sinh hoc', ['Bacillus 10WP', 'Sinh học']));
  assert.ok(matchesSearch('dom la', ['Bệnh đốm lá']));
  assert.ok(matchesSearch('Mốc Sương', ['bệnh mốc sương']));
});

test('tên gọi khác: sương mai = mốc sương (cả hai chiều)', () => {
  assert.ok(matchesSearch('sương mai', ['Bệnh mốc sương']));
  assert.ok(matchesSearch('suong mai ca chua', ['Bệnh mốc sương', 'Cà chua']));
  assert.ok(matchesSearch('mốc sương', ['Bệnh sương mai']));
});

test('nhiều từ không cần đúng thứ tự', () => {
  assert.ok(matchesSearch('lá vàng', ['Bệnh xoăn vàng lá']));
});

test('không khớp thì trả false; câu rỗng thì khớp tất cả', () => {
  assert.ok(!matchesSearch('dao on', ['Bệnh mốc sương']));
  assert.ok(!matchesSearch('suong mai', ['Bệnh đốm vòng']));
  assert.ok(matchesSearch('  ', ['x']));
  assert.ok(matchesSearch('', []));
});
