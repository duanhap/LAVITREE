import { test } from 'node:test';
import assert from 'node:assert/strict';
import { laviStatusFromHealth, LAVI_STATUS_TEXT } from '../laviStatus.ts';

test('chấm xanh chỉ khi Lavi trả ok', () => {
  assert.equal(laviStatusFromHealth(true, { status: 'ok' }), 'online');
  assert.equal(laviStatusFromHealth(true, { status: 'degraded' }), 'slow');
});

test('502, không đọc được, hay trả lạ thì là tạm nghỉ, không còn chấm xanh', () => {
  assert.equal(laviStatusFromHealth(false, null), 'offline');
  assert.equal(laviStatusFromHealth(true, '<html>502</html>'), 'offline');
  assert.equal(laviStatusFromHealth(true, { status: 'down' }), 'offline');
  assert.match(LAVI_STATUS_TEXT.offline, /tạm nghỉ/);
});
