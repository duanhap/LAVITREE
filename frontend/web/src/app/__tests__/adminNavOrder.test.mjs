import test from 'node:test';
import assert from 'node:assert/strict';
import { orderNavGroups } from '../adminNavOrder.ts';

const groups = [{}, { title: 'Việc hằng ngày' }, { title: 'Tri thức' }, { title: 'Hệ thống' }];
const show = (role) => orderNavGroups(groups, role).map((g) => `${g.title ?? '-'}${g.foldable ? ' (gập)' : ''}`);

test('quản trị viên: tri thức xuống cuối và gập được, không mất nhóm nào', () => {
  assert.deepEqual(show('ADMIN'), ['-', 'Việc hằng ngày', 'Hệ thống', 'Tri thức (gập)']);
});

test('chuyên gia: giữ thứ tự, tri thức luôn mở', () => {
  assert.deepEqual(show('EXPERT'), ['-', 'Việc hằng ngày', 'Tri thức', 'Hệ thống']);
});
