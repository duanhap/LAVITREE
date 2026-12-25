import type {
  Citation,
  DraftOrder,
  PlanQuestion,
  ReferenceImage,
  SuggestedProduct,
  TraceStep,
} from './types';
import type { PlanProposalEvent, PlanUpdateEvent } from '../carePlans/types';
import type { ExpertReviewInfo } from '../expert/types';

export interface SseStreamState {
  conversationId: string | null;
  accumulatedContent: string;
  /** Khác null: máy chủ đang phát lại bản cuối; giữ chữ cũ trên màn hình tới khi final_answer thay một lần */
  replayContent: string | null;
  traceSteps: TraceStep[];
  receivedFinal: boolean;
  citations?: Citation[];
  referenceImages: ReferenceImage[];
  suggestedProducts: SuggestedProduct[];
  followUpQuestions: string[];
  planQuestions: PlanQuestion[];
  planUpdates: PlanUpdateEvent[];
  planProposals: PlanProposalEvent[];
  guardrailTriggered: string | null;
  isOfflineFallback: boolean;
  draftOrder: DraftOrder | null;
  totalLatencyMs?: number;
  traceId?: string;
  expertReview?: ExpertReviewInfo | null;
  /** Sự kiện SSE "error" (ví dụ hết hạn mức giữa chừng): mã và câu báo của máy chủ */
  errorCode?: string | null;
  errorMessage?: string | null;
}

export function createInitialSseStreamState(): SseStreamState {
  return {
    conversationId: null,
    accumulatedContent: '',
    replayContent: null,
    traceSteps: [],
    receivedFinal: false,
    citations: undefined,
    referenceImages: [],
    suggestedProducts: [],
    followUpQuestions: [],
    planQuestions: [],
    planUpdates: [],
    planProposals: [],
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
            label: typeof data.label === 'string' ? data.label : undefined,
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
            tool: typeof data.tool === 'string' ? data.tool : undefined,
            summary: typeof data.summary === 'string' ? data.summary : undefined,
          },
        ],
      };

    case 'delta':
      if (typeof data.token === 'string' && data.token.length > 0) {
        if (state.replayContent !== null) {
          return { ...state, replayContent: state.replayContent + data.token };
        }
        return {
          ...state,
          accumulatedContent: state.accumulatedContent + data.token,
        };
      }
      return state;

    case 'answer_reset':
      // final_sync: câu trả lời đã viết xong, chỉ thay bằng bản đã kiểm lần cuối. Xóa rồi hiện lại làm chữ "nhảy".
      if (data.reason === 'final_sync' && state.accumulatedContent) {
        return { ...state, replayContent: '' };
      }
      return {
        ...state,
        accumulatedContent: '',
        replayContent: null,
      };

    case 'plan_update': {
      const planId = typeof data.plan_id === 'string' ? data.plan_id : '';
      if (!planId) return state;
      const item: PlanUpdateEvent = {
        plan_id: planId,
        plan_title: typeof data.plan_title === 'string' ? data.plan_title : '',
        revision_ids: Array.isArray(data.revision_ids)
          ? data.revision_ids.map((v) => String(v))
          : [],
        summary: typeof data.summary === 'string' ? data.summary : '',
        idempotent_replay: Boolean(data.idempotent_replay),
      };
      const key = `${item.plan_id}:${item.revision_ids.join(',')}`;
      const exists = state.planUpdates.some(
        (u) => `${u.plan_id}:${u.revision_ids.join(',')}` === key
      );
      return exists ? state : { ...state, planUpdates: [...state.planUpdates, item] };
    }

    case 'plan_proposal': {
      const proposalId = typeof data.proposal_id === 'string' ? data.proposal_id : '';
      if (!proposalId) return state;
      const item: PlanProposalEvent = {
        proposal_id: proposalId,
        care_plan_id: typeof data.care_plan_id === 'string' ? data.care_plan_id : null,
        care_plan_title: typeof data.care_plan_title === 'string' ? data.care_plan_title : null,
        summary: typeof data.summary === 'string' ? data.summary : '',
        operations: Array.isArray(data.operations)
          ? (data.operations as PlanProposalEvent['operations'])
          : [],
        expires_at: typeof data.expires_at === 'string' ? data.expires_at : null,
        preview_last_safe_spray_date:
          typeof data.preview_last_safe_spray_date === 'string'
            ? data.preview_last_safe_spray_date
            : null,
        idempotent_replay: Boolean(data.idempotent_replay),
        superseded_proposal_ids: Array.isArray(data.superseded_proposal_ids) ? data.superseded_proposal_ids.map(String) : [],
      };
      const exists = state.planProposals.some((p) => p.proposal_id === item.proposal_id);
      if (exists) return state;
      // Thẻ mới bao trùm thẻ cũ: bỏ thẻ cũ để người dùng không phải đoán bấm thẻ nào
      const replaced = new Set(item.superseded_proposal_ids);
      return { ...state, planProposals: [...state.planProposals.filter((p) => !replaced.has(p.proposal_id)), item] };
    }

    case 'final_answer':
      return {
        ...state,
        accumulatedContent:
          typeof data.answer === 'string' && data.answer.length > 0
            ? data.answer
            : state.replayContent || state.accumulatedContent,
        replayContent: null,
        receivedFinal: true,
        citations: data.citations as Citation[] | undefined,
        referenceImages: (data.reference_images as ReferenceImage[] | undefined) || [],
        suggestedProducts: (data.suggested_products as SuggestedProduct[] | undefined) || [],
        followUpQuestions: Array.isArray(data.follow_up_questions) ? (data.follow_up_questions as string[]) : [],
        planQuestions: Array.isArray(data.plan_questions) ? (data.plan_questions as PlanQuestion[]) : [],
        planUpdates:
          Array.isArray(data.plan_updates) && data.plan_updates.length > 0
            ? (data.plan_updates as PlanUpdateEvent[])
            : state.planUpdates,
        planProposals:
          Array.isArray(data.plan_proposals) && data.plan_proposals.length > 0
            ? (data.plan_proposals as PlanProposalEvent[])
            : state.planProposals,
        guardrailTriggered: data.guardrail_triggered ? String(data.guardrail_triggered) : null,
        isOfflineFallback: Boolean(data.is_offline_fallback),
        draftOrder: (data.draft_order as DraftOrder | null | undefined) || null,
        totalLatencyMs: typeof data.total_latency_ms === 'number' ? data.total_latency_ms : state.totalLatencyMs,
        traceId: data.trace_id ? String(data.trace_id) : state.traceId,
        expertReview: (data.expert_review as ExpertReviewInfo | null | undefined) ?? null,
      };

    case 'error':
      return {
        ...state,
        errorCode: typeof data.code === 'string' ? data.code : state.errorCode ?? null,
        errorMessage:
          typeof data.message === 'string'
            ? data.message
            : typeof data.detail === 'string'
              ? data.detail
              : state.errorMessage ?? null,
      };

    default:
      return state;
  }
}
