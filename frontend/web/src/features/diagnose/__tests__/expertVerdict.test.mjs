import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conclusionHeadline, conclusionPlanUrl, effectiveUncertain, expertConfirmed, expertCorrected, hasNewConclusion } from '../expertVerdict.ts';

test('chuyên gia xác nhận đúng thì không còn coi là chưa chắc', () => {
  assert.equal(effectiveUncertain({ is_uncertain: true, expert_verdict: 'CORRECT' }), false);
  assert.equal(expertConfirmed({ expert_verdict: 'correct' }), true);
});

test('chuyên gia chọn bệnh khác thì cũng không còn coi là chưa chắc', () => {
  const data = { is_uncertain: true, expert_verdict: 'INCORRECT', expert_disease_name: 'Bệnh thối đen trên nho' };
  assert.equal(expertCorrected(data), true);
  assert.equal(effectiveUncertain(data), false);
  assert.equal(expertCorrected({ expert_disease_name: null }), false);
});

test('chưa có kết luận, kết luận sai hay chưa đủ cơ sở thì giữ cảnh báo của máy', () => {
  assert.equal(effectiveUncertain({ is_uncertain: true }), true);
  assert.equal(effectiveUncertain({ is_uncertain: true, expert_verdict: 'INCORRECT' }), true);
  assert.equal(effectiveUncertain({ is_uncertain: true, expert_verdict: 'INCONCLUSIVE' }), true);
  assert.equal(effectiveUncertain({ is_uncertain: false, expert_verdict: null }), false);
});

test('chỉ coi là kết luận mới khi mốc kết luận đổi', () => {
  assert.equal(hasNewConclusion({ expert_reviewed_at: null }, null), false);
  assert.equal(hasNewConclusion({ expert_reviewed_at: '2026-12-25T01:00:00Z' }, undefined), true);
  assert.equal(hasNewConclusion({ expert_reviewed_at: '2026-12-25T01:00:00Z' }, '2026-12-25T01:00:00Z'), false);
  assert.equal(hasNewConclusion({ expert_reviewed_at: '2026-12-25T02:00:00Z' }, '2026-12-25T01:00:00Z'), true);
});

test('ba kiểu kết luận: câu đầu và nút Lập kế hoạch', () => {
  const result = { class_code: 'Grape___Black_rot', disease_name: 'Bệnh thối đen', plant_name: 'Nho' };
  const other = { expert_verdict: 'INCORRECT', expert_disease_name: 'Bệnh thối đen', result };
  assert.equal(conclusionHeadline(other), 'Chuyên gia kết luận: Bệnh thối đen');
  assert.match(decodeURIComponent(conclusionPlanUrl(other)), /class_code=Grape___Black_rot&message=Lập kế hoạch chữa bệnh thối đen trên cây nho giúp tôi/);
  const named = { ...other, result: { ...result, disease_name: 'Bệnh thối đen trên nho' } };
  assert.match(decodeURIComponent(conclusionPlanUrl(named)), /chữa bệnh thối đen trên nho giúp tôi/);
  const right = { expert_verdict: 'CORRECT', result };
  assert.equal(conclusionHeadline(right), 'Chuyên gia xác nhận: Bệnh thối đen');
  assert.ok(conclusionPlanUrl(right));
  const unknown = { expert_verdict: 'INCONCLUSIVE', result };
  assert.match(conclusionHeadline(unknown), /chưa kết luận được/);
  assert.equal(conclusionPlanUrl(unknown), null);
  assert.equal(conclusionPlanUrl({ ...right, result: { ...result, class_code: 'Grape___healthy' } }), null);
  assert.equal(conclusionPlanUrl({ ...right, care_plan_id: 'p1' }), null);
  assert.ok(conclusionPlanUrl({ ...right, care_plan_id: 'p1', care_plan_outdated: true }));
});

test('bệnh chuyên gia tự nhập (không có mã lớp): hiện tên, lập kế hoạch theo đúng tên đó', () => {
  const data = { is_uncertain: true, expert_verdict: 'INCORRECT', expert_disease_name: 'Bệnh ghẻ sẹo', result: { class_code: '', disease_name: 'Bệnh ghẻ sẹo', plant_name: 'Bưởi' } };
  assert.equal(conclusionHeadline(data), 'Chuyên gia kết luận: Bệnh ghẻ sẹo');
  assert.equal(effectiveUncertain(data), false);
  assert.equal(decodeURIComponent(conclusionPlanUrl({ ...data, expert_notes: 'Tỉa cành bệnh' })),
    '/chat?message=Lập kế hoạch chữa bệnh ghẻ sẹo trên cây bưởi theo lời chuyên gia dặn giúp tôi.');
  assert.equal(conclusionPlanUrl({ ...data, care_plan_id: 'p1' }), null);
  assert.ok(conclusionPlanUrl({ ...data, care_plan_id: 'p1', care_plan_outdated: true }));
  assert.equal(conclusionPlanUrl({ expert_verdict: 'INCORRECT', result: { class_code: '', disease_name: '', plant_name: '' } }), null);
});
