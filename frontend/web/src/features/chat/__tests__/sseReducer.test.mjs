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

test('plan_update và plan_proposal (TASK-39): thu thập sự kiện và chống trùng lặp', () => {
  let state = createInitialSseStreamState();
  state = applySseEvent(state, 'plan_update', {
    plan_id: 'plan-1',
    plan_title: 'Cà chua lô A',
    revision_ids: ['rev-1'],
    summary: 'Cập nhật ghi chú: gần giếng nước',
  });
  // Gửi lặp lại cùng revision -> không trùng
  state = applySseEvent(state, 'plan_update', {
    plan_id: 'plan-1',
    plan_title: 'Cà chua lô A',
    revision_ids: ['rev-1'],
    summary: 'Cập nhật ghi chú: gần giếng nước',
  });
  assert.equal(state.planUpdates.length, 1);
  assert.equal(state.planUpdates[0].plan_title, 'Cà chua lô A');

  state = applySseEvent(state, 'plan_proposal', {
    proposal_id: 'prop-1',
    care_plan_id: 'plan-1',
    care_plan_title: 'Cà chua lô A',
    summary: 'Đổi ngày thu hoạch sang 2026-12-25',
    operations: [{ op: 'update_plan', harvest_date: '2026-12-25' }],
    preview_last_safe_spray_date: '2026-12-18',
  });
  assert.equal(state.planProposals.length, 1);
  assert.equal(state.planProposals[0].preview_last_safe_spray_date, '2026-12-18');

  state = applySseEvent(state, 'final_answer', {
    trace_id: 'tr-39',
    answer: 'Mình đã cập nhật ghi chú và tạo thẻ đề xuất đổi ngày thu hoạch.',
  });
  assert.equal(state.receivedFinal, true);
  assert.equal(state.planUpdates.length, 1);
  assert.equal(state.planProposals.length, 1);
});

test('thẻ mới bao trùm thẻ cũ thì thẻ cũ biến mất', () => {
  let state = createInitialSseStreamState();
  state = applySseEvent(state, 'plan_proposal', { proposal_id: 'a' });
  state = applySseEvent(state, 'plan_proposal', { proposal_id: 'b' });
  state = applySseEvent(state, 'plan_proposal', { proposal_id: 'c', superseded_proposal_ids: ['a'] });
  assert.deepEqual(state.planProposals.map((p) => p.proposal_id), ['b', 'c']);
});

test('action giữ label, observation giữ summary và tên công cụ cho khung bước tra cứu', () => {
  let state = createInitialSseStreamState();
  state = applySseEvent(state, 'action', {
    step: 1, tool: 'check_weather_risk', params: { location: 'Hà Nội' }, label: 'Xem dự báo thời tiết ở Hà Nội',
  });
  state = applySseEvent(state, 'observation', {
    step: 1, tool: 'check_weather_risk', summary: '3 ngày tới ở Hà Nội khô ráo', result: { is_rain: false },
  });
  assert.equal(state.traceSteps[0].label, 'Xem dự báo thời tiết ở Hà Nội');
  assert.equal(state.traceSteps[1].summary, '3 ngày tới ở Hà Nội khô ráo');
  assert.equal(state.traceSteps[1].tool, 'check_weather_risk');
  assert.deepEqual(state.traceSteps[1].observation, { is_rain: false });
});

test('TASK-71: final_answer mang theo quyết định hỏi chuyên gia; bản agent cũ không gửi thì là null', () => {
  const review = { eligible: true, suggested: true, reasons: [{ code: 'NO_SOURCES', text: 'x' }] };
  const withReview = applySseEvent(createInitialSseStreamState(), 'final_answer', { answer: 'a', expert_review: review });
  assert.deepEqual(withReview.expertReview, review);
  const without = applySseEvent(createInitialSseStreamState(), 'final_answer', { answer: 'a' });
  assert.equal(without.expertReview, null);
});

test('answer_reset final_sync: giữ chữ đang đọc, thay một lần khi có final_answer', () => {
  let state = createInitialSseStreamState();
  state = applySseEvent(state, 'delta', { token: 'Bạn cắt lá bệnh.' });
  state = applySseEvent(state, 'answer_reset', { step: 2, reason: 'final_sync' });
  state = applySseEvent(state, 'delta', { token: 'Bạn cắt lá ' });
  assert.equal(state.accumulatedContent, 'Bạn cắt lá bệnh.');
  state = applySseEvent(state, 'final_answer', { answer: 'Bạn cắt lá bệnh.\n\n⛔ Cảnh báo' });
  assert.equal(state.accumulatedContent, 'Bạn cắt lá bệnh.\n\n⛔ Cảnh báo');
  assert.equal(state.replayContent, null);
});
