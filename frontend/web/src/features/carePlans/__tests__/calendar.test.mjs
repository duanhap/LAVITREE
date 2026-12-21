import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCalendarItems, buildDayMarks, calendarSignatures, chipTitle, firstChangedDate, vnDay, weekDays, weekStart } from '../calendar.ts';

const step = (id, date, extra = {}) => ({
  id, step_type: 'SPRAY', title: id, scheduled_date: date, time_of_day: 'SANG_SOM', status: 'TODO', product_name: null, ...extra,
});
const plan = { id: 'p', title: 'Vườn thử', plant_name: 'Cà chua', harvest_date: '2027-01-20', last_safe_spray_date: '2027-01-13',
  steps: [step('a', '2026-12-23'), step('b', '2027-01-02'), step('c', null)] };

test('tuần bắt đầu từ thứ Hai, kể cả khi hôm nay là Chủ nhật', () => {
  assert.equal(weekStart('2026-12-13'), '2026-12-07');
  assert.equal(weekStart('2026-12-14'), '2026-12-14');
  assert.deepEqual(weekDays('2026-12-28').slice(3, 5), ['2026-12-31', '2027-01-01']);
});

test('đề xuất chưa áp dụng hiện trước trên lịch: thêm, dời, bỏ', () => {
  const proposal = { id: 'x', care_plan_id: 'p', operations: [
    { op: 'delete_step', step_id: 'b' },
    { op: 'update_step', step_id: 'a', scheduled_date: '2026-12-25' },
    { op: 'add_step', title: 'Tỉa lá', step_type: 'CULTURAL', scheduled_date: '2026-12-24' },
  ] };
  const items = buildCalendarItems([plan], [proposal]);
  assert.deepEqual(items.filter((i) => i.pending).map((i) => [i.title, i.date, i.pending]), [
    ['a', '2026-12-23', 'remove'], ['b', '2027-01-02', 'remove'], ['a', '2026-12-25', 'move'], ['Tỉa lá', '2026-12-24', 'add'],
  ]);
  assert.equal(plan.steps[0].pending, undefined);
});

test('đề xuất thay thuốc giữ nguyên ngày vẫn hiện trước trên lịch', () => {
  const items = buildCalendarItems([plan], [{ id: 'x', care_plan_id: 'p', operations: [
    { op: 'update_step', step_id: 'a', product_id: 3, title: 'Phun Trichoderma', scheduled_date: '2026-12-23' },
  ] }]);
  assert.deepEqual(items.filter((i) => i.pending).map((i) => [i.title, i.date, i.pending]), [
    ['a', '2026-12-23', 'remove'], ['Phun Trichoderma', '2026-12-23', 'move'],
  ]);
});

test('kế hoạch mới chưa lưu cũng hiện các bước', () => {
  const items = buildCalendarItems([], [{ id: 'x', care_plan_id: null, operations: [
    { op: 'create_plan', title: 'Lô B', plant_name: 'Nho', steps: [{ step_type: 'CULTURAL', title: 'Tỉa', scheduled_date: '2026-12-14' }] },
  ] }]);
  assert.deepEqual([items[0].planTitle, items[0].slot, items[0].pending], ['Lô B', 'ALL_DAY', 'add']);
});

test('đánh dấu ngày thu hoạch và hạn cuối phun', () => {
  const marks = buildDayMarks([plan]);
  assert.deepEqual(marks['2027-01-20'].harvest, ['Vườn thử']);
  assert.deepEqual(marks['2027-01-13'].lastSpray, ['Vườn thử']);
});

test('lịch nhảy tới bước vừa thêm hoặc vừa dời, bỏ qua bước không đổi', () => {
  const items = buildCalendarItems([plan], []);
  const before = calendarSignatures(items);
  assert.equal(firstChangedDate(before, items), null);
  assert.equal(firstChangedDate(new Map(before).set('b', '2027-01-01|b'), items), '2027-01-02');
  assert.equal(firstChangedDate(new Map(before).set('a', '2026-12-23|thuốc cũ'), items), '2026-12-23');
});

test('UAT 21/12: việc làm sớm hiện ở ngày làm thật, không nằm ở ngày hẹn trong tương lai', () => {
  const p = { ...plan, steps: [step('o', '2026-12-26', { status: 'DONE', done_at: '2026-12-19T15:30:00Z' }), step('t', '2026-12-23')] };
  const [done, todo] = buildCalendarItems([p], []);
  assert.equal(done.date, '2026-12-19');
  assert.equal(done.plannedDate, '2026-12-26');
  assert.equal(todo.plannedDate, undefined);
  // 23:30 giờ Việt Nam vẫn là ngày 20
  assert.equal(vnDay('2026-12-20T16:30:00Z'), '2026-12-20');
  assert.equal(vnDay('2026-12-20T17:30:00Z'), '2026-12-21');
});

test('phun chưa làm mà không kịp cách ly của chính thuốc đó thì bị đánh dấu', () => {
  const p = { ...plan, harvest_date: '2027-01-05', steps: [
    step('ok', '2026-12-23', { product_phi_days: 7 }),
    step('late', '2027-01-01', { product_phi_days: 7 }),
    step('done', '2027-01-01', { product_phi_days: 7, status: 'DONE', done_at: '2027-01-01T03:00:00Z' }),
  ] };
  const items = buildCalendarItems([p], []);
  assert.deepEqual(items.map((i) => Boolean(i.unsafeSpray)), [false, true, false]);
});

test('thẻ lịch bỏ chữ chung, giữ tên thuốc', () => {
  assert.equal(chipTitle('Phun Thuốc trừ bệnh Ortiva® 600SC 100ml'), 'Phun Ortiva® 600SC 100ml');
  assert.equal(chipTitle('Xit Antracol'), 'Xit Antracol');
  assert.equal(chipTitle('Cắt lá bệnh'), 'Cắt lá bệnh');
});
