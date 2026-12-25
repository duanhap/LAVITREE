import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildTimeline,
  caseFacts,
  caseHref,
  caseTitle,
  defaultCase,
  expertWaitBannerText,
  formatExpertSenderName,
  formatThreadTime,
  mergeMessages,
  quoteText,
  unreadFromOther,
} from '../thread.ts';
import { parseTop3 } from '../top3.ts';
import { plainText } from '../plainText.ts';

const msg = (id, over = {}) => ({
  id, sender_role: 'EXPERT', sender_name: 'CG', kind: 'TEXT', body: `t${id}`, created_at: `2026-12-15T00:00:0${id}Z`, ...over,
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

test('quản trị viên hoặc chuyên gia khác xem ca: ghi tên người đã gửi, chỉ tin của mình mới là "Bạn"', () => {
  assert.equal(formatExpertSenderName('EXPERT', 'Kỹ sư An', 'EXPERT', 'Kỹ sư An'), 'Bạn');
  assert.equal(formatExpertSenderName('EXPERT', 'Kỹ sư An', 'EXPERT', 'Quản trị'), 'Kỹ sư An');
  assert.equal(formatExpertSenderName('EXPERT', 'Hệ thống Quản trị LAVITREE', 'EXPERT', 'Kỹ sư An'), 'Chuyên gia Lavitree');
  assert.equal(formatExpertSenderName('EXPERT', 'Kỹ sư An', 'EXPERT'), 'Bạn');
  assert.equal(formatExpertSenderName('FARMER', 'Bác Hai', 'FARMER', 'Bác Hai mới đổi tên'), 'Bạn');
});

test('TASK-74: expertWaitBannerText', () => {
  assert.equal(expertWaitBannerText(true), 'Chuyên gia đang trao đổi với bạn');
  assert.match(expertWaitBannerText(false), /Đang chờ chuyên gia/);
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

const kase = (id, over = {}) => ({
  id, kind: 'diagnosis', status: 'WAITING', unread: 0, opened_at: '2026-12-10T00:00:00Z', last_activity_at: '2026-12-10T00:00:00Z',
  conversation_exists: false, ...over,
});

test('chat gộp: thẻ ca đứng trước tin của nó, đổi ca thì ghi rõ đang nói về ca nào', () => {
  const cases = [kase('b', { opened_at: '2026-12-12T00:00:00Z' }), kase('a')];
  const messages = [
    msg(1, { thread_id: 'a', created_at: '2026-12-11T00:00:00Z' }),
    msg(2, { thread_id: 'b', created_at: '2026-12-13T00:00:00Z' }),
    msg(3, { thread_id: 'a', created_at: '2026-12-14T00:00:00Z' }),
    msg(4, { thread_id: 'a', created_at: '2026-12-15T00:00:00Z' }),
  ];
  const rows = buildTimeline(cases, messages, false);
  assert.deepEqual(rows.map((r) => r.key), ['c-a', 'm-1', 'c-b', 'm-2', 'm-3', 'm-4']);
  assert.deepEqual(rows.filter((r) => r.type === 'message').map((r) => r.showCase), [false, false, true, false]);
  // Còn tin cũ chưa tải: thẻ cũ hơn phần đã tải thì chưa hiện, tránh nhảy sai thứ tự
  assert.deepEqual(buildTimeline(cases, messages.slice(1), true).map((r) => r.key), ['m-2', 'm-3', 'm-4']);
});

test('chat gộp: tin thường không bao giờ tự vào ca đã chốt (UAT 21/12)', () => {
  const closed = kase('x', { status: 'CLOSED', last_activity_at: '2026-12-20T00:00:00Z' });
  const open = kase('y', { last_activity_at: '2026-12-11T00:00:00Z' });
  const fresh = kase('z', { last_activity_at: '2026-12-21T00:00:00Z' });
  const general = kase('g', { kind: 'general', last_activity_at: '2026-12-01T00:00:00Z' });
  // Ca mở có hoạt động mới nhất thì nối tiếp
  assert.equal(defaultCase([closed, fresh]).id, 'z');
  // Mới nhất là ca đã chốt: không nối vào ca mở cũ hay ca đã chốt, mà vào "Hỏi chung"
  assert.equal(defaultCase([closed, open]), null);
  assert.equal(defaultCase([closed, open, general]).id, 'g');
  assert.equal(defaultCase([closed]), null);
  assert.equal(defaultCase([]), null);
});

test('ca "Hỏi chung": không có thẻ trên dòng thời gian, tên cố định', () => {
  const general = kase('g', { kind: 'general', opened_at: '2026-12-10T00:00:00Z' });
  const rows = buildTimeline([general], [msg(1, { thread_id: 'g', created_at: '2026-12-10T00:00:01Z' })], false);
  assert.deepEqual(rows.map((r) => r.key), ['m-1']);
  assert.equal(caseTitle(general), 'Hỏi chung với chuyên gia');
});

test('thẻ ca: tên, điều cần biết và đường mở hồ sơ; thiếu dữ liệu thì bỏ', () => {
  const photo = kase('p', { plant_name: 'Cà chua', disease_name: 'Bệnh mốc sương', diagnosis_id: 'd1' });
  assert.equal(caseTitle(photo), 'Cà chua · Bệnh mốc sương');
  assert.equal(caseHref(photo), '/history/d1');
  assert.deepEqual(caseFacts(photo), []);
  const chat = kase('q', { kind: 'chat', question: 'Phun lúc nào mát?', harvest_days_left: 7, conversation_id: 'c1', trace_id: 't1' });
  assert.equal(caseTitle(chat), 'Phun lúc nào mát?');
  assert.equal(caseHref(chat), null);
  assert.equal(caseHref({ ...chat, conversation_exists: true }), '/chat?conversation=c1&trace=t1');
  assert.deepEqual(caseFacts(chat), ['Còn 7 ngày tới hái']);
});

test('khung trích: tin chỉ có ảnh thì ghi là ảnh', () => {
  assert.equal(quoteText(msg(1, { body: ' Cắt \n lá ' })), 'Cắt lá');
  assert.equal(quoteText(msg(1, { body: '', image_url: '/a.jpg' })), 'Ảnh');
});
