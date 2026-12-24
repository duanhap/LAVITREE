import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectiveUncertain, expertConfirmed, expertCorrected } from '../expertVerdict.ts';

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
