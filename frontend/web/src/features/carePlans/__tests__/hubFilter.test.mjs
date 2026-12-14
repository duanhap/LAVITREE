import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ALL_LOCATIONS, NO_LOCATION, groupLocations, hubFilterKey, loadHubFilter, plansAtLocation,
  pruneUnticked, rainDisplay, resolveLocation, saveHubFilter, setTicked, visiblePlans,
  shownCount, sprayDeadlineSoon, toggleHidden,
} from '../hubFilter.ts';
import { chipRain } from '../weather.ts';

const plans = [
  { id: 'a', location: 'Hà Nội' },
  { id: 'b', location: 'Đà Lạt' },
  { id: 'c', location: ' hà nội ' },
  { id: 'd', location: null },
  { id: 'e', location: 'Đà Lạt' },
];

test('gom địa điểm: không phân biệt hoa thường / khoảng trắng, đếm đúng, "Chưa có địa điểm" ở cuối', () => {
  const g = groupLocations(plans);
  assert.deepEqual(g.map((x) => [x.key, x.label, x.planIds]), [
    ['hà nội', 'Hà Nội', ['a', 'c']],
    ['đà lạt', 'Đà Lạt', ['b', 'e']],
    [NO_LOCATION, 'Chưa có địa điểm', ['d']],
  ]);
});

test('chọn địa điểm giới hạn cả danh sách và lịch; bỏ tích chỉ ẩn khỏi lịch', () => {
  assert.deepEqual(plansAtLocation(plans, ALL_LOCATIONS).map((p) => p.id), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(plansAtLocation(plans, 'đà lạt').map((p) => p.id), ['b', 'e']);
  assert.deepEqual(plansAtLocation(plans, NO_LOCATION).map((p) => p.id), ['d']);
  assert.deepEqual(visiblePlans(plans, 'hà nội', new Set(['c'])).map((p) => p.id), ['a']);
  // Kế hoạch mới (không nằm trong danh sách bỏ tích) mặc định được tích
  assert.deepEqual(visiblePlans([...plans, { id: 'moi', location: 'Hà Nội' }], 'hà nội', new Set(['c'])).map((p) => p.id), ['a', 'moi']);
});

test('Chọn hết / Bỏ hết chỉ đụng kế hoạch đang thấy', () => {
  const off = setTicked(new Set(['b']), ['a', 'c'], false);
  assert.deepEqual([...off].sort(), ['a', 'b', 'c']);
  const on = setTicked(off, ['a', 'c'], true);
  assert.deepEqual([...on], ['b']);
});

test('hàng mưa: một địa điểm → row, nhiều → chip, không có → none', () => {
  assert.equal(rainDisplay([plans[0], plans[2]]), 'row');
  assert.equal(rainDisplay([plans[0], plans[3]]), 'row');
  assert.equal(rainDisplay([plans[0], plans[1]]), 'chip');
  assert.equal(rainDisplay([plans[3]]), 'none');
  assert.equal(rainDisplay([]), 'none');
});

test('mưa trên việc phun: chỉ phun, chỉ buổi có mưa / có thể mưa', () => {
  const w = { available: true, days: [{ date: '2026-12-15', morning: { rain_probability_percent: 80, rain_mm: 1 }, afternoon: { rain_probability_percent: 10, rain_mm: 0 } },
    { date: '2026-12-16', morning: { rain_probability_percent: 40, rain_mm: 0 }, afternoon: null }] };
  assert.equal(chipRain(w, 'SPRAY', '2026-12-15', 'SANG_SOM').level, 'rain');
  assert.equal(chipRain(w, 'SPRAY', '2026-12-16', 'SANG_SOM').level, 'maybe');
  assert.equal(chipRain(w, 'SPRAY', '2026-12-15', 'CHIEU_MAT'), null);
  assert.equal(chipRain(w, 'FERTILIZE', '2026-12-15', 'SANG_SOM'), null);
  assert.equal(chipRain(w, 'SPRAY', '2026-12-15', 'ALL_DAY'), null);
  assert.equal(chipRain(w, 'SPRAY', '2026-12-30', 'SANG_SOM'), null);
  assert.equal(chipRain(null, 'SPRAY', '2026-12-15', 'SANG_SOM'), null);
});

test('localStorage theo người dùng; địa điểm không còn thì về Tất cả; dữ liệu hỏng thì mặc định', () => {
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  saveHubFilter(storage, 'u1', { location: 'đà lạt', unticked: ['b'] });
  assert.ok(mem.has(hubFilterKey('u1')));
  assert.deepEqual(loadHubFilter(storage, 'u1'), { location: 'đà lạt', unticked: ['b'] });
  assert.deepEqual(loadHubFilter(storage, 'u2'), { location: ALL_LOCATIONS, unticked: [] });
  mem.set(hubFilterKey('u3'), '{hỏng');
  assert.deepEqual(loadHubFilter(storage, 'u3'), { location: ALL_LOCATIONS, unticked: [] });
  assert.deepEqual(loadHubFilter(null, 'u1'), { location: ALL_LOCATIONS, unticked: [] });
  const groups = groupLocations(plans);
  assert.equal(resolveLocation('đà lạt', groups), 'đà lạt');
  assert.equal(resolveLocation('nha trang', groups), ALL_LOCATIONS);
  assert.equal(resolveLocation(null, groups), ALL_LOCATIONS);
  assert.deepEqual(pruneUnticked(['a', 'da-xoa'], ['a', 'b']), ['a']);
});

test('chỉ địa điểm có kế hoạch mới thành chip; "Chưa có địa điểm" chỉ khi có', () => {
  assert.deepEqual(groupLocations([]), []);
  const g = groupLocations([{ id: 'a', location: 'Huế' }, { id: 'b', location: '  ' }]);
  assert.deepEqual(g.map((x) => [x.key, x.planIds.length]), [['huế', 1], [NO_LOCATION, 1]]);
  assert.ok(!groupLocations([{ id: 'a', location: 'Huế' }]).some((x) => x.key === NO_LOCATION));
  assert.ok(groupLocations(plans).every((x) => x.planIds.length > 0));
});

test('nút "Hiện trên lịch" trên thẻ: bật / tắt, đếm đang hiện', () => {
  let hidden = new Set();
  hidden = toggleHidden(hidden, 'a');
  assert.deepEqual([...hidden], ['a']);
  assert.equal(shownCount(plansAtLocation(plans, 'hà nội'), hidden), 1);
  assert.deepEqual(visiblePlans(plans, 'hà nội', hidden).map((p) => p.id), ['c']);
  hidden = toggleHidden(hidden, 'a');
  assert.deepEqual([...hidden], []);
  // Ẩn tất cả ở Hà Nội không đụng Đà Lạt
  hidden = setTicked(hidden, plansAtLocation(plans, 'hà nội').map((p) => p.id), false);
  assert.equal(shownCount(plans, hidden), 3);
});

test('hạn cuối phun tô đỏ khi còn trong 7 ngày (hoặc đã qua)', () => {
  assert.equal(sprayDeadlineSoon('2026-12-21', '2026-12-14'), true);
  assert.equal(sprayDeadlineSoon('2026-12-22', '2026-12-14'), false);
  assert.equal(sprayDeadlineSoon('2026-12-10', '2026-12-14'), true);
  assert.equal(sprayDeadlineSoon(null, '2026-12-14'), false);
});
