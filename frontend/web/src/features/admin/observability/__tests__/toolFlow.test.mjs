import test from 'node:test';
import assert from 'node:assert/strict';
import { buildToolFlow } from '../toolFlow.ts';

const trace = (steps, extra = {}) => ({ query: 'q', prompt_version: 'v', total_duration_ms: 1, is_offline_fallback: false, status: 'ok', llm_turns: [], steps, ...extra });
const act = (tool, input) => ({ type: 'action', tool_name: tool, tool_input: input, duration_ms: 5 });
const obs = (tool, output) => ({ type: 'observation', tool_name: tool, tool_output: output, duration_ms: 0 });

test('gọi cùng công cụ hai lần một lúc: mỗi lần nhận đúng kết quả của mình', () => {
  const flow = buildToolFlow(trace([
    act('lookup_disease_knowledge', { q: 1 }), act('lookup_disease_knowledge', { q: 2 }),
    obs('lookup_disease_knowledge', 'A'), obs('lookup_disease_knowledge', 'B'),
  ]));
  assert.deepEqual(flow.calls.map((c) => [c.order, c.input.q, c.output, c.status]), [[1, 1, 'A', 'ok'], [2, 2, 'B', 'ok']]);
  assert.deepEqual(flow.sources, ['knowledge']);
  assert.ok(!flow.unusedTools.includes('lookup_disease_knowledge'));
});

test('công cụ hỏng, công cụ mất kết quả và công cụ lạ', () => {
  const flow = buildToolFlow(trace([act('query_pesticide_store'), act('cong_cu_moi')], { error_code: 'MCP_QUERY_PESTICIDE_STORE_FAILED' }));
  assert.deepEqual(flow.calls.map((c) => [c.label, c.status, c.source]), [['Tìm thuốc trong kho', 'error', 'store'], ['cong_cu_moi', 'warning', null]]);
  assert.equal(flow.answerStatus, 'error');
});

test('chốt chặn chạy nhiều lần: giữ lần bị chặn, và câu soạn sẵn là lỗi', () => {
  const g = (status) => ({ type: 'guardrail_check', guardrail_name: 'verify_phi_safety', status, reason: status });
  const flow = buildToolFlow(trace([g('BLOCKED_CHEMICAL_PESTICIDE'), g('PERMITTED')], { guardrail_triggered: 'PHI' }));
  assert.deepEqual(flow.guards.map((x) => [x.status, x.reason]), [['warning', 'BLOCKED_CHEMICAL_PESTICIDE']]);
  assert.equal(flow.answerStatus, 'ok');
  assert.equal(buildToolFlow(trace([], { is_offline_fallback: true })).answerLabel, 'Trả câu soạn sẵn');
});
