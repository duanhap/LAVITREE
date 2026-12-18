import test from 'node:test';
import assert from 'node:assert/strict';
import { displaySourceOrg, fixWordCase } from '../sourceOrg.ts';

test('sửa chữ hoa gõ nhầm, giữ chữ viết tắt', () => {
  assert.equal(fixWordCase('PHạm Văn Nam'), 'Phạm Văn Nam');
  assert.equal(fixWordCase('Cục BVTV'), 'Cục BVTV');
});

test('bỏ tên tác giả khi đã có trong tên cơ quan (UAT3-14)', () => {
  assert.equal(
    displaySourceOrg('PHạm Văn Nam (Bắc Trung Nam Group) (Tác giả: PHạm Văn Nam)'),
    'Phạm Văn Nam (Bắc Trung Nam Group)',
  );
});

test('giữ tác giả khác cơ quan', () => {
  assert.equal(displaySourceOrg('Viện BVTV (Tác giả: Lê Văn A)'), 'Viện BVTV (Tác giả: Lê Văn A)');
  assert.equal(displaySourceOrg('Tác giả: Lê Văn A'), 'Tác giả: Lê Văn A');
  assert.equal(displaySourceOrg(''), '');
  assert.equal(displaySourceOrg(null), '');
});
