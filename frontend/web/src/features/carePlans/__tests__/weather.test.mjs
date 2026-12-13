import assert from 'node:assert/strict';
import test from 'node:test';
import { describeWeather, rainLevel, RAIN_ICON, weatherFor, weatherLocations } from '../weather.ts';

test('ngưỡng biểu tượng mưa', () => {
  assert.equal(rainLevel({ rain_probability_percent: 0, rain_mm: 0 }), 'dry');
  assert.equal(rainLevel({ rain_probability_percent: 29, rain_mm: 0.4 }), 'dry');
  assert.equal(rainLevel({ rain_probability_percent: 30, rain_mm: 0 }), 'maybe');
  assert.equal(rainLevel({ rain_probability_percent: 10, rain_mm: 0.5 }), 'maybe');
  assert.equal(rainLevel({ rain_probability_percent: 59, rain_mm: 1.9 }), 'maybe');
  assert.equal(rainLevel({ rain_probability_percent: 60, rain_mm: 0 }), 'rain');
  assert.equal(rainLevel({ rain_probability_percent: 20, rain_mm: 2 }), 'rain');
  assert.equal(RAIN_ICON[rainLevel({ rain_probability_percent: 80, rain_mm: 4 })], '🌧️');
});

test('câu giải thích bằng lời thường', () => {
  assert.equal(describeWeather('2026-12-15', 'Sáng', { rain_probability_percent: 70, rain_mm: 3.5 }), 'Sáng 15/12: Mưa, khả năng mưa 70%, khoảng 3,5 mm.');
  assert.equal(describeWeather('2026-12-16', 'Chiều', { rain_probability_percent: 5, rain_mm: 0 }), 'Chiều 16/12: Khô ráo, khả năng mưa 5%.');
});

test('ngày ngoài dự báo hoặc không có dự báo thì không hiện', () => {
  const data = {
    available: true,
    days: [{ date: '2026-12-15', morning: { rain_probability_percent: 40, rain_mm: 0 }, afternoon: null }],
  };
  assert.deepEqual(weatherFor(data, '2026-12-15', 'SANG_SOM'), { rain_probability_percent: 40, rain_mm: 0 });
  assert.equal(weatherFor(data, '2026-12-15', 'CHIEU_MAT'), null);
  assert.equal(weatherFor(data, '2026-12-25', 'SANG_SOM'), null);
  assert.equal(weatherFor({ ...data, available: false }, '2026-12-15', 'SANG_SOM'), null);
  assert.equal(weatherFor(null, '2026-12-15', 'SANG_SOM'), null);
});

test('địa điểm khác nhau, bỏ kế hoạch chưa có địa điểm', () => {
  assert.deepEqual(
    weatherLocations([
      { id: 'a', location: 'Lâm Đồng' },
      { id: 'b', location: null },
      { id: 'c', location: 'Lâm Đồng ' },
      { id: 'd', location: 'Gia Lai' },
    ]),
    [{ location: 'Lâm Đồng', planId: 'a' }, { location: 'Gia Lai', planId: 'd' }]
  );
});
