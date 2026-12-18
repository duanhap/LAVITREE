import apiClient from '@/lib/api-client';
import type { ExpertRequestPreview } from '../expert/types';
import type { PlanApprovalItem, PlanApprovalStatus } from './types';

/**
 * BUG-301: Client chỉ gửi conversation_id, trace_id (bắt buộc) cùng reason_code, farmer_notes (tùy chọn).
 * Nội dung phác đồ và ngữ cảnh PHI được Core API đọc trực tiếp từ ChatSessions/ChatMessages đã lưu.
 */
export interface SubmitPlanApprovalPayload {
  conversation_id: string;
  trace_id: string;
  reason_code?: string | null;
  farmer_notes?: string | null;
}

export interface ReviewPlanApprovalPayload {
  /** Đã xác nhận nhận lại ca đang do chuyên gia khác giữ. */
  take_over?: boolean;
  status: Exclude<PlanApprovalStatus, 'PENDING'>;
  reviewer_notes?: string | null;
  revised_answer?: string | null;
}

/** TASK-71: đúng những gì sẽ gửi cho chuyên gia, do máy chủ dựng. Chưa lưu gì. */
export async function fetchPlanApprovalPreview(
  conversationId: string,
  traceId: string
): Promise<ExpertRequestPreview> {
  const res = await apiClient.get<ExpertRequestPreview>('/plan-approvals/preview', {
    params: { conversation_id: conversationId, trace_id: traceId },
  });
  return res.data;
}

export async function submitPlanApproval(
  payload: SubmitPlanApprovalPayload
): Promise<PlanApprovalItem> {
  const res = await apiClient.post<PlanApprovalItem>('/plan-approvals', payload);
  return res.data;
}

export async function fetchMyPlanApprovals(
  conversationId?: string | null
): Promise<PlanApprovalItem[]> {
  const res = await apiClient.get<{ total: number; items: PlanApprovalItem[] }>(
    '/plan-approvals/my',
    { params: conversationId ? { conversationId } : undefined }
  );
  return res.data?.items || [];
}

export async function fetchAdminPlanApprovals(
  status?: string,
  id?: string
): Promise<{ total: number; pending_count: number; items: PlanApprovalItem[] }> {
  const res = await apiClient.get<{
    total: number;
    pending_count: number;
    items: PlanApprovalItem[];
  }>('/plan-approvals/admin', {
    params: { status: status && status !== 'ALL' ? status : undefined, id },
  });
  return res.data;
}

export async function reviewPlanApproval(
  id: string,
  payload: ReviewPlanApprovalPayload
): Promise<PlanApprovalItem> {
  const res = await apiClient.patch<PlanApprovalItem>(
    `/plan-approvals/${encodeURIComponent(id)}/review`,
    payload
  );
  return res.data;
}
