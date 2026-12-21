/**
 * Chấm trạng thái của Lavi theo sức khỏe thật (UAT 20/12 bác Năm lỗi 1: Lavi trả 502 mà chấm vẫn xanh).
 * Thuần, không gọi mạng, để test được.
 */
export type LaviStatus = 'checking' | 'online' | 'slow' | 'offline';

export function laviStatusFromHealth(httpOk: boolean, body: unknown): LaviStatus {
  if (!httpOk || !body || typeof body !== 'object') return 'offline';
  const status = (body as { status?: unknown }).status;
  if (status === 'ok') return 'online';
  if (status === 'degraded') return 'slow';
  return 'offline';
}

export const LAVI_STATUS_TEXT: Record<LaviStatus, string> = {
  checking: 'Đang kiểm tra Lavi',
  online: 'Lavi đang sẵn sàng',
  slow: 'Lavi đang chạy chưa đủ, câu trả lời có thể thiếu nguồn',
  offline: 'Lavi đang tạm nghỉ, bạn thử lại sau ít phút',
};

export const LAVI_STATUS_DOT: Record<LaviStatus, string> = {
  checking: 'bg-muted-foreground/40',
  online: 'bg-emerald-500',
  slow: 'bg-amber-500',
  offline: 'bg-muted-foreground',
};
