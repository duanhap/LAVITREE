import test from 'node:test';
import assert from 'node:assert/strict';
import { newPlanView } from '../proposalView.ts';

const create = {
  op: 'create_plan',
  title: 'Chăm cà chua',
  plant_name: 'Cà chua',
  disease_name_vi: null,
  location: 'Đà Lạt',
  harvest_date: '2027-02-15',
  steps: [
    { title: 'Thu hoạch', scheduled_date: '2027-02-15' },
    { title: 'Ghi chép', scheduled_date: null },
    { title: 'Phun phòng', scheduled_date: '2026-12-21' },
    { title: 'Tỉa lá', scheduled_date: '2026-12-22' },
  ],
};

test('kế hoạch mới: mỗi việc đi kèm ngày, xếp theo ngày, đánh dấu việc đã qua', () => {
  const v = newPlanView([create], '2026-12-22');
  assert.deepEqual(v.steps.map((s) => [s.date, s.title, s.past]), [
    ['21/12', 'Phun phòng', true],
    ['22/12', 'Tỉa lá', false],
    ['15/02', 'Thu hoạch', false],
    ['', 'Ghi chép', false],
  ]);
  assert.deepEqual(v.facts, [
    { label: 'Cây', value: 'Cà chua' },
    { label: 'Nơi trồng', value: 'Đà Lạt' },
    { label: 'Ngày hái', value: '15/02/2027' },
  ]);
});

test('đề xuất sửa hoặc gồm nhiều thay đổi thì giữ danh sách thay đổi như cũ', () => {
  assert.equal(newPlanView([{ op: 'update_step' }], '2026-12-22'), null);
  assert.equal(newPlanView([create, { op: 'add_step' }], '2026-12-22'), null);
  assert.equal(newPlanView([], '2026-12-22'), null);
});

test('kế hoạch thiếu thông tin vẫn hiện được', () => {
  assert.deepEqual(newPlanView([{ op: 'create_plan' }], '2026-12-22'), { title: 'Kế hoạch chưa đặt tên', facts: [], steps: [] });
});
