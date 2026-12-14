import assert from 'node:assert/strict';
import test from 'node:test';
import { describeTooManyRequests, describeQuotaError, quotaKindFrom, GUEST_QUOTA_TEXT } from '../chatErrors.ts';
import { applySseEvent, createInitialSseStreamState } from '../sseReducer.ts';

test('khách hết lượt: mời đăng nhập, không phải lỗi mạng (loi-code 15)', () => {
  const v = describeTooManyRequests('guest-daily');
  assert.equal(v.quota, 'guest-daily');
  assert.equal(v.needsLogin, true);
  assert.equal(v.text, GUEST_QUOTA_TEXT);
  assert.ok(!/mạng|kết nối/i.test(v.text));
});

test('tài khoản hết lượt trong ngày và nginx chặn theo phút', () => {
  const u = describeTooManyRequests('user-daily');
  assert.equal(u.needsLogin, false);
  assert.match(u.text, /ngày mai/i);
  const r = describeTooManyRequests(null);
  assert.equal(r.quota, 'rate');
  assert.match(r.text, /một phút/);
});

test('mã hạn mức trong sự kiện SSE "error"', () => {
  assert.equal(quotaKindFrom('GUEST_QUOTA_EXCEEDED'), 'guest-daily');
  assert.equal(quotaKindFrom('user-daily'), 'user-daily');
  assert.equal(quotaKindFrom('KHAC'), null);
  const s = applySseEvent(createInitialSseStreamState(), 'error', { code: 'guest-daily', message: 'hết lượt' });
  assert.equal(s.errorCode, 'guest-daily');
  assert.equal(s.errorMessage, 'hết lượt');
  assert.equal(describeQuotaError(quotaKindFrom(s.errorCode)).needsLogin, true);
});
