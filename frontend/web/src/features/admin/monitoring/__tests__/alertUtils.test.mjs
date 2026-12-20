import test from 'node:test';
import assert from 'node:assert/strict';
import {
  alertChipLabel,
  alertHeadline,
  alertHeadlineShort,
  alertKey,
  decideAutoOpen,
  highestSeverity,
  sortBySeverity,
} from '../alertUtils.ts';
import { formatVnDateTimeInput, parseVnDateTimeInput } from '../monitoringUtils.ts';

const A = (name, severity, value, since = '2026-12-10T02:30:00+07:00') => ({ name, severity, value, since });

const FOUR = [
  A('AgentHighLatencyP95', 'warning', 8512, '2026-12-10T02:35:00+07:00'),
  A('AgentHighErrorRate', 'critical', 25),
  A('AgentHighOfflineFallback', 'critical', 25),
  A('AgentErrorBudgetFastBurn', 'critical', 39.77, '2026-12-10T02:40:00+07:00'),
];

test('highestSeverity: critical > warning > info; rỗng → null', () => {
  assert.equal(highestSeverity([]), null);
  assert.equal(highestSeverity(undefined), null);
  assert.equal(highestSeverity([A('x', 'info', 1)]), 'info');
  assert.equal(highestSeverity([A('x', 'info', 1), A('y', 'warning', 1)]), 'warning');
  assert.equal(highestSeverity(FOUR), 'critical');
  assert.equal(highestSeverity([A('x', 'lạ', 1), A('y', 'warning', 1)]), 'warning');
});

test('sortBySeverity: critical trước, cùng mức giữ thứ tự backend', () => {
  assert.deepEqual(
    sortBySeverity(FOUR).map((a) => a.name),
    ['AgentHighErrorRate', 'AgentHighOfflineFallback', 'AgentErrorBudgetFastBurn', 'AgentHighLatencyP95'],
  );
});

test('alertChipLabel: nhãn rút gọn kèm số kiểu VN', () => {
  assert.equal(alertChipLabel(A('AgentErrorBudgetFastBurn', 'critical', 39.77)), 'Ngân sách lỗi ×39,8');
  assert.equal(alertChipLabel(A('AgentHighErrorRate', 'critical', 25)), 'Lỗi 25%');
  assert.equal(alertChipLabel(A('AgentHighErrorRate', 'critical', 3.75)), 'Lỗi 3,8%');
  assert.equal(alertChipLabel(A('AgentHighOfflineFallback', 'critical', 25.4)), 'Offline 25%');
  assert.equal(alertChipLabel(A('AgentHighLatencyP95', 'warning', 8512)), 'P95 8,5 s');
  assert.equal(alertChipLabel(A('AgentHighLatencyP95', 'warning', 850)), 'P95 850 ms');
  assert.equal(alertChipLabel(A('AgentStreamFinalSyncHigh', 'info', 62)), 'Lệch stream 62%');
  assert.equal(alertChipLabel(A('AgentSomethingNew', 'info', 1)), 'SomethingNew');
});

test('alertHeadline: đếm theo mức và giờ bắt đầu sớm nhất', () => {
  assert.equal(alertHeadline(FOUR), '4 cảnh báo đang bật · 3 nghiêm trọng · 1 cảnh báo · từ 02:30');
  assert.equal(alertHeadline([]), 'Không có cảnh báo');
  assert.equal(alertHeadlineShort(FOUR), '4 cảnh báo · 3 nghiêm trọng');
  assert.equal(alertHeadlineShort([A('AgentHighLatencyP95', 'warning', 8000)]), '1 cảnh báo');
});

test('decideAutoOpen: chỉ tự mở với critical MỚI, không mở lại ở lần làm mới sau', () => {
  const first = decideAutoOpen(FOUR, []);
  assert.equal(first.open, true);
  assert.equal(first.freshKeys.length, 3);
  assert.ok(!first.freshKeys.includes(alertKey(FOUR[0])), 'warning không tự mở');

  const again = decideAutoOpen(FOUR, first.seen);
  assert.equal(again.open, false, 'làm mới 60 s với cùng cảnh báo thì không mở lại');
  assert.deepEqual(again.freshKeys, []);

  const onlyWarning = decideAutoOpen([A('AgentHighLatencyP95', 'warning', 8000)], []);
  assert.equal(onlyWarning.open, false);

  // `since` đổi giữa các lần làm mới (backend căn lại mốc) cũng không làm mở lại.
  const shifted = FOUR.map((a) => ({ ...a, since: '2026-12-10T02:50:00+07:00' }));
  assert.equal(decideAutoOpen(shifted, again.seen).open, false);

  // Rule tắt (không còn trong danh sách) rồi bật lại → tính là critical mới.
  const resolved = decideAutoOpen([FOUR[0]], again.seen);
  assert.equal(resolved.open, false);
  const back = decideAutoOpen([A('AgentHighErrorRate', 'critical', 30)], resolved.seen);
  assert.equal(back.open, true);
  assert.deepEqual(back.freshKeys, ['AgentHighErrorRate']);
});

test('formatVnDateTimeInput / parseVnDateTimeInput: 24 giờ, giờ VN, khứ hồi', () => {
  const epoch = Date.UTC(2026, 11, 9, 19, 5) / 1000; // 10/12/2026 02:05 giờ VN
  assert.equal(formatVnDateTimeInput(epoch), '10/12/2026 02:05');
  assert.equal(formatVnDateTimeInput(epoch + 12 * 3600), '10/12/2026 14:05');
  assert.equal(parseVnDateTimeInput('10/12/2026 02:05'), epoch);
  assert.equal(parseVnDateTimeInput('1/1/2027 0:00'), Date.UTC(2026, 11, 31, 17, 0) / 1000);
  assert.equal(parseVnDateTimeInput('31/02/2026 10:00'), null);
  assert.equal(parseVnDateTimeInput('10/12/2026 02:05 AM'), null);
  assert.equal(parseVnDateTimeInput('10/12/2026 24:00'), null);
  assert.equal(formatVnDateTimeInput(null), '');
});

// ---------------------------------------------------------------- TASK-44: gộp cảnh báo agent + vision
import { formatWindowMinutes, mergeAlerts, mergedAlertLabel, sinceLabel } from '../alertUtils.ts';

test('mergeAlerts: gộp hai nguồn, gắn nguồn, sắp theo mức nặng', () => {
  const merged = mergeAlerts(
    [A('AgentHighLatencyP95', 'warning', 8000)],
    [A('VisionServiceDown', 'critical', 3), A('VisionOodSpike', 'warning', 32)],
  );
  assert.deepEqual(merged.map((a) => [a.name, a.source]), [
    ['VisionServiceDown', 'vision'],
    ['AgentHighLatencyP95', 'agent'],
    ['VisionOodSpike', 'vision'],
  ]);
  assert.equal(highestSeverity(merged), 'critical');
});

test('mergeAlerts: một nguồn lỗi (undefined) không làm mất nguồn còn lại; cả hai thiếu → null', () => {
  assert.equal(mergeAlerts(undefined, [A('VisionOodSpike', 'warning', 32)]).length, 1);
  assert.equal(mergeAlerts([A('AgentHighErrorRate', 'critical', 9)], undefined)[0].source, 'agent');
  assert.equal(mergeAlerts(undefined, undefined), null);
  assert.deepEqual(mergeAlerts([], []), []);
});

test('mergedAlertLabel: đếm theo nguồn', () => {
  const merged = mergeAlerts([A('AgentHighErrorRate', 'warning', 9)], [A('VisionServiceDown', 'critical', 3), A('VisionOodSpike', 'warning', 32)]);
  assert.equal(mergedAlertLabel(merged), '1 cảnh báo Trợ lý AI, 2 cảnh báo Nhận diện ảnh đang bật, có mức nghiêm trọng');
});

test('alertChipLabel: rule Vision', () => {
  assert.equal(alertChipLabel({ name: 'VisionOodSpike', value: 32.4 }), 'Ảnh: OOD 32%');
  assert.equal(alertChipLabel({ name: 'VisionHighErrorRate', value: 7.5 }), 'Ảnh: lỗi 7,5%');
  assert.equal(alertChipLabel({ name: 'VisionHighLatencyP95', value: 9200 }), 'Ảnh: P95 9,2 s');
  assert.equal(alertChipLabel({ name: 'VisionConfidenceDrift', value: 0.1234 }), 'Drift −0,12');
  assert.equal(alertChipLabel({ name: 'VisionExpertAccuracyLow', value: 62 }), 'Độ chính xác 62%');
  assert.equal(alertChipLabel({ name: 'VisionServiceDown', value: 3 }), 'Ảnh: AI không trả lời');
  assert.equal(alertChipLabel({ name: 'VisionNewRule', value: 1 }), 'NewRule');
});

test('formatWindowMinutes và sinceLabel', () => {
  assert.equal(formatWindowMinutes(30), '30 phút');
  assert.equal(formatWindowMinutes(10), '10 phút');
  assert.equal(formatWindowMinutes(120), '2 giờ');
  assert.equal(formatWindowMinutes(10080), '7 ngày');
  assert.equal(formatWindowMinutes(43200), '30 ngày');
  assert.equal(formatWindowMinutes(0), '—');
  assert.equal(sinceLabel('2026-12-04T15:55:00+07:00', 10080), '04/12');
  assert.equal(sinceLabel('2026-12-11T15:55:00+07:00', 30), '15:55');
});

test('Lavi không trả lời: 5xx và quá giờ là chết; 401, 403, mất mạng của admin thì không kết luận', async () => {
  const { agentDownAlert, isAgentDown } = await import('../alertUtils.ts');
  for (const status of [500, 502, 503, 504]) assert.equal(isAgentDown({ response: { status } }), true, String(status));
  assert.equal(isAgentDown({ code: 'ECONNABORTED' }), true);
  for (const e of [null, undefined, { response: { status: 401 } }, { response: { status: 403 } }, { code: 'ERR_NETWORK' }]) assert.equal(isAgentDown(e), false);
  const alert = agentDownAlert(Date.UTC(2026, 11, 20, 6, 30));
  assert.equal(alert.severity, 'critical');
  assert.equal(alert.since.slice(11, 16), '13:30'); // giờ Việt Nam
});
