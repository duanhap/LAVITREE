import assert from 'node:assert/strict';
import test from 'node:test';
import { isGardenPath, overdueNoticeCount, pastHarvestPlans, splitOverdue, stepsOfToday, upcomingSteps } from '../gardenNav.ts';

const step = (id, status, scheduled_date) => ({ id, status, scheduled_date });
const plans = [
  { id: 'p1', steps: [step('a', 'DONE', '2026-12-31'), step('b', 'TODO', '2027-01-05'), step('c', 'TODO', '2026-12-30')] },
  {
    id: 'p2',
    steps: [
      step('d', 'TODO', '2026-12-31'),
      step('e', 'TODO', '2027-01-01'),
      step('f', 'SKIPPED', '2026-12-31'),
      step('g', 'TODO', null),
      step('h', 'TODO', '2027-01-08'),
    ],
  },
];

test('TASK-75: nhận đúng các trang nằm trong Vườn của tôi', () => {
  for (const p of ['/garden', '/garden/alerts', '/history', '/history/abc', '/consultations']) assert.equal(isGardenPath(p), true, p);
  for (const p of ['/', '/chat', '/account', '/gardening', '/store']) assert.equal(isGardenPath(p), false, p);
});

test('TASK-75: việc hôm nay gồm việc đã xong (đứng sau), bỏ việc đã bỏ qua', () => {
  assert.deepEqual(stepsOfToday(plans, '2026-12-31').map((x) => x.step.id), ['d', 'a']);
});

test('TASK-75: việc sắp tới tính từ ngày mai, qua năm mới vẫn đúng, không lấy việc quá hạn', () => {
  assert.deepEqual(upcomingSteps(plans, '2026-12-31', 7).map((x) => x.step.id), ['e', 'b']);
});

test('Kế hoạch đã qua ngày hái: trễ nhất đứng trước, hái đúng hôm nay chưa tính', () => {
  const list = [
    { id: 'homnay', harvest_date: '2026-12-20' },
    { id: 'moiqua', harvest_date: '2026-12-19T00:00:00' },
    { id: 'lau', harvest_date: '2026-12-01' },
    { id: 'chuaco', harvest_date: null },
  ];
  assert.deepEqual(pastHarvestPlans(list, '2026-12-20').map((p) => p.id), ['lau', 'moiqua']);
});

test('Việc quá hạn: mới trễ đứng trước, trễ hơn 7 ngày gom xuống cuối và chỉ tính 1', () => {
  const items = ['2026-11-16', '2026-12-12', '2026-12-13', '2026-12-19'].map((scheduledDate) => ({ scheduledDate }));
  const { recent, stale } = splitOverdue(items, '2026-12-20');
  assert.deepEqual(recent.map((i) => i.scheduledDate), ['2026-12-19', '2026-12-13']);
  assert.deepEqual(stale.map((i) => i.scheduledDate), ['2026-12-12', '2026-11-16']);
  assert.equal(overdueNoticeCount(items, '2026-12-20'), 3);
  assert.equal(overdueNoticeCount([], '2026-12-20'), 0);
});
