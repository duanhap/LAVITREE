import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HARVEST_BUCKETS,
  bucketDays,
  classifyMedicine,
  classifyStep,
  daysUntilIso,
  effectivePhiDays,
  parseIsolationDays,
  smallestPhi,
  phiHeadline,
  splitByHarvest,
} from '../harvestRule.ts';

const ridomil = { medicine_type: 'Hóa học', phi_days: 7 };
const score = { medicine_type: 'Hóa học', phi_days: 14 };
const noPhi = { medicine_type: 'Hóa học', phi_days: null };
const tricho = { medicine_type: 'Sinh học', phi_days: 0 };
const bioWithPhi = { medicine_type: 'Sinh học', phi_days: 3 };
const net = { medicine_type: 'Vật tư canh tác', phi_days: null };

test('chưa biết ngày hái: thuốc hóa học chưa nên dùng, sinh học 0 ngày và vật tư vẫn dùng được', () => {
  for (const days of [null, undefined]) {
    assert.equal(classifyMedicine(ridomil, days), 'needs_date');
    assert.equal(classifyMedicine(noPhi, days), 'needs_date');
    assert.equal(classifyMedicine(bioWithPhi, days), 'needs_date');
    assert.equal(classifyMedicine(tricho, days), 'always');
    assert.equal(classifyMedicine(net, days), 'always');
  }
});

test('từng khoảng: lấy cận dưới (bảo thủ)', () => {
  assert.deepEqual(HARVEST_BUCKETS.map(b => [b.label, b.days]), [
    ['Dưới 1 tuần', 0], ['1–2 tuần', 7], ['2–4 tuần', 14], ['Hơn 1 tháng', 30], ['Chưa biết', null],
  ]);
  const expect = { lt1w: ['blocked', 'blocked'], '1-2w': ['blocked', 'blocked'], '2-4w': ['usable', 'blocked'], gt1m: ['usable', 'usable'] };
  for (const [key, [r, s]] of Object.entries(expect)) {
    assert.equal(classifyMedicine(ridomil, bucketDays(key)), r, key);
    assert.equal(classifyMedicine(score, bucketDays(key)), s, key);
    assert.equal(classifyMedicine(tricho, bucketDays(key)), 'always', key);
  }
  assert.equal(classifyMedicine(ridomil, bucketDays('unknown')), 'needs_date');
});

test('ngày cụ thể', () => {
  assert.equal(daysUntilIso('2026-12-24', '2026-12-14'), 10);
  assert.equal(daysUntilIso('2027-01-13', '2026-12-31'), 13);
  assert.equal(daysUntilIso('2026-12-01', '2026-12-14'), 0);
  assert.equal(daysUntilIso('24/12/2026', '2026-12-14'), null);
  assert.equal(classifyMedicine(ridomil, daysUntilIso('2026-12-24', '2026-12-14')), 'usable');
  assert.equal(classifyMedicine(score, daysUntilIso('2026-12-24', '2026-12-14')), 'blocked');
});

test('thuốc thiếu thời gian cách ly: không an toàn (999 ngày)', () => {
  assert.equal(effectivePhiDays(noPhi), 999);
  assert.equal(classifyMedicine(noPhi, 60), 'blocked');
  assert.equal(classifyMedicine({ phi_days: 7 }, 30), 'usable');
});

test('sinh học 0 ngày luôn dùng được, kể cả hái hôm nay', () => {
  assert.equal(classifyMedicine(tricho, 0), 'always');
  assert.equal(classifyMedicine({ medicine_type: ' sinh học ', phi_days: 0 }, 0), 'always');
});

test('số ngày bằng thời gian cách ly: không dùng được', () => {
  assert.equal(classifyMedicine(ridomil, 7), 'blocked');
  assert.equal(classifyMedicine(ridomil, 8), 'usable');
  assert.equal(classifyStep('7 ngày', 7), 'blocked');
  assert.equal(classifyStep('7 ngày', 8), 'usable');
});

test('bước phác đồ: đọc thời gian cách ly bằng chữ, lấy số lớn nhất', () => {
  assert.equal(parseIsolationDays('7-14 ngày'), 14);
  assert.equal(parseIsolationDays('Không'), 0);
  assert.equal(parseIsolationDays(null), 0);
  assert.equal(parseIsolationDays('theo nhãn thuốc'), 999);
  // UAT 22/12: "Theo nhãn thuốc" không có số: đã biết ngày hái thì làm được (xem nhãn), đang hái thì chặn
  assert.equal(classifyStep('Theo nhãn thuốc', 109), 'usable');
  assert.equal(classifyStep('Theo nhãn thuốc', 0), 'blocked');
  assert.equal(classifyStep('Theo nhãn thuốc', null), 'needs_date');
  assert.equal(classifyStep(null, null), 'always');
  assert.equal(classifyStep('7-14 ngày', null), 'needs_date');
  assert.equal(classifyStep('7-14 ngày', 10), 'blocked');
  assert.equal(classifyStep('7-14 ngày', 15), 'usable');
});

test('chia nhóm và N nhỏ nhất', () => {
  const items = [ridomil, score, tricho, noPhi, net];
  const split = splitByHarvest(items, m => classifyMedicine(m, 10));
  assert.deepEqual(split.always, [tricho, net]);
  assert.deepEqual(split.usable, [ridomil]);
  assert.deepEqual(split.blocked, [score, noPhi]);
  assert.equal(smallestPhi([7, 14, 999]), 7);
  assert.equal(smallestPhi([]), null);
});

import { samePlant } from '../harvestRule.ts';

test('kế hoạch cùng loại cây', () => {
  assert.equal(samePlant('Cà chua', 'Cà chua'), true);
  assert.equal(samePlant('cà chua', 'Cà Chua'), true);
  assert.equal(samePlant('Bí đỏ / Bí ngô', 'Bí ngô'), true);
  assert.equal(samePlant('Khoai tây', 'Cà chua'), false);
  assert.equal(samePlant(null, 'Cà chua'), false);
  assert.equal(samePlant('Cà chua', ''), false);
});

test('UAT 21/12: tiêu đề nhóm thuốc không lấy số ngày nhỏ nhất làm mốc an toàn', () => {
  assert.equal(phiHeadline([7, 7, 3, 7], 'Thuốc hóa học', 'dùng'),
    'Thuốc hóa học: mỗi thuốc phải chờ từ 3 đến 7 ngày sau khi phun mới được hái, xem số ngày ở từng thuốc');
  assert.equal(phiHeadline([7, 7], 'Thuốc hóa học', 'dùng'), 'Thuốc hóa học: chỉ dùng nếu còn hơn 7 ngày mới hái');
  assert.match(phiHeadline([7, 999], 'Thuốc hóa học', 'dùng'), /hỏi chuyên gia/);
  assert.equal(phiHeadline([999], 'Thuốc hóa học', 'dùng'), 'Thuốc hóa học: chỉ dùng khi biết ngày hái');
});

test('mở lại hồ sơ hôm khác: số ngày tới lúc hái trừ dần, quá hạn thì hỏi lại', async () => {
  const { harvestChoiceToday } = await import('../harvestRule.ts');
  const bucket = { source: 'bucket', bucketKey: '2-4w', days: 14, label: '2–4 tuần', answeredOn: '2026-12-26' };
  assert.equal(harvestChoiceToday(bucket, '2026-12-26').days, 14);
  assert.equal(harvestChoiceToday(bucket, '2026-12-30').days, 10);
  assert.equal(harvestChoiceToday(bucket, '2027-01-09'), null);
  const soon = { source: 'bucket', bucketKey: 'lt1w', days: 0, label: 'Dưới 1 tuần', answeredOn: '2026-12-26' };
  assert.equal(harvestChoiceToday(soon, '2026-12-29').days, 0);
  assert.equal(harvestChoiceToday(soon, '2027-01-02'), null);
  const date = { source: 'date', date: '2027-01-05', days: 10, label: '05/01/2027', answeredOn: '2026-12-26' };
  assert.equal(harvestChoiceToday(date, '2026-12-31').days, 5);
  assert.equal(harvestChoiceToday(date, '2027-01-06'), null);
  const unknown = { source: 'bucket', bucketKey: 'unknown', days: null, label: 'Chưa biết', answeredOn: '2026-12-01' };
  assert.equal(harvestChoiceToday(unknown, '2026-12-26').days, null);
  assert.equal(harvestChoiceToday(null, '2026-12-26'), null);
});
