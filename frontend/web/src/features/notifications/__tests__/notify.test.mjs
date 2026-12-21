import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGroups, gardenNoticeItems, orderChanges, planItems, totalCount, unseenCount } from '../notify.ts';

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
