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
