import assert from 'node:assert/strict';
import test from 'node:test';
import { badgeText } from '../expertReplies.ts';

test('nhãn huy hiệu', () => {
  assert.equal(badgeText(0), null);
  assert.equal(badgeText(3), '3');
  assert.equal(badgeText(12), '9+');
});
