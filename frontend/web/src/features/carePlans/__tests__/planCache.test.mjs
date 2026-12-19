import assert from 'node:assert/strict';
import test from 'node:test';
import { patchStep, replacePlan, withoutRainMove } from '../planCache.ts';

const data = () => ({
  from: 'x',
  plans: [
    { id: 'a', row_version: 1, steps: [{ id: 'a1', scheduled_date: '2026-12-15' }, { id: 'a2', scheduled_date: '2026-12-16' }] },
    { id: 'b', row_version: 1, steps: [{ id: 'b1', scheduled_date: '2026-12-15' }] },
  ],
});

test('dời một việc: chỉ việc đó đổi ngày, dữ liệu cũ không bị sửa để còn trả lại khi lỗi', () => {
  const before = data();
  const after = patchStep(before, 'a', 'a1', { scheduled_date: '2026-12-19' });
  assert.equal(after.plans[0].steps[0].scheduled_date, '2026-12-19');
  assert.equal(after.plans[0].steps[1].scheduled_date, '2026-12-16');
  assert.equal(after.plans[1], before.plans[1]);
  assert.deepEqual(before, data());
});

test('thay kế hoạch bằng bản máy chủ trả về; không có bản mới thì giữ nguyên', () => {
  const before = data();
  assert.equal(replacePlan(before, { id: 'b', row_version: 2, steps: [] }).plans[1].row_version, 2);
  assert.equal(replacePlan(before, null), before);
  assert.equal(replacePlan(undefined, { id: 'b' }), undefined);
});

test('thẻ dời vì mưa đã xử lý thì biến mất, thẻ khác còn nguyên', () => {
  const run = { items: [], pending: [{ proposal_id: '1' }, { proposal_id: '2' }] };
  assert.deepEqual(withoutRainMove(run, '1').pending, [{ proposal_id: '2' }]);
  assert.equal(withoutRainMove(undefined, '1'), undefined);
});
