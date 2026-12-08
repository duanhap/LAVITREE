import test from 'node:test';
import assert from 'node:assert/strict';
import { applySseEvent, createInitialSseStreamState } from '../sseReducer.ts';

test('delta -> answer_reset -> delta -> final_answer: xóa bong bóng ở answer_reset và lấy final_answer làm nguồn cuối', () => {
  let state = createInitialSseStreamState();
  state = applySseEvent(state, 'trace_start', { trace_id: 'tr-1', conversation_id: 'conv-1' });
  state = applySseEvent(state, 'delta', { token: '[DRAFT_RECOMMENDATION] Mình sẽ kiểm tra thời tiết trước.' });
  assert.equal(state.accumulatedContent, '[DRAFT_RECOMMENDATION] Mình sẽ kiểm tra thời tiết trước.');

  // Gemini phát sinh function_call ở cùng lượt -> server gửi answer_reset
  state = applySseEvent(state, 'answer_reset', { step: 1 });
  assert.equal(state.accumulatedContent, '');
  assert.equal(state.receivedFinal, false);

  state = applySseEvent(state, 'thought', { step: 1, thought: 'Mình sẽ kiểm tra thời tiết trước.' });
  state = applySseEvent(state, 'action', { step: 1, tool: 'check_weather_risk', params: { location: 'Hà Nam' } });
  state = applySseEvent(state, 'observation', { step: 1, result: { is_rain: false } });
  state = applySseEvent(state, 'delta', { token: '[DRAFT_RECOMMENDATION] ' });
  state = applySseEvent(state, 'delta', { token: 'Hôm nay Hà Nam khô ráo.' });
  assert.equal(state.accumulatedContent, '[DRAFT_RECOMMENDATION] Hôm nay Hà Nam khô ráo.');

  state = applySseEvent(state, 'final_answer', {
    trace_id: 'tr-1',
    answer: '[DRAFT_RECOMMENDATION] Hôm nay Hà Nam khô ráo. Bạn có thể phun vào sáng sớm.',
    citations: [],
    reference_images: [],
    suggested_products: [],
    guardrail_triggered: null,
    is_offline_fallback: false,
    total_latency_ms: 2150,
  });

  assert.equal(state.receivedFinal, true);
  assert.equal(
    state.accumulatedContent,
    '[DRAFT_RECOMMENDATION] Hôm nay Hà Nam khô ráo. Bạn có thể phun vào sáng sớm.'
  );
  assert.equal(state.traceId, 'tr-1');
  assert.equal(state.traceSteps.length, 3);
});

test('stream ngắt trước khi có final_answer: giữ receivedFinal = false cho nhánh mất kết nối', () => {
  let state = createInitialSseStreamState();
  state = applySseEvent(state, 'trace_start', { trace_id: 'tr-2', conversation_id: 'conv-2' });
  state = applySseEvent(state, 'delta', { token: 'Nội dung đang dở...' });

  assert.equal(state.receivedFinal, false);
  assert.equal(state.accumulatedContent, 'Nội dung đang dở...');
});

test('lỗi giữa chừng sau delta -> answer_reset -> final_answer offline: không dính chữ cũ', () => {
  let state = createInitialSseStreamState();
  state = applySseEvent(state, 'delta', { token: 'Câu đầu chưa hoàn chỉnh...' });
  state = applySseEvent(state, 'answer_reset', { step: 1 });
  assert.equal(state.accumulatedContent, '');

  state = applySseEvent(state, 'final_answer', {
    trace_id: 'tr-3',
    answer: '[DRAFT_RECOMMENDATION] Phác đồ IPM cục bộ.',
    is_offline_fallback: true,
    citations: [],
  });
  assert.equal(state.receivedFinal, true);
  assert.equal(state.isOfflineFallback, true);
  assert.equal(state.accumulatedContent, '[DRAFT_RECOMMENDATION] Phác đồ IPM cục bộ.');
});
