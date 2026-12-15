import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { fetchExpertThreads, fetchUnreadThreadCount } from './threadApi';

const POLL_MS = 60_000;
/** Phát ra khi vừa đọc hoặc gửi tin, để số đỏ đổi ngay không chờ lượt tải sau. */
export const THREADS_CHANGED_EVENT = 'lavitree:expert-threads-changed';

/** Số ca có tin mới. Tải lại mỗi phút khi tab đang mở, khi quay lại tab và khi vừa đọc xong. */
export function useUnreadThreads(view: 'farmer' | 'expert' = 'farmer'): number {
  const { user, isAuthenticated } = useAuth();
  const userId = isAuthenticated ? user?.id ?? null : null;
  const [count, setCount] = useState(0);

  const refresh = useCallback(async () => {
    if (!userId) return;
    try {
      setCount(
        view === 'expert' ? (await fetchExpertThreads({ page_size: 1 })).unread_threads : await fetchUnreadThreadCount()
      );
    } catch {
      // Số đỏ là phụ: lỗi mạng thì giữ số cũ
    }
  }, [userId, view]);

  useEffect(() => {
    setCount(0);
    if (!userId) return;
    const load = () => void refresh();
    load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') load();
    }, POLL_MS);
    window.addEventListener('focus', load);
    window.addEventListener(THREADS_CHANGED_EVENT, load);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', load);
      window.removeEventListener(THREADS_CHANGED_EVENT, load);
    };
  }, [userId, refresh]);

  return count;
}
