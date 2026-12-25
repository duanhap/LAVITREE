import test from 'node:test';
import assert from 'node:assert/strict';
import { canOpenWorkPage, normalizeRole, pathAfterLogin } from '../roles.ts';

test('vai trò lạ, thiếu hoặc sai kiểu thì về nông dân', () => {
  assert.equal(normalizeRole('admin'), 'ADMIN');
  assert.equal(normalizeRole(' Expert '), 'EXPERT');
  for (const raw of ['FARMER', 'SUPERADMIN', 'ADMINISTRATOR', '', null, undefined, 1, {}, ['ADMIN'], ['FARMER', 'ADMIN']])
    assert.equal(normalizeRole(raw), 'FARMER', String(raw));
});

test('chuyên gia chỉ mở được trang của mình', () => {
  for (const p of ['/admin/escalations', '/admin/ingest', '/admin/knowledge', '/admin/handbook', '/admin/handbook/Tomato___Late_blight', '/admin/doses', '/admin/doses/products/3'])
    assert.equal(canOpenWorkPage('EXPERT', p), true, p);
  for (const p of ['/admin', '/admin/', '/admin/orders', '/admin/inventory', '/admin/inventory/products/3', '/admin/traces', '/admin/traces/x', '/admin/users', '/admin/users/1', '/admin/trang-moi', '/admin/handbooks', '/admin/escalations-cu'])
    assert.equal(canOpenWorkPage('EXPERT', p), false, p);
});

test('quản trị viên mở được hết, nông dân không mở được trang nào', () => {
  for (const p of ['/admin', '/admin/orders', '/admin/users', '/admin/escalations', '/admin/doses']) {
    assert.equal(canOpenWorkPage('ADMIN', p), true, p);
    assert.equal(canOpenWorkPage('FARMER', p), false, p);
  }
});

test('đăng nhập xong: giữ trang đang định mở, chuyên gia vào trang ca', () => {
  assert.equal(pathAfterLogin('EXPERT', '/'), '/admin/escalations');
  assert.equal(pathAfterLogin('EXPERT', '/history'), '/history');
  assert.equal(pathAfterLogin('ADMIN', '/'), '/');
  assert.equal(pathAfterLogin('FARMER', '/'), '/');
  assert.equal(pathAfterLogin('FARMER', '/orders'), '/orders');
});
