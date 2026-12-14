import assert from 'node:assert/strict';
import test from 'node:test';
import { describeObservation, describeToolStep } from '../traceStepText.ts';

test('bước gọi công cụ hiện bằng lời thường, không lộ tên hàm', () => {
  assert.equal(describeToolStep('lookup_disease_knowledge'), 'Tra sổ tay về bệnh và cách chữa');
  assert.equal(describeToolStep('check_weather_risk'), 'Xem dự báo thời tiết ở vườn');
  assert.equal(describeToolStep('cong_cu_moi'), 'Tra thêm thông tin');
  assert.equal(describeToolStep(undefined), 'Tra thêm thông tin');
  assert.ok(!describeToolStep('verify_phi_safety').includes('PHI'));
});

test('kết quả là dữ liệu máy thì không hiện thô', () => {
  assert.equal(describeObservation({ top_k: 3, items: [] }), 'Đã có kết quả.');
  assert.equal(describeObservation('{"top_k": 3}'), 'Đã có kết quả.');
  assert.equal(describeObservation('x'.repeat(200)), 'Đã có kết quả.');
  assert.equal(describeObservation('Tìm thấy 2 bài về mốc sương.'), 'Tìm thấy 2 bài về mốc sương.');
});

test('trạng thái chờ đổi theo bước đang làm (UAT Gemini P1-5)', async () => {
  const { describeWaitingStatus } = await import('../traceStepText.ts');
  assert.equal(describeWaitingStatus([], false), 'Lavi đang đọc câu hỏi…');
  assert.equal(
    describeWaitingStatus([{ type: 'action', tool: 'lookup_disease_knowledge' }, { type: 'observation' }], false),
    'Tra sổ tay về bệnh và cách chữa…',
  );
  assert.equal(
    describeWaitingStatus(
      [{ type: 'action', tool: 'lookup_disease_knowledge' }, { type: 'action', tool: 'query_pesticide_store' }],
      false,
    ),
    'Tìm thuốc phù hợp trong cửa hàng…',
  );
  assert.equal(describeWaitingStatus([{ type: 'action', tool: 'query_pesticide_store' }], true), 'Đang soạn câu trả lời…');
  assert.ok(!describeWaitingStatus([{ type: 'action', tool: 'verify_phi_safety' }], false).includes('verify'));
});

test('agent gửi câu tóm tắt thì hiện câu đó thay cho "Đã có kết quả."', async () => {
  const { describeObservation, describeToolStep } = await import('../traceStepText.ts');
  assert.equal(
    describeObservation({ is_rain: true }, '3 ngày tới ở Hà Nội có thể mưa (80%), nên chưa phun'),
    '3 ngày tới ở Hà Nội có thể mưa (80%), nên chưa phun',
  );
  // Câu tóm tắt lạ (JSON, tên hàm, quá dài) thì quay về cách cũ
  assert.equal(describeObservation({ a: 1 }, '{"a": 1}'), 'Đã có kết quả.');
  assert.equal(describeObservation({ a: 1 }, 'gọi check_weather_risk'), 'Đã có kết quả.');
  assert.equal(describeObservation({ a: 1 }, 'x'.repeat(300)), 'Đã có kết quả.');
  assert.equal(describeObservation({ a: 1 }, undefined), 'Đã có kết quả.');

  assert.equal(describeToolStep('check_weather_risk', 'Xem dự báo thời tiết ở Hà Nội'), 'Xem dự báo thời tiết ở Hà Nội');
  assert.equal(describeToolStep('check_weather_risk', 'check_weather_risk'), 'Xem dự báo thời tiết ở vườn');
  assert.equal(describeToolStep('check_weather_risk', ''), 'Xem dự báo thời tiết ở vườn');
});

test('trạng thái chờ dùng dòng hành động chi tiết của agent', async () => {
  const { describeWaitingStatus } = await import('../traceStepText.ts');
  assert.equal(
    describeWaitingStatus(
      [{ type: 'action', tool: 'query_pesticide_store', label: 'Tìm thuốc trị mốc sương trong cửa hàng' }],
      false,
    ),
    'Tìm thuốc trị mốc sương trong cửa hàng…',
  );
});

test('nút "N bước tra cứu" đếm số lần tra, không đếm dòng suy nghĩ và kết quả', async () => {
  const { countLookupSteps } = await import('../traceStepText.ts');
  const steps = [
    { type: 'thought' },
    { type: 'action' },
    { type: 'action' },
    { type: 'observation' },
    { type: 'observation' },
  ];
  assert.equal(countLookupSteps(steps), 2);
  assert.equal(countLookupSteps([{ type: 'thought' }]), 1);
  assert.equal(countLookupSteps(undefined), 0);
});

test('mỗi kết quả đứng ngay dưới hành động cùng công cụ', async () => {
  const { orderTraceForDisplay } = await import('../traceStepText.ts');
  const steps = [
    { type: 'thought', thought: 't' },
    { type: 'action', tool: 'a' },
    { type: 'action', tool: 'b' },
    { type: 'action', tool: 'a' },
    { type: 'observation', tool: 'b', summary: 'B' },
    { type: 'observation', tool: 'a', summary: 'A1' },
    { type: 'observation', tool: 'a', summary: 'A2' },
    { type: 'observation', summary: 'cũ' },
  ];
  assert.deepEqual(
    orderTraceForDisplay(steps).map((s) => s.summary ?? `${s.type}:${s.tool ?? ''}`),
    ['thought:', 'action:a', 'A1', 'action:b', 'B', 'action:a', 'A2', 'cũ'],
  );
  assert.deepEqual(orderTraceForDisplay(undefined), []);
});
