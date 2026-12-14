/**
 * loi-code 06 (bản tối thiểu): báo trong ứng dụng khi chuyên gia đã trả lời ca khám.
 * Không cần thêm API: lịch sử khám đã có expert_reviewed_at. Mốc "đã xem" lưu ở máy theo từng tài khoản.
 */
export interface ReviewedItem {
  expert_reviewed_at?: string | null;
  expert_notes?: string | null;
}

export const EXPERT_SEEN_EVENT = 'lavitree:expert-replies-seen';

export function lastSeenKey(userId: string): string {
  return `lavitree_expert_seen_${userId}`;
}

/** Số ca có phản hồi của chuyên gia mới hơn lần xem trước (chưa xem lần nào thì tính mọi phản hồi). */
export function countNewExpertReplies(items: ReadonlyArray<ReviewedItem>, lastSeenIso: string | null | undefined): number {
  const seen = lastSeenIso ? Date.parse(lastSeenIso) : Number.NEGATIVE_INFINITY;
  return items.filter((it) => {
    if (!it.expert_reviewed_at || !(it.expert_notes ?? '').trim()) return false;
    const t = Date.parse(it.expert_reviewed_at);
    return !Number.isNaN(t) && t > seen;
  }).length;
}

export function isNewExpertReply(item: ReviewedItem, lastSeenIso: string | null | undefined): boolean {
  return countNewExpertReplies([item], lastSeenIso) === 1;
}

/** Nhãn ngắn cho huy hiệu: 1–9, quá 9 thì "9+". */
export function badgeText(count: number): string | null {
  if (count <= 0) return null;
  return count > 9 ? '9+' : String(count);
}
