import test from 'node:test';
import assert from 'node:assert/strict';
import { adoptConversationId, mergeServerSessions } from '../chatStorage.ts';

const msg = (content) => [{ id: '1', role: 'user', content }, { id: '2', role: 'assistant', content: 'đáp' }];
const s = (id, createdAt, extra = {}) => ({ id, title: 'Lá cà chua bị đốm', createdAt, updatedAt: createdAt, messages: [], contextParams: {}, ...extra });

test('lỗi 12: mục tạm nhận mã thật của máy chủ, không thêm mục mới', () => {
  const list = [s('conv-1765640000000', '2026-12-13T16:58:00Z', { messages: msg('Lá cà chua bị đốm') }), s('old', '2026-12-12T00:00:00Z')];
  const out = adoptConversationId(list, 'conv-1765640000000', 'uuid-1');
  assert.deepEqual(out.map(x => x.id), ['uuid-1', 'old']);
  assert.equal(out[0].messages.length, 2);
});

test('lỗi 12: đã có mục mang mã thật thì gộp, còn một mục', () => {
  const list = [s('conv-1765640000000', '2026-12-13T16:58:00Z', { messages: msg('x') }), s('uuid-1', '2026-12-13T16:58:00Z', { fromServer: true })];
  const out = adoptConversationId(list, 'conv-1765640000000', 'uuid-1');
  assert.equal(out.length, 1);
  assert.equal(out[0].id, 'uuid-1');
  assert.equal(out[0].messages.length, 2);
});

test('mã giống nhau hoặc không có mục tạm thì giữ nguyên', () => {
  const list = [s('a', '2026-12-13T00:00:00Z')];
  assert.equal(adoptConversationId(list, 'a', 'a'), list);
  assert.equal(adoptConversationId(list, 'conv-1', 'b'), list);
});

test('tải lại trang: mục tạm sót lại trùng hội thoại trên máy chủ thì bỏ', () => {
  const local = [s('conv-1765645080000', '2026-12-13T16:58:00Z', { messages: msg('Lá cà chua có đốm nâu viền vàng là bệnh gì? (thử lỗi 12)') })];
  const server = [s('uuid-1', '2026-12-13T16:58:05Z', { title: 'Lá cà chua có đốm nâu viền vàng là bệnh gì? (thử', fromServer: true })];
  const out = mergeServerSessions(local, server);
  assert.deepEqual(out.map(x => x.id), ['uuid-1']);
});

test('mục tạm khác câu hỏi hoặc cách xa về thời gian thì vẫn giữ (chưa lưu lên máy chủ)', () => {
  const server = [s('uuid-1', '2026-12-13T16:58:05Z', { title: 'Câu khác' })];
  const local = [
    s('conv-1765645080000', '2026-12-13T16:58:00Z', { messages: msg('Câu hỏi riêng') }),
    s('conv-1765000000000', '2026-12-06T05:46:40Z', { messages: msg('Câu khác') }),
  ];
  const out = mergeServerSessions(local, server);
  assert.equal(out.length, 3);
});

test('máy chủ là chuẩn nhưng giữ tin nhắn đã có trong trình duyệt', () => {
  const local = [s('uuid-1', '2026-12-13T16:58:00Z', { messages: msg('a') })];
  const server = [s('uuid-1', '2026-12-13T16:58:00Z', { title: 'Tên máy chủ', fromServer: true })];
  const out = mergeServerSessions(local, server);
  assert.equal(out[0].title, 'Tên máy chủ');
  assert.equal(out[0].messages.length, 2);
});
