import assert from 'node:assert/strict';
import test from 'node:test';
import { dayRain, rainText, weatherOfPlans } from '../weather.ts';

const dry = { rain_probability_percent: 0, rain_mm: 0 };
const wet = { rain_probability_percent: 70, rain_mm: 3.5 };
const forecast = { plan_id: 'a', location: 'Thái Bình', missing_location: false, available: true, is_simulated: false, forecast_until: null, days: [{ date: '2026-12-24', morning: dry, afternoon: wet }, { date: '2026-12-22', morning: null, afternoon: dry }] };

test('ẩn hết vườn ở một nơi thì thôi báo thời tiết nơi đó', () => {
  const list = [{ location: 'Thái Bình' }, { location: 'Đà Lạt' }, { location: 'Lâm Đồng' }];
  assert.deepEqual(weatherOfPlans(list, [{ location: ' thái bình ' }, { location: null }]), [{ location: 'Thái Bình' }]);
  assert.deepEqual(weatherOfPlans(list, []), []);
});

test('khô thì không ghi 0%, có mưa mới ghi khả năng', () => {
  assert.equal(rainText(dry), 'Khô ráo');
  assert.equal(rainText(wet), 'Mưa 70%');
});

test('dự báo của việc: đúng buổi đã hẹn, không hẹn buổi thì lấy buổi dễ mưa hơn', () => {
  assert.equal(dayRain(forecast, '2026-12-24', 'SANG_SOM').part, dry);
  assert.equal(dayRain(forecast, '2026-12-24', 'CHIEU_MAT').part, wet);
  assert.equal(dayRain(forecast, '2026-12-24').part, wet);
  assert.equal(dayRain(forecast, '2026-12-22', 'SANG_SOM'), null);
  assert.equal(dayRain(forecast, '2026-12-22').part, dry);
  assert.equal(dayRain(null, '2026-12-22'), null);
});
