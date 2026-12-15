import { EXPERT_SEEN_EVENT, lastSeenKey } from './expertReplies';

function readLastSeen(userId: string): string | null {
  try {
    return localStorage.getItem(lastSeenKey(userId));
  } catch {
    return null;
  }
}

/** Đánh dấu đã xem mọi phản hồi hiện có (gọi khi mở trang Lịch sử khám). */
export function markExpertRepliesSeen(userId: string | null | undefined): void {
  if (!userId) return;
  try {
    localStorage.setItem(lastSeenKey(userId), new Date().toISOString());
  } catch {
    // Trình duyệt chặn localStorage: chỉ mất huy hiệu, không lỗi
  }
  window.dispatchEvent(new Event(EXPERT_SEEN_EVENT));
}

export function getExpertRepliesLastSeen(userId: string | null | undefined): string | null {
  return userId ? readLastSeen(userId) : null;
}
