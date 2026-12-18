import assert from 'node:assert/strict';
import test from 'node:test';
import {
  consultationThreadHref,
  expertWaitBannerText,
  formatExpertSenderName,
  formatThreadLabels,
  formatThreadTime,
  lastMessageText,
  mergeMessages,
  threadHref,
  unreadFromOther,
} from '../thread.ts';
import { parseTop3 } from '../top3.ts';
import { plainText } from '../plainText.ts';

const msg = (id, over = {}) => ({
  id, sender_role: 'EXPERT', sender_name: 'CG', kind: 'TEXT', body: `t${id}`, created_at: `2026-12-15T00:00:0${id}Z`, ...over,
});
const item = (over = {}) => ({
  id: 't', kind: 'chat', status: 'WAITING', unread: 0, last_activity_at: '', title: '',
  conversation_id: 'conv-1', trace_id: 'tr-9', conversation_exists: true, ...over,
});

test('gộp tin: không trùng, đúng thứ tự', () => {
  assert.deepEqual(mergeMessages([msg(2), msg(3)], [msg(3), msg(1), msg(4)]).map((m) => m.id), [1, 2, 3, 4]);
});

test('tin chưa đọc chỉ tính phía bên kia, bỏ dòng mở lại ca', () => {
  const list = [msg(1), msg(2, { sender_role: 'FARMER' }), msg(3, { kind: 'REOPENED' }), msg(4)];
  assert.equal(unreadFromOther(list, 'FARMER', null), 2);
  assert.equal(unreadFromOther(list, 'FARMER', '2026-12-15T00:00:01Z'), 1);
  assert.equal(unreadFromOther(list, 'EXPERT', null), 1);
});

test('bấm vào ca mở đúng chỗ; cuộc trò chuyện đã xóa thì mở tại trang', () => {
  assert.equal(threadHref(item()), '/chat?conversation=conv-1&trace=tr-9');
  assert.equal(threadHref(item({ conversation_exists: false })), null);
  assert.equal(threadHref(item({ kind: 'diagnosis', diagnosis_id: 'd1' })), '/history/d1');
});

test('dòng tin cuối nói rõ ai nhắn', () => {
  const last = (sender_role, body, has_image = false) => item({ last_message: { sender_role, kind: 'TEXT', body, has_image } });
  assert.equal(lastMessageText(item(), 'FARMER'), 'Chưa có trả lời');
  assert.equal(lastMessageText(last('EXPERT', 'Cắt lá'), 'FARMER'), 'Chuyên gia: Cắt lá');
  assert.equal(lastMessageText(last('FARMER', '', true), 'FARMER'), 'Bạn: đã gửi một ảnh');
  assert.equal(lastMessageText(last('FARMER', 'Hỏi thêm'), 'EXPERT'), 'Nông dân: Hỏi thêm');
});

test('parseTop3: dữ liệu hỏng thì trả danh sách rỗng', () => {
  assert.deepEqual(parseTop3('[{"class_code":"a","disease_name":"A","confidence":0.4}]'), [
    { class_code: 'a', disease_name: 'A', confidence: 0.4 },
  ]);
  assert.deepEqual(parseTop3('{hỏng'), []);
  assert.deepEqual(parseTop3(null), []);
});

test('plainText bỏ dấu Markdown, giữ dấu nhân', () => {
  assert.equal(plainText('[DRAFT_RECOMMENDATION] **A** do *Alternaria* gây\n* 2 * 3'), 'A do Alternaria gây\n• 2 * 3');
});

test('TASK-74: formatExpertSenderName đổi tên tài khoản hệ thống thành Chuyên gia Lavitree', () => {
  assert.equal(formatExpertSenderName('EXPERT', 'Hệ thống Quản trị LAVITREE', 'FARMER'), 'Chuyên gia Lavitree');
  assert.equal(formatExpertSenderName('EXPERT', '', 'FARMER'), 'Chuyên gia Lavitree');
  assert.equal(formatExpertSenderName('FARMER', 'Bác Hai', 'FARMER'), 'Bạn');
  assert.equal(formatExpertSenderName('EXPERT', 'Kỹ sư An', 'FARMER'), 'Kỹ sư An');
});

test('TASK-74: consultationThreadHref và expertWaitBannerText', () => {
  assert.equal(consultationThreadHref('abc-123'), '/consultations?thread=abc-123');
  assert.equal(expertWaitBannerText(true), 'Chuyên gia đang trao đổi với bạn');
  assert.match(expertWaitBannerText(false), /Đang chờ chuyên gia/);
});

test('74-2: formatThreadLabels gọn theo vai trò EXPERT và FARMER', () => {
  assert.deepEqual(
    formatThreadLabels({ kind: 'diagnosis', title: 'Cà chua · Bệnh đốm vi khuẩn', farmer_name: 'Bác Hai' }, 'EXPERT'),
    { primary: 'Bác Hai', secondary: 'Cà chua · Bệnh đốm vi khuẩn' }
  );
  assert.deepEqual(
    formatThreadLabels({ kind: 'chat', title: 'Phun lúc nào mát?', farmer_name: '' }, 'EXPERT'),
    { primary: 'Nông dân', secondary: 'Hỏi Lavi: Phun lúc nào mát?' }
  );
  assert.deepEqual(
    formatThreadLabels({ kind: 'diagnosis', title: 'Cà chua · Bệnh đốm vi khuẩn', farmer_name: 'Bác Hai' }, 'FARMER'),
    { primary: 'Cà chua · Bệnh đốm vi khuẩn', secondary: null }
  );
  assert.deepEqual(
    formatThreadLabels({ kind: 'chat', title: 'Phun lúc nào mát?', farmer_name: 'Bác Hai' }, 'FARMER'),
    { primary: 'Hỏi về câu trả lời của Lavi', secondary: 'Phun lúc nào mát?' }
  );
});

test('74-2: formatThreadTime chỉ ghi giờ nếu trong ngày', () => {
  const now = new Date(2026, 11, 15, 20, 0, 0);
  const sameDay = new Date(2026, 11, 15, 9, 5, 0).toISOString();
  const prevDay = new Date(2026, 11, 14, 18, 30, 0).toISOString();
  assert.equal(formatThreadTime(sameDay, now), '09:05');
  assert.equal(formatThreadTime(prevDay, now), '14/12 18:30');
});

test('assignmentView says who handles the case, from the viewer side', async () => {
  const { assignmentView } = await import('../thread.ts');
  assert.deepEqual(assignmentView(null, null, 'u1'), { state: 'none', label: 'Chưa ai nhận' });
  assert.deepEqual(assignmentView('U1', 'An', 'u1'), { state: 'mine', label: 'Bạn đang xử lý' });
  assert.deepEqual(assignmentView('u2', 'Bình', 'u1'), { state: 'other', label: 'Đang xử lý: Bình' });
  assert.equal(assignmentView('u2', null, 'u1').label, 'Đang xử lý: chuyên gia khác');
});
