import assert from 'node:assert/strict';
import test from 'node:test';
import { groupPlanSteps, stepChanges, stepToForm } from '../stepForm.ts';

const step = {
  step_type: 'SPRAY', title: 'Phun đợt 1', scheduled_date: '2026-12-20', time_of_day: 'CHIEU_MAT',
  product_id: 7, dosage_text: '50g/16L', notes: null,
};
const form = stepToForm(step);

test('TASK-76: không sửa gì thì không gửi gì', () => {
  assert.equal(stepChanges(form, { ...form, title: ' Phun đợt 1 ' }), null);
});

test('TASK-76: chỉ gửi ô đã đổi, xóa trống thì gửi cờ clear', () => {
  assert.deepEqual(stepChanges(form, { ...form, title: 'Phun đợt 2' }), { title: 'Phun đợt 2' });
  assert.deepEqual(stepChanges(form, { ...form, scheduled_date: '', time_of_day: '', product_id: null, dosage_text: '' }), {
    clear_scheduled_date: true, clear_time_of_day: true, clear_product_id: true, dosage_text: '',
  });
});

test('TASK-76: đổi loại bước: bước không dùng thuốc thì bỏ thuốc và liều; vẫn dùng thuốc thì gửi kèm mã thuốc', () => {
  assert.deepEqual(stepChanges(form, { ...form, step_type: 'CULTURAL' }), {
    step_type: 'CULTURAL', clear_product_id: true, dosage_text: '',
  });
  assert.deepEqual(stepChanges(form, { ...form, step_type: 'FERTILIZE' }), { step_type: 'FERTILIZE', product_id: 7 });
});

test('TASK-76: chia nhóm bước: cần làm theo ngày, chưa có ngày, đã xong', () => {
  const s = (id, status, scheduled_date, step_order) => ({ id, status, scheduled_date, step_order });
  const g = groupPlanSteps([
    s('a', 'TODO', '2026-12-25', 1), s('b', 'DONE', '2026-12-10', 2), s('c', 'TODO', null, 3),
    s('d', 'TODO', '2026-12-18', 4), s('e', 'SKIPPED', null, 5), s('f', 'TODO', '2026-12-18', 2),
  ]);
  assert.deepEqual(g.todo.map((x) => x.id), ['f', 'd', 'a']);
  assert.deepEqual(g.undated.map((x) => x.id), ['c']);
  assert.deepEqual(g.closed.map((x) => x.id), ['b', 'e']);
});
