import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeVi, matchesSearch, nearScore } from '../searchText.ts';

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

test('bỏ qua chữ đệm "thuốc", "trị", "bệnh" vì tên thuốc thường không có', () => {
  const ridomil = ['Ridomil Gold 68WG', 'Metalaxyl-M', 'Hóa học', 'Bệnh mốc sương Cà chua', 'Nấm'];
  for (const q of ['thuoc moc suong', 'thuoc nam', 'thuốc trị mốc sương cho cà chua', 'mua ridomil']) assert.ok(matchesSearch(q, ridomil), q);
  assert.ok(!matchesSearch('thuoc nhen', ridomil));
  assert.ok(!matchesSearch('thuoc', ridomil)); // chỉ gõ chữ đệm thì vẫn phải có mặt
});

test('gõ sai một ký tự vẫn gợi ý được; chữ ngắn và chữ khác hẳn thì không', () => {
  assert.ok(nearScore('antracon', ['Antracol 70WP']) >= 0.5);
  assert.ok(nearScore('ridomill', ['Ridomil Gold 68WG']) >= 0.5);
  assert.ok(nearScore('thuoc dacnil', ['Daconil 75WP']) >= 0.5);
  assert.equal(nearScore('score', ['Antracol 70WP']), 0);
  assert.equal(nearScore('moc', ['Bệnh nấm mộc']) > 0.9, true);
  assert.equal(nearScore('kalu', ['Phân bón Kali']), 0);
  assert.equal(nearScore('thuoc', ['Antracol 70WP']), 0);
});

test('tên cũ của bệnh đốm mục tiêu vẫn tìm ra', () => {
  assert.ok(matchesSearch('đốm mắt chim', ['Bệnh đốm mục tiêu (Target spot)']));
});

test('tên dài cho gõ sai hai ký tự', () => {
  assert.ok(nearScore('trichodecmo', ['Trichoderma Bacillus']) >= 0.5);
  assert.equal(nearScore('tricyclazole', ['Trichoderma Bacillus']), 0);
});
