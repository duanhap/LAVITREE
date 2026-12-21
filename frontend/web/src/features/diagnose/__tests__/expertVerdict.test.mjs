import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectiveUncertain, expertConfirmed } from '../expertVerdict.ts';

test('chuyên gia xác nhận đúng thì không còn coi là chưa chắc', () => {
  assert.equal(effectiveUncertain({ is_uncertain: true, expert_verdict: 'CORRECT' }), false);
  assert.equal(expertConfirmed({ expert_verdict: 'correct' }), true);
});

test('chưa có kết luận, kết luận sai hay chưa đủ cơ sở thì giữ cảnh báo của máy', () => {
  assert.equal(effectiveUncertain({ is_uncertain: true }), true);
  assert.equal(effectiveUncertain({ is_uncertain: true, expert_verdict: 'INCORRECT' }), true);
  assert.equal(effectiveUncertain({ is_uncertain: true, expert_verdict: 'INCONCLUSIVE' }), true);
  assert.equal(effectiveUncertain({ is_uncertain: false, expert_verdict: null }), false);
});
