import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchChat } from '../chatSearch.ts';

const cases = [{ id: 'c1', kind: 'diagnosis', status: 'CLOSED', unread: 0, opened_at: '2026-12-21T05:00:00Z', last_activity_at: '', plant_name: 'Khoai tây', disease_name: 'Bệnh mốc sương khoai tây' }];
const messages = [
  { id: 1, sender_role: 'EXPERT', sender_name: 'Chuyên gia', kind: 'TEXT', body: 'Bác phun thuốc vào chiều mát nhé', created_at: '2026-12-21T06:00:00Z' },
  { id: 2, sender_role: 'FARMER', sender_name: 'Bác Tư', kind: 'TEXT', body: 'Cảm ơn bác', created_at: '2026-12-21T07:00:00Z' },
];

test('gõ không dấu vẫn ra lần gửi và tin nhắn', () => {
  assert.deepEqual(searchChat(cases, messages, 'moc suong').map((h) => h.id), ['c1']);
  const hits = searchChat(cases, messages, 'chieu mat');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].kind, 'message');
  assert.match(hits[0].snippet, /chiều mát/);
});

test('ít hơn 2 chữ thì chưa tìm', () => {
  assert.deepEqual(searchChat(cases, messages, 'b'), []);
});
