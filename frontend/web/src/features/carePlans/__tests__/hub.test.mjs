import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCalendarItems, calendarRange, nextTodoStep, PLAN_COLORS, planColorMap } from '../calendar.ts';
import { lookupWeather, weatherByLocation } from '../weather.ts';

const step = (id, date, extra = {}) => ({
  id, step_order: 1, step_type: 'SPRAY', title: id, scheduled_date: date, product_id: null, product_name: null,
  product_phi_days: null, product_is_allowed: null, dosage_text: null, status: 'TODO', done_at: null, notes: null,
  time_of_day: 'SANG_SOM', ...extra,
});

test('khoảng ngày lịch chung: từ thứ Hai tuần trước, 90 ngày (Core cho tối đa 92)', () => {
  assert.deepEqual(calendarRange('2026-12-16'), { from: '2026-12-07', to: '2027-03-07' });
});

test('mỗi kế hoạch một màu, theo thứ tự tạo; kế hoạch mới không đổi màu vườn cũ', () => {
  const a = { id: 'a', created_at: '2026-12-01' };
  const b = { id: 'b', created_at: '2026-12-05' };
  const first = planColorMap([b, a]);
  assert.equal(first.a, PLAN_COLORS[0]);
  assert.equal(first.b, PLAN_COLORS[1]);
  const later = planColorMap([{ id: 'c', created_at: '2026-12-10' }, b, a]);
  assert.equal(later.a, first.a);
  assert.equal(later.b, first.b);
  assert.equal(later.c, PLAN_COLORS[2]);
  // Hơn 8 vườn thì quay vòng màu
  const many = planColorMap(Array.from({ length: 9 }, (_, i) => ({ id: `p${i}`, created_at: `2026-12-0${i}` })));
  assert.equal(many.p8, PLAN_COLORS[0]);
});

test('hai kế hoạch cùng ngày, cùng buổi nằm chung một ô và giữ đúng kế hoạch', () => {
  const plans = [
    { id: 'a', title: 'Vườn A', plant_name: null, steps: [step('a1', '2026-12-15')] },
    { id: 'b', title: 'Vườn B', plant_name: null, steps: [step('b1', '2026-12-15')] },
  ];
  const cell = buildCalendarItems(plans, []).filter((i) => i.date === '2026-12-15' && i.slot === 'SANG_SOM');
  assert.deepEqual(cell.map((i) => [i.key, i.planId]), [['a1', 'a'], ['b1', 'b']]);
});

test('việc tiếp theo: bước TODO sớm nhất từ hôm nay', () => {
  const steps = [
    step('cu', '2026-12-10'),
    step('xong', '2026-12-14', { status: 'DONE' }),
    step('sau', '2026-12-20'),
    step('gan', '2026-12-16'),
    step('khongngay', null),
  ];
  assert.equal(nextTodoStep(steps, '2026-12-14').id, 'gan');
  assert.equal(nextTodoStep([step('cu', '2026-12-10')], '2026-12-14'), null);
});

test('dự báo gom theo địa điểm, tra không phân biệt hoa thường và khoảng trắng', () => {
  const map = weatherByLocation([
    { location: 'Đức Trọng, Lâm Đồng', plan_ids: ['a', 'b'], available: true, is_simulated: false, provider: 'openmeteo', forecast_until: null, days: [] },
  ]);
  const w = lookupWeather(map, '  đức trọng, lâm đồng ');
  assert.equal(w.plan_id, 'a');
  assert.equal(w.provider, 'openmeteo');
  assert.equal(lookupWeather(map, 'Hà Nội'), null);
  assert.equal(lookupWeather(map, null), null);
  assert.deepEqual(weatherByLocation(undefined), {});
});
