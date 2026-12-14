import assert from 'node:assert/strict';
import test from 'node:test';
import { badgeText, countNewExpertReplies, isNewExpertReply } from '../expertReplies.ts';

const items = [
  { expert_reviewed_at: '2026-12-14T08:00:00Z', expert_notes: 'Mốc sương, cắt lá bệnh.' },
  { expert_reviewed_at: '2026-12-13T08:00:00Z', expert_notes: 'Đốm vòng.' },
  { expert_reviewed_at: null, expert_notes: null },
  { expert_reviewed_at: '2026-12-14T09:00:00Z', expert_notes: '   ' },
];

test('đếm phản hồi mới của chuyên gia so với lần xem trước (loi-code 06)', () => {
  assert.equal(countNewExpertReplies(items, null), 2);
  assert.equal(countNewExpertReplies(items, '2026-12-13T12:00:00Z'), 1);
  assert.equal(countNewExpertReplies(items, '2026-12-14T10:00:00Z'), 0);
  assert.equal(isNewExpertReply(items[0], '2026-12-13T12:00:00Z'), true);
  assert.equal(isNewExpertReply(items[1], '2026-12-13T12:00:00Z'), false);
});

test('nhãn huy hiệu', () => {
  assert.equal(badgeText(0), null);
  assert.equal(badgeText(3), '3');
  assert.equal(badgeText(12), '9+');
});
