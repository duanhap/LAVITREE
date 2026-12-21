import { useCallback, useEffect, useRef, useState } from 'react';
import { THREADS_CHANGED_EVENT } from './useUnreadThreads';

// Danh sách nông dân: 10 giây (trước 60 giây, tin mới của người khác hiện rất muộn)
const POLL_MS = 10_000;

/** Danh sách ca có phân trang, tự tải lại mỗi phút, khi quay lại tab và khi vừa đọc hoặc gửi tin. */
export function useThreadList<T extends { total: number; page_size: number }>(load: (page: number) => Promise<T>) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const latest = useRef(0);

  // Đổi bộ lọc thì quay về trang đầu
  const loader = useRef(load);
  useEffect(() => {
    if (loader.current === load) return;
    loader.current = load;
    setPage(1);
  }, [load]);

  const refresh = useCallback(async () => {
    const call = ++latest.current;
    try {
      const next = await load(page);
      if (call !== latest.current) return;
      setData(next);
      setFailed(false);
    } catch {
      if (call === latest.current) setFailed(true);
    }
  }, [load, page]);

  useEffect(() => {
    void refresh();
    const tick = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    const timer = window.setInterval(tick, POLL_MS);
    window.addEventListener('focus', tick);
    window.addEventListener(THREADS_CHANGED_EVENT, tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', tick);
      window.removeEventListener(THREADS_CHANGED_EVENT, tick);
    };
  }, [refresh]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;
  return { data, failed, page, pages, setPage, refresh };
}
