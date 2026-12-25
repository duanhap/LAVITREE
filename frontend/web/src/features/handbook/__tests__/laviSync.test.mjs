import test from 'node:test';
import assert from 'node:assert/strict';
import { doseConflictsOf, publishedMessage } from '../laviSync.ts';

test('chỉ nhận đúng lỗi "liều khác nguồn"', () => {
  const conflicts = [{ medicine: 'Mancozeb', kind: 'PHI', in_article: 'cách ly 7 ngày', elsewhere: 'cách ly 14 ngày', source: 'Kho thuốc' }];
  assert.deepEqual(doseConflictsOf({ response: { status: 409, data: { code: 'DOSE_CONFLICT', conflicts } } }), conflicts);
  for (const err of [null, undefined, new Error('mạng'), { response: { status: 409, data: { code: 'KHAC' } } }, { response: { status: 500, data: { code: 'DOSE_CONFLICT', conflicts } } }, { response: { status: 409, data: { code: 'DOSE_CONFLICT' } } }])
    assert.equal(doseConflictsOf(err), null);
});

test('câu báo sau khi đăng nói đúng tình trạng của Lavi', () => {
  assert.match(publishedMessage('accepted'), /Lavi học theo bài mới/);
  assert.match(publishedMessage('failed'), /chưa cập nhật được/);
  assert.equal(publishedMessage('skipped'), 'Đã đăng bài.');
  assert.equal(publishedMessage(undefined), 'Đã đăng bài.');
});
