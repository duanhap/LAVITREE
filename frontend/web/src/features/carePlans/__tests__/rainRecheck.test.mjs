import assert from 'node:assert/strict';
import test from 'node:test';
import {
  describeNoSafeDate,
  describeRainMove,
  isRainRecheck,
  noSafeDateWarnings,
  pendingRainMoves,
} from '../rainRecheck.ts';
import { buildCalendarItems } from '../calendar.ts';
import { forecastDayCount, needsOpenMeteoCredit } from '../weather.ts';

const plan = {
  id: 'p1',
  title: 'Vườn cà chua',
  plant_name: 'Cà chua',
  steps: [
    { id: 's1', title: 'Phun Ridomil (lần 1)', scheduled_date: '2026-12-15', step_type: 'SPRAY', time_of_day: 'SANG_SOM', status: 'TODO', product_name: 'Ridomil' },
    { id: 's2', title: 'Bón phân', scheduled_date: '2026-12-16', step_type: 'FERTILIZE', time_of_day: null, status: 'TODO', product_name: null },
  ],
};
const rain = {
  id: 'r1',
  care_plan_id: 'p1',
  trace_id: 'rain-recheck:20261214:abc',
  status: 'PENDING',
  summary: 'Dời "Phun Ridomil (lần 1)" vì dự báo mưa (15/12 → 17/12).',
  operations: [{ op: 'update_step', step_id: 's1', scheduled_date: '2026-12-17' }],
};
const lavi = { ...rain, id: 'l1', trace_id: 'trace-xyz', operations: [{ op: 'update_step', step_id: 's2', scheduled_date: '2026-12-18' }] };

test('nhận ra thẻ dời vì mưa theo trace_id', () => {
  assert.equal(isRainRecheck(rain), true);
  assert.equal(isRainRecheck(lavi), false);
  assert.equal(isRainRecheck({ trace_id: null }), false);
});

test('danh sách dời vì mưa từ Core: sắp theo ngày cũ, câu mô tả', () => {
  const run = {
    checked_steps: 0, created: 0, kept: 0, expired: 0, items: [],
    pending: [
      { proposal_id: 'r2', plan_id: 'p2', plan_title: 'Vườn B', step_id: 's9', step_title: 'Phun B', time_of_day: 'SANG_SOM', from_date: '2026-12-16', to_date: '2026-12-18', summary: '', expires_at: '' },
      { proposal_id: 'r1', plan_id: 'p1', plan_title: 'Vườn A', step_id: 's1', step_title: 'Phun A', time_of_day: 'SANG_SOM', from_date: '2026-12-15', to_date: '2026-12-17', summary: '', expires_at: '' },
    ],
  };
  const moves = pendingRainMoves(run);
  assert.deepEqual(moves.map((m) => m.proposal_id), ['r1', 'r2']);
  assert.equal(describeRainMove(moves[0]), 'Dời vì dự báo mưa (15/12 → 17/12)');
  assert.deepEqual(pendingRainMoves(null), []);
  assert.deepEqual(pendingRainMoves({ ...run, pending: undefined }), []);
});

test('lịch tuần chấm đỏ bước có thẻ dời vì mưa, thẻ Lavi thường thì không', () => {
  const items = buildCalendarItems([plan], [rain, lavi]);
  const current = items.find((i) => i.key === 's1');
  const ghost = items.find((i) => i.key === 'r1-0');
  assert.equal(current.rainMove, true);
  assert.equal(ghost.rainMove, true);
  assert.equal(ghost.date, '2026-12-17');
  assert.equal(items.find((i) => i.key === 'l1-0').rainMove, undefined);
});

test('cảnh báo không có ngày khô', () => {
  const run = {
    checked_steps: 2, created: 0, kept: 0, expired: 0,
    items: [
      { plan_id: 'p1', plan_title: 'Vườn', step_id: 's1', step_title: 'Phun Ridomil', scheduled_date: '2026-12-15', time_of_day: 'CHIEU_MAT', outcome: 'NO_SAFE_DATE', new_date: null, proposal_id: null },
      { plan_id: 'p1', plan_title: 'Vườn', step_id: 's3', step_title: 'Phun khác', scheduled_date: '2026-12-16', time_of_day: 'SANG_SOM', outcome: 'DRY', new_date: null, proposal_id: null },
    ],
  };
  const warnings = noSafeDateWarnings(run);
  assert.equal(warnings.length, 1);
  assert.match(describeNoSafeDate(warnings[0]), /^"Phun Ridomil" ngày 15\/12: dự báo mưa buổi chiều, chưa có ngày khô/);
  assert.deepEqual(noSafeDateWarnings(null), []);
});

test('ghi nguồn Open-Meteo chỉ khi đang dùng nguồn đó; số ngày dự báo theo dữ liệu', () => {
  assert.equal(needsOpenMeteoCredit({ provider: 'openmeteo', available: true }), true);
  assert.equal(needsOpenMeteoCredit({ provider: 'openweather', available: true }), false);
  assert.equal(needsOpenMeteoCredit({ provider: 'openmeteo', available: false }), false);
  assert.equal(needsOpenMeteoCredit(null), false);
  const days = Array.from({ length: 7 }, (_, i) => ({ date: `2026-12-${14 + i}`, morning: null, afternoon: null }));
  assert.equal(forecastDayCount({ available: true, days }), 7);
  assert.equal(forecastDayCount({ available: false, days }), 0);
});
