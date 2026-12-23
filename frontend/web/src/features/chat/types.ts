/**
 * Types cho phân hệ Chat Trợ lý AI Cây trồng Lavi (Streaming SSE & ReAct Loop)
 * Khớp 100% với api-contracts.md Mục 4.1
 */

import { ResultStatusType } from '../diagnose/status';
import type { PlanProposalEvent, PlanUpdateEvent } from '../carePlans/types';
import type { ExpertContext, ExpertReviewInfo } from '../expert/types';

export interface Citation {
  source_title: string;
  organization: string;
  source_url: string;
  excerpt: string;
  is_verbatim: boolean;
}

export interface TraceStep {
  step: number;
  type: 'thought' | 'action' | 'observation';
  thought?: string;
  tool?: string;
  params?: Record<string, any>;
  observation?: any;
  /** Dòng hành động bằng lời thường do agent dựng ("Xem dự báo thời tiết ở Hà Nội") */
  label?: string;
  /** Câu tóm tắt kết quả do agent dựng ("3 ngày tới có mưa…"), đã qua chốt chặn tên thuốc / liều */
  summary?: string;
}

export interface DraftOrderItem {
  product_id: number;
  product_name?: string;
  quantity: number;
}

export interface DraftOrder {
  items: DraftOrderItem[];
  reason?: string;
}

export interface ReferenceImage {
  image_url: string;
  caption: string;
  plant_part?: string;
  credit?: string;
  license_note?: string;
  source_url?: string;
}

export interface SuggestedProduct {
  product_id: number;
  product_name: string;
  active_ingredient?: string;
  image_url?: string;
  phi_days?: number | null;
  rain_resistant?: boolean;
  availability?: string;
}

export interface ImageDiagnosisInfo {
  status: ResultStatusType;
  disease_name: string;
  plant_name: string;
  class_code: string;
  confidence: number;
  warning?: string | null;
  diagnosis_id?: string | null;
  /** Ảnh gốc và ảnh tô màu. Khách nhận dạng data:, chỉ giữ trong phiên trang, không ghi vào localStorage. */
  original_image_url?: string | null;
  gradcam_image_url?: string | null;
}

export interface ImageContextTop {
  class_code: string;
  disease_name: string;
  confidence: number;
}

export interface ImageContext {
  class_code: string;
  disease_name: string;
  plant_name: string;
  confidence: number;
  is_uncertain: boolean;
  confusion_group?: string | null;
  top3: ImageContextTop[];
  /** Cây máy tự nhận ra khi khác cây người dùng nói ("lá dâu tây" mà ảnh giống lá nho). */
  auto_plant_name?: string | null;
  /** TASK-71: để hồ sơ gửi chuyên gia kèm đúng ca khám ảnh */
  diagnosis_id?: string | null;
}

export type ChatAttachmentKind = 'plan' | 'step' | 'disease';

export interface ChatContextAttachment {
  id: string;
  kind: ChatAttachmentKind;
  label: string;
  note?: string | null;
  /** Tên cây của kế hoạch hoặc của bệnh, để báo khi gắn hai thứ khác cây */
  plant?: string | null;
  plan_id?: string | null;
  step_id?: string | null;
  disease_code?: string | null;
  harvest_days_left?: number | null;
}

export interface PlanQuestion {
  key: string;
  header: string;
  question: string;
  /** Ô tự nhập kèm theo: chữ, ngày, hoặc không có */
  other: 'text' | 'date' | null;
  options: { label: string; value: string; note: string }[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  attachments?: ChatContextAttachment[];
  trace_id?: string;
  conversation_id?: string;
  traceSteps?: TraceStep[];
  citations?: Citation[];
  draft_order?: DraftOrder | null;
  reference_images?: ReferenceImage[];
  suggested_products?: SuggestedProduct[];
  /** 4 câu hỏi gợi ý dưới câu trả lời; tin cũ không có trường này thì không hiện gì */
  follow_up_questions?: string[];
  /** Lavi hỏi trước khi soạn kế hoạch: web hỏi lần lượt từng câu; tin cũ không có trường này */
  plan_questions?: PlanQuestion[];
  plan_updates?: PlanUpdateEvent[];
  plan_proposals?: PlanProposalEvent[];
  image_status?: 'uploading' | 'done' | 'not_stored' | 'error';
  image_diagnosis?: ImageDiagnosisInfo;
  guardrail_triggered?: string | null; // Mã chốt chặn, ví dụ HARVEST_BEFORE_PHI_VIOLATION
  is_offline_fallback?: boolean;
  total_latency_ms?: number;
  timestamp: string;
  isStreaming?: boolean;
  image_url?: string;
  /** loi-code 15/08: tin này là thông báo hết hạn mức; needsLogin thì hiện nút Đăng nhập */
  quota_notice?: { kind: 'guest-daily' | 'user-daily' | 'rate'; needsLogin: boolean };
  /** true khi đã nhận sự kiện final_answer (câu trả lời hoàn tất, không phải tin báo lỗi) */
  receivedFinal?: boolean;
  /** TASK-71: câu này có gửi chuyên gia được không, Lavi có đề nghị không */
  expert_review?: ExpertReviewInfo | null;
}

export interface ChatContextParams {
  location: string;
  harvest_days_left: number | null;
  current_disease_code: string | null;
}

export type PlanApprovalStatus = 'PENDING' | 'APPROVED' | 'MODIFIED' | 'REJECTED';

export interface PlanApprovalAuditEntry {
  action: string;
  actor_name: string;
  actor_role: string;
  note?: string | null;
  at: string;
}

export interface PlanApprovalItem {
  id: string;
  user_id: string;
  farmer_name?: string | null;
  farmer_phone?: string | null;
  conversation_id: string;
  trace_id?: string | null;
  disease_code?: string | null;
  disease_name_vi?: string | null;
  harvest_days_left?: number | null;
  location?: string | null;
  user_question: string;
  draft_answer: string;
  farmer_notes?: string | null;
  status: PlanApprovalStatus;
  reviewer_notes?: string | null;
  revised_answer?: string | null;
  reviewed_by_name?: string | null;
  reviewed_at?: string | null;
  /** Bản chụp ngữ cảnh lúc gửi; chỉ trả cho quản trị, phiếu cũ không có */
  context?: ExpertContext | null;
  /** Tóm tắt cuộc trao đổi; latest_conclusion chỉ có khi chuyên gia đã kết luận lại */
  thread?: {
    status: 'WAITING' | 'DISCUSSING' | 'CLOSED';
    unread: number;
    latest_conclusion?: { body: string; by: string; at: string } | null;
  } | null;
  audit_log: PlanApprovalAuditEntry[];
  created_at: string;
  updated_at: string;
}

export interface FarmerProfile {
  default_location: string | null;
  primary_crops: string[];
  is_vietgap: boolean;
  is_organic: boolean;
  farm_notes: string | null;
  updated_at?: string | null;
}

export interface ChatSession {
  id: string; // conversation_id
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
  contextParams: ChatContextParams;
  /** true nếu phiên được nạp từ Core API PostgreSQL (TASK-14) */
  fromServer?: boolean;
  turnCount?: number;
  summary?: string | null;
  /** Thời điểm mà contextParams.harvest_days_left là đúng (mặc định: updatedAt) */
  harvestAsOf?: string;
  /** ID Kế hoạch chăm vườn đang gắn riêng cho cuộc trò chuyện này (TASK-38) */
  activePlanId?: string | null;
}
