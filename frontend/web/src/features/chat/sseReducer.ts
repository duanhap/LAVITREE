import type {
  Citation,
  DraftOrder,
  ReferenceImage,
  SuggestedProduct,
  TraceStep,
} from './types';

export interface SseStreamState {
  conversationId: string | null;
  accumulatedContent: string;
  traceSteps: TraceStep[];
  receivedFinal: boolean;
  citations?: Citation[];
  referenceImages: ReferenceImage[];
  suggestedProducts: SuggestedProduct[];
  guardrailTriggered: string | null;
  isOfflineFallback: boolean;
  draftOrder: DraftOrder | null;
  totalLatencyMs?: number;
  traceId?: string;
}

export function createInitialSseStreamState(): SseStreamState {
  return {
    conversationId: null,
    accumulatedContent: '',
    traceSteps: [],
    receivedFinal: false,
    citations: undefined,
    referenceImages: [],
    suggestedProducts: [],
    guardrailTriggered: null,
    isOfflineFallback: false,
    draftOrder: null,
    totalLatencyMs: undefined,
    traceId: undefined,
  };
}

/**
 * Reducer thuần xử lý một sự kiện SSE từ `POST /api/v1/agent/chat` (TASK-41 mục 2.3 & 2.4).
 * Hỗ trợ `answer_reset` để xóa bong bóng trả lời đang stream dở khi Gemini chuyển sang gọi tool
 * hoặc rơi về nhánh dự phòng Offline IPM, và luôn coi `final_answer.answer` là nguồn sự thật cuối.
 */
export function applySseEvent(
  state: SseStreamState,
  eventName: string,
  data: Record<string, unknown>
): SseStreamState {
  switch (eventName) {
    case 'trace_start':
      return {
        ...state,
        conversationId:
          typeof data.conversation_id === 'string' && data.conversation_id
            ? data.conversation_id
            : state.conversationId,
      };

    case 'thought':
      return {
        ...state,
        traceSteps: [
          ...state.traceSteps,
          {
            step: typeof data.step === 'number' ? data.step : state.traceSteps.length + 1,
            type: 'thought',
            thought: typeof data.thought === 'string' ? data.thought : undefined,
          },
        ],
      };

    case 'action':
      return {
        ...state,
        traceSteps: [
          ...state.traceSteps,
          {
            step: typeof data.step === 'number' ? data.step : state.traceSteps.length + 1,
            type: 'action',
            tool: typeof data.tool === 'string' ? data.tool : undefined,
            params: (data.params as Record<string, unknown> | undefined) ?? undefined,
          },
        ],
      };

    case 'observation':
      return {
        ...state,
        traceSteps: [
          ...state.traceSteps,
          {
            step: typeof data.step === 'number' ? data.step : state.traceSteps.length + 1,
            type: 'observation',
            // api-contracts.md Mục 4.1 và agent-service gửi kết quả công cụ ở khóa "result"
            observation: data.result ?? data.observation,
          },
        ],
      };

    case 'delta':
      if (typeof data.token === 'string' && data.token.length > 0) {
        return {
          ...state,
          accumulatedContent: state.accumulatedContent + data.token,
        };
      }
      return state;

    case 'answer_reset':
      return {
        ...state,
        accumulatedContent: '',
      };

    case 'final_answer':
      return {
        ...state,
        accumulatedContent:
          typeof data.answer === 'string' && data.answer.length > 0
            ? data.answer
            : state.accumulatedContent,
        receivedFinal: true,
        citations: data.citations as Citation[] | undefined,
        referenceImages: (data.reference_images as ReferenceImage[] | undefined) || [],
        suggestedProducts: (data.suggested_products as SuggestedProduct[] | undefined) || [],
        guardrailTriggered: data.guardrail_triggered ? String(data.guardrail_triggered) : null,
        isOfflineFallback: Boolean(data.is_offline_fallback),
        draftOrder: (data.draft_order as DraftOrder | null | undefined) || null,
        totalLatencyMs: typeof data.total_latency_ms === 'number' ? data.total_latency_ms : state.totalLatencyMs,
        traceId: data.trace_id ? String(data.trace_id) : state.traceId,
      };

    default:
      return state;
  }
}
