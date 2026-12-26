import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGroups, expertItems, gardenNoticeItems, keepSeen, orderChanges, planItems, totalCount, unseenCount } from '../notify.ts';

const plans = [
  { id: 'p1', title: 'Vườn cà chua', steps: [
    { id: 'a', title: 'Xem lá', status: 'TODO', scheduled_date: '2026-12-20' },
    { id: 'b', title: 'Tưới', status: 'TODO', scheduled_date: '2026-12-21' },
    { id: 'c', title: 'Phun', status: 'TODO', scheduled_date: '2026-12-23' },
    { id: 'd', title: 'Cắt lá', status: 'DONE', scheduled_date: '2026-12-19' },
  ] },
];

test('chỉ báo việc chưa làm tới hạn: quá hạn trước, hôm nay sau', () => {
  const items = planItems(plans, '2026-12-21');
  assert.deepEqual(items.map((i) => i.text), ['Xem lá', 'Tưới']);
  assert.equal(items[0].urgent, true);
  assert.match(items[0].sub, /quá hạn 20\/12/);
  assert.match(items[1].sub, /hôm nay/);
});

test('đơn chỉ báo khi trạng thái đổi so với lần đã xem', () => {
  const orders = [{ order_id: 'abc12345xyz', order_status: 'SHIPPING' }, { order_id: 'new1', order_status: 'PENDING' }];
  const label = (s) => s;
  assert.deepEqual(orderChanges(orders, null, label), []);
  const out = orderChanges(orders, { abc12345xyz: 'CONFIRMED' }, label);
  assert.equal(out.length, 1);
  assert.match(out[0].text, /SHIPPING/);
});

test('tổng số đếm tin chuyên gia theo số ca', () => {
  const g = buildGroups(planItems(plans, '2026-12-21'), 3, []);
  assert.deepEqual(g.map((x) => x.name), ['Kế hoạch', 'Chuyên gia']);
  assert.equal(totalCount(g, 3), 5);
});

test('chuông có cả kế hoạch qua ngày hái và đề xuất của Lavi, khớp Cần bạn xem', () => {
  const items = gardenNoticeItems(
    [{ id: 'p1', title: 'Vườn A', harvest_date: '2026-12-01' }, { id: 'p2', title: 'Vườn B', harvest_date: '2027-02-15' }],
    [{ id: 'x1', care_plan_id: null, care_plan_title: 'Cà chua', summary: 's' }],
    '2026-12-21',
  );
  assert.equal(items.length, 2);
  assert.match(items[0].text, /đã qua ngày hái 01\/12/);
  assert.equal(items[0].to, '/garden/plans/p1');
  assert.match(items[1].text, /Cà chua/);
});

test('chuông chỉ đếm việc chưa thấy; tin chuyên gia đếm theo ca chưa đọc (UAT 21/12)', () => {
  const groups = [
    { name: 'Kế hoạch', items: [{ key: 'step-1', text: 'a', to: '/' }, { key: 'step-2', text: 'b', to: '/' }] },
    { name: 'Chuyên gia', items: [{ key: 'expert', text: 'c', to: '/' }] },
  ];
  assert.equal(unseenCount(groups, 2, new Set()), 4);
  assert.equal(unseenCount(groups, 2, new Set(['step-1', 'step-2'])), 2);
  assert.equal(unseenCount(groups, 0, new Set(['step-1'])), 1);
});

test('ca khám đã có kết luận dẫn thẳng tới hồ sơ, tin thường dẫn tới đoạn chat', () => {
  const threads = [
    { id: 't1', title: 'Nho · Thối đen', status: 'CLOSED', unread: 1, diagnosis_id: 'd1', last_message: { kind: 'CONCLUSION' } },
    { id: 't2', title: 'Cà chua · Mốc sương', status: 'DISCUSSING', unread: 2, diagnosis_id: 'd2', last_message: { kind: 'TEXT' } },
    { id: 't3', title: 'Hỏi chung', status: 'CLOSED', unread: 1, diagnosis_id: null, last_message: { kind: 'CONCLUSION' } },
    { id: 't4', title: 'Đã đọc', status: 'CLOSED', unread: 0, diagnosis_id: 'd4', last_message: { kind: 'CONCLUSION' } },
  ];
  assert.deepEqual(expertItems(threads, 3).map((x) => x.to), ['/history/d1', '/consultations?thread=t2', '/consultations?thread=t3']);
  assert.match(expertItems(threads, 3)[0].text, /đã trả lời ca Nho/);
  assert.equal(expertItems(threads, 5).at(-1).text, 'Còn 2 ca khác có tin mới');
  // Chưa tải được danh sách ca thì vẫn báo như cũ
  assert.deepEqual(expertItems([], 2).map((x) => x.to), ['/consultations']);
});

test('đã xem đơn: nội dung không đổi thì giữ đúng object cũ, để trang không vẽ lại mãi', () => {
  const prev = { a: 'PENDING', b: 'SHIPPING' };
  assert.equal(keepSeen(prev, { b: 'SHIPPING', a: 'PENDING' }), prev);
  for (const next of [{ a: 'CONFIRMED', b: 'SHIPPING' }, { a: 'PENDING' }, { a: 'PENDING', c: 'SHIPPING' }, { ...prev, c: 'PENDING' }]) {
    assert.equal(keepSeen(prev, next), next);
  }
  const first = {};
  assert.equal(keepSeen(null, first), first);
});

test('chuông: "Chuyên gia nhắn" chỉ đứng trước lời chuyên gia, không trước câu của nông dân (UAT 26/12)', () => {
  const base = { id: 't', title: 'Hành bị vàng lá thì sao?', status: 'DISCUSSING', unread: 1, diagnosis_id: null };
  const [byExpert] = expertItems([{ ...base, last_message: { kind: 'TEXT', sender_role: 'EXPERT', body: 'Bác ngừng tưới\n2 ngày nhé' } }], 1);
  assert.equal(byExpert.text, 'Chuyên gia nhắn: Bác ngừng tưới 2 ngày nhé');
  assert.equal(byExpert.sub, 'Về ca: Hành bị vàng lá thì sao?');
  const [byFarmer] = expertItems([{ ...base, last_message: { kind: 'TEXT', sender_role: 'FARMER', body: 'Cảm ơn' } }], 1);
  assert.equal(byFarmer.text, 'Chuyên gia có tin mới: Hành bị vàng lá thì sao?');
  const [photo] = expertItems([{ ...base, last_message: { kind: 'TEXT', sender_role: 'EXPERT', body: '' } }], 1);
  assert.match(photo.text, /^Chuyên gia có tin mới/);
});
