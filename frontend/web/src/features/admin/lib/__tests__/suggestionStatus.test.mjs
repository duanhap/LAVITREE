import test from 'node:test';
import assert from 'node:assert/strict';
import { groupStatus, isOpenSuggestion, suggestionActions, waitsForExpert } from '../suggestionStatus.ts';

const ALL = ['PENDING', 'REQUESTED', 'STOCKED', 'DECLINED', 'LINKED', 'ADDED', 'DISMISSED'];

test('quản trị viên chỉ thêm vào kho hoặc báo không nhập, và chỉ khi chuyên gia đã nhờ', () => {
  for (const s of ALL) assert.deepEqual(suggestionActions('ADMIN', s, 'CHEMICAL'), s === 'REQUESTED' ? ['stock', 'decline'] : [], s);
});

test('chuyên gia gắn, nhờ thêm, bỏ qua nhưng không tạo thuốc trong kho', () => {
  assert.deepEqual(suggestionActions('EXPERT', 'PENDING', 'CHEMICAL'), ['link', 'request', 'dismiss', 'delete']);
  assert.deepEqual(suggestionActions('EXPERT', 'PENDING', 'PRACTICE'), ['link', 'request', 'practice', 'dismiss', 'delete']);
  assert.deepEqual(suggestionActions('EXPERT', 'DECLINED', 'CHEMICAL'), ['link', 'request', 'dismiss', 'delete']);
  for (const s of ['REQUESTED', 'STOCKED']) assert.deepEqual(suggestionActions('EXPERT', s, 'CHEMICAL'), ['link', 'dismiss', 'delete'], s);
  for (const s of ['LINKED', 'ADDED']) assert.deepEqual(suggestionActions('EXPERT', s, 'CHEMICAL'), ['unlink'], s);
  for (const s of ALL) for (const a of ['stock', 'decline']) assert.ok(!suggestionActions('EXPERT', s, 'CHEMICAL').includes(a));
});

test('nông dân, khách không có thao tác nào', () => {
  for (const s of ALL) for (const r of ['FARMER', undefined]) assert.deepEqual(suggestionActions(r, s, 'CHEMICAL'), []);
});

test('nhóm nhiều đoạn hiện việc còn phải làm', () => {
  assert.equal(groupStatus(['LINKED', 'PENDING']), 'PENDING');
  assert.equal(groupStatus(['PENDING', 'STOCKED']), 'STOCKED');
  assert.equal(groupStatus(['DISMISSED', 'REQUESTED']), 'REQUESTED');
  assert.equal(groupStatus(['LINKED', 'DISMISSED']), 'LINKED');
});

test('đã nhờ kho thì không tính là việc của chuyên gia', () => {
  assert.deepEqual(ALL.filter(waitsForExpert), ['PENDING', 'STOCKED', 'DECLINED']);
  assert.deepEqual(ALL.filter(isOpenSuggestion), ['PENDING', 'REQUESTED', 'STOCKED', 'DECLINED']);
});
