import apiClient from '@/lib/api-client';
import type { ThreadList, ThreadMessage, ThreadPage, ThreadStatus } from './thread';

export type ThreadCase = { diagnosisId: string } | { approvalId: string };

const BASE = '/expert-threads';

export async function fetchThreadByCase(target: ThreadCase): Promise<ThreadPage> {
  const params = 'diagnosisId' in target ? { diagnosis_id: target.diagnosisId } : { approval_id: target.approvalId };
  return (await apiClient.get<ThreadPage>(`${BASE}/by-case`, { params })).data;
}

export async function fetchThreadMessages(
  id: string,
  params: { before?: number; after?: number; limit?: number }
): Promise<ThreadPage> {
  return (await apiClient.get<ThreadPage>(`${BASE}/${id}/messages`, { params })).data;
}

export interface SentMessage {
  status: ThreadStatus;
  message: ThreadMessage;
}

export async function sendThreadMessage(
  id: string,
  body: string,
  clientId: string,
  image?: File | null
): Promise<SentMessage> {
  if (image) {
    const form = new FormData();
    form.append('image', image);
    form.append('body', body);
    form.append('client_id', clientId);
    return (await apiClient.post<SentMessage>(`${BASE}/${id}/messages/image`, form)).data;
  }
  return (await apiClient.post<SentMessage>(`${BASE}/${id}/messages`, { body, client_id: clientId })).data;
}

export async function sendThreadConclusion(id: string, body: string): Promise<SentMessage> {
  return (await apiClient.post<SentMessage>(`${BASE}/${id}/conclusion`, { body })).data;
}

export async function markThreadRead(id: string, messageId: number): Promise<void> {
  await apiClient.post(`${BASE}/${id}/read`, { message_id: messageId });
}

export async function fetchMyThreads(page = 1, pageSize = 20): Promise<ThreadList> {
  return (await apiClient.get<ThreadList>(`${BASE}/mine`, { params: { page, page_size: pageSize } })).data;
}

export async function fetchUnreadThreadCount(): Promise<number> {
  return (await apiClient.get<{ unread_threads: number }>(`${BASE}/unread-count`)).data.unread_threads;
}

export async function fetchExpertThreads(params: {
  status?: ThreadStatus;
  unread?: boolean;
  assigned?: 'me' | 'none';
  /** Tìm theo tên, SĐT nông dân, tên bệnh hoặc câu hỏi. */
  q?: string;
  page?: number;
  page_size?: number;
}): Promise<ThreadList> {
  return (await apiClient.get<ThreadList>(`${BASE}/admin`, { params })).data;
}

/** Nhận xử lý ca. force=true để nhận lại ca người khác đang giữ (đã hỏi xác nhận). */
export async function claimThread(id: string, force = false): Promise<{ assigned_expert_id: string; assigned_expert_name?: string | null }> {
  return (await apiClient.post(`${BASE}/${id}/claim`, null, { params: force ? { force: true } : undefined })).data;
}

/** Trả ca về "chưa ai nhận". */
export async function releaseThread(id: string): Promise<void> {
  await apiClient.delete(`${BASE}/${id}/claim`);
}

/** Lỗi 409 "ca đang do người khác xử lý": trả về tên người đó, còn lại null. */
export function assignedElsewhereName(err: unknown): string | null {
  const data = (err as { response?: { status?: number; data?: { code?: string; assigned_expert_name?: string } } })?.response;
  return data?.status === 409 && data.data?.code === 'ASSIGNED_TO_OTHER' ? data.data.assigned_expert_name || 'Chuyên gia khác' : null;
}
