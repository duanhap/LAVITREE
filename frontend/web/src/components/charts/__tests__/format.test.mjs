import test from 'node:test';
import assert from 'node:assert/strict';
import {
  changeTone,
  formatChange,
  formatCompactMoney,
  formatCount,
  formatDayFull,
  formatDayShort,
  formatHours,
  formatMoney,
  formatPct,
  formatUsd,
  formatUsdAxis,
  percentChange,
} from '../format.ts';

test('formatMoney: định dạng vi-VN có đơn vị đ, thiếu số thì "—"', () => {
  assert.equal(formatMoney(12500000), '12.500.000 đ');
  assert.equal(formatMoney(0), '0 đ');
  assert.equal(formatMoney(99999.6), '100.000 đ');
  assert.equal(formatMoney(null), '—');
  assert.equal(formatMoney(undefined), '—');
  assert.equal(formatMoney(Number.NaN), '—');
});

test('formatCompactMoney: rút gọn cho trục (k, tr, tỷ)', () => {
  assert.equal(formatCompactMoney(12500000), '12,5 tr');
  assert.equal(formatCompactMoney(1200000000), '1,2 tỷ');
  assert.equal(formatCompactMoney(850000), '850 k');
  assert.equal(formatCompactMoney(3000000), '3 tr');
  assert.equal(formatCompactMoney(500), '500');
  assert.equal(formatCompactMoney(0), '0');
});

test('percentChange: so với kỳ trước, kỳ trước = 0 thì null (không chia cho 0)', () => {
  assert.equal(percentChange(150, 100), 50);
  assert.equal(percentChange(50, 100), -50);
  assert.equal(percentChange(100, 100), 0);
  assert.equal(percentChange(100, 0), null);
  assert.equal(percentChange(0, 0), null);
  assert.equal(percentChange(null, 100), null);
  assert.equal(percentChange(100, null), null);
  assert.equal(percentChange(100, undefined), null);
});

test('formatChange: dấu + / −, null hiện "—" thay vì +∞% hay +100%', () => {
  assert.equal(formatChange(12.54), '+12,5%');
  assert.equal(formatChange(-3), '−3%');
  assert.equal(formatChange(0.01), '0%');
  assert.equal(formatChange(null), '—');
  assert.equal(formatChange(percentChange(5, 0)), '—');
});

test('changeTone: tỷ lệ hủy tăng là xấu (đỏ), doanh thu tăng là tốt', () => {
  assert.equal(changeTone(10), 'good');
  assert.equal(changeTone(-10), 'bad');
  assert.equal(changeTone(10, false), 'bad');
  assert.equal(changeTone(-10, false), 'good');
  assert.equal(changeTone(0), 'neutral');
  assert.equal(changeTone(null), 'neutral');
});

test('formatPct, formatCount, formatHours, ngày', () => {
  assert.equal(formatPct(12.5), '12,5%');
  assert.equal(formatPct(null), '—');
  assert.equal(formatCount(12345), '12.345');
  assert.equal(formatHours(5.25), '5,3 giờ');
  assert.equal(formatHours(0.5), '30 phút');
  assert.equal(formatHours(null), '—');
  assert.equal(formatDayShort('2026-12-01'), '01/12');
  assert.equal(formatDayFull('2026-12-01'), '01/12/2026');
});

test('formatUsd: từ $0,01 tối đa 2 chữ số thập phân, nhỏ hơn giữ 4 chữ số', () => {
  assert.equal(formatUsd(0.1), '$0.10');
  assert.equal(formatUsd(0.1004), '$0.10');
  assert.equal(formatUsd(0.01), '$0.01');
  assert.equal(formatUsd(12.345), '$12.35');
  assert.equal(formatUsd(1234.5), '$1,234.50');
  assert.equal(formatUsd(0.0042), '$0.0042');
  assert.equal(formatUsd(0), '$0');
  assert.equal(formatUsd(null), '—');
  assert.equal(formatUsd(undefined), '—');
});

test('formatUsdAxis: nhãn trục chi phí nhỏ không bị trùng', () => {
  assert.equal(formatUsdAxis(0.014), '$0.014');
  assert.equal(formatUsdAxis(0.0105), '$0.011');
  assert.equal(formatUsdAxis(0.01), '$0.01');
  assert.equal(formatUsdAxis(0.0035), '$0.0035');
  assert.equal(formatUsdAxis(0.007), '$0.007');
  assert.equal(formatUsdAxis(2.5), '$2.50');
  assert.equal(formatUsdAxis(0), '$0');
  assert.notEqual(formatUsdAxis(0.0105), formatUsdAxis(0.014));
});
