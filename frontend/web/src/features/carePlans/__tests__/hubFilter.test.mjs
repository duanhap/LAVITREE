import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ALL_LOCATIONS, NO_LOCATION, groupLocations, hubFilterKey, loadHubFilter, plansAtLocation,
  openProposals, rainDisplay, resolveLocation, saveHubFilter, sprayDeadlineSoon, withNewProposal,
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

test('chọn địa điểm giới hạn cả danh sách và lịch', () => {
  assert.deepEqual(plansAtLocation(plans, ALL_LOCATIONS).map((p) => p.id), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(plansAtLocation(plans, 'đà lạt').map((p) => p.id), ['b', 'e']);
  assert.deepEqual(plansAtLocation(plans, NO_LOCATION).map((p) => p.id), ['d']);
});

test('đề xuất của kế hoạch đã cất không hiện; đề xuất tạo mới vẫn hiện', () => {
  const props = [{ id: 1, care_plan_id: 'a' }, { id: 2, care_plan_id: 'da-cat' }, { id: 3, care_plan_id: null }];
  assert.deepEqual(openProposals(props, plans).map((p) => p.id), [1, 3]);
  assert.deepEqual(openProposals(props, []).map((p) => p.id), [3]);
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
  saveHubFilter(storage, 'u1', { location: 'đà lạt' });
  assert.ok(mem.has(hubFilterKey('u1')));
  assert.deepEqual(loadHubFilter(storage, 'u1'), { location: 'đà lạt' });
  // Bản cũ còn lưu danh sách ẩn (con mắt): bỏ qua, kế hoạch hiện lại
  mem.set(hubFilterKey('cu'), JSON.stringify({ location: 'đà lạt', unticked: ['b'] }));
  assert.deepEqual(loadHubFilter(storage, 'cu'), { location: 'đà lạt' });
  assert.deepEqual(loadHubFilter(storage, 'u2'), { location: ALL_LOCATIONS });
  mem.set(hubFilterKey('u3'), '{hỏng');
  assert.deepEqual(loadHubFilter(storage, 'u3'), { location: ALL_LOCATIONS });
  assert.deepEqual(loadHubFilter(null, 'u1'), { location: ALL_LOCATIONS });
  const groups = groupLocations(plans);
  assert.equal(resolveLocation('đà lạt', groups), 'đà lạt');
  assert.equal(resolveLocation('nha trang', groups), ALL_LOCATIONS);
  assert.equal(resolveLocation(null, groups), ALL_LOCATIONS);
});

test('chỉ địa điểm có kế hoạch mới thành chip; "Chưa có địa điểm" chỉ khi có', () => {
  assert.deepEqual(groupLocations([]), []);
  const g = groupLocations([{ id: 'a', location: 'Huế' }, { id: 'b', location: '  ' }]);
  assert.deepEqual(g.map((x) => [x.key, x.planIds.length]), [['huế', 1], [NO_LOCATION, 1]]);
  assert.ok(!groupLocations([{ id: 'a', location: 'Huế' }]).some((x) => x.key === NO_LOCATION));
  assert.ok(groupLocations(plans).every((x) => x.planIds.length > 0));
});

test('hạn cuối phun tô đỏ khi còn trong 7 ngày (hoặc đã qua)', () => {
  assert.equal(sprayDeadlineSoon('2026-12-21', '2026-12-14'), true);
  assert.equal(sprayDeadlineSoon('2026-12-22', '2026-12-14'), false);
  assert.equal(sprayDeadlineSoon('2026-12-10', '2026-12-14'), true);
  assert.equal(sprayDeadlineSoon(null, '2026-12-14'), false);
});

test('thẻ mới thay thẻ cũ thì thẻ cũ biến mất, thẻ không liên quan giữ nguyên', () => {
  const list = [{ id: 'cu1' }, { id: 'khac' }];
  assert.deepEqual(withNewProposal(list, { id: 'moi' }, ['cu1']).map((p) => p.id), ['moi', 'khac']);
  assert.deepEqual(withNewProposal(list, { id: 'khac' }).map((p) => p.id), ['cu1', 'khac']);
  assert.deepEqual(withNewProposal(list, { id: 'khac' }, ['cu1']).map((p) => p.id), ['khac']);
});
