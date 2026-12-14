import { useCallback, useEffect, useState } from 'react';
import apiClient from '@/lib/api-client';
import { useAuth } from '@/context/AuthContext';
import { EXPERT_SEEN_EVENT, countNewExpertReplies, lastSeenKey, type ReviewedItem } from './expertReplies';

const POLL_MS = 3 * 60 * 1000;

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

/** Số ca có phản hồi mới của chuyên gia; tải lại mỗi 3 phút và khi quay lại tab. */
export function useExpertReplyBadge(): number {
  const { user, isAuthenticated } = useAuth();
  const userId = isAuthenticated ? user?.id ?? null : null;
  const [items, setItems] = useState<ReviewedItem[]>([]);
  const [lastSeen, setLastSeen] = useState<string | null>(() => (userId ? readLastSeen(userId) : null));

  const refresh = useCallback(async () => {
    if (!userId) return;
    try {
      const res = await apiClient.get<{ items: ReviewedItem[] }>('/diagnose/history?page=1&pageSize=50');
      setItems(res.data?.items ?? []);
    } catch {
      // Huy hiệu là phụ: lỗi mạng thì để nguyên
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) {
      setItems([]);
      return;
    }
    setLastSeen(readLastSeen(userId));
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, POLL_MS);
    const onFocus = () => void refresh();
    const onSeen = () => setLastSeen(readLastSeen(userId));
    window.addEventListener('focus', onFocus);
    window.addEventListener(EXPERT_SEEN_EVENT, onSeen);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener(EXPERT_SEEN_EVENT, onSeen);
    };
  }, [userId, refresh]);

  return userId ? countNewExpertReplies(items, lastSeen) : 0;
}
