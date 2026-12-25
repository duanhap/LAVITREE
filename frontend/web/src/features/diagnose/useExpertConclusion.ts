import { useEffect, useRef } from 'react';
import apiClient from '@/lib/api-client';
import { THREADS_CHANGED_EVENT } from '@/features/expert/useUnreadThreads';
import { hasNewConclusion } from './expertVerdict';
import type { DiagnoseResponse } from './types';

const POLL_MS = 20_000;

/**
 * Trang đang mở một ca đã gửi chuyên gia: tự hỏi lại máy chủ, có kết luận mới (hoặc chuyên gia sửa kết luận) thì báo.
 * Chỉ báo khi mốc kết luận đổi, để ảnh và nội dung đang xem không bị tải lại mỗi lượt. `diagnosisId` = null là không theo dõi.
 */
export function useExpertConclusion(
  diagnosisId: string | null,
  reviewedAt: string | null | undefined,
  onConcluded: (data: DiagnoseResponse) => void
): void {
  const callback = useRef(onConcluded);
  callback.current = onConcluded;

  useEffect(() => {
    if (!diagnosisId) return;
    let alive = true;
    const check = async () => {
      try {
        const { data } = await apiClient.get<DiagnoseResponse>(`/diagnose/history/${encodeURIComponent(diagnosisId)}`);
        if (alive && hasNewConclusion(data, reviewedAt)) {
          alive = false;
          callback.current(data);
        }
      } catch {
        // Hỏi lại ở lượt sau; người dùng vẫn xem được nội dung đang có
      }
    };
    const load = () => void check();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') load();
    }, POLL_MS);
    window.addEventListener('focus', load);
    window.addEventListener(THREADS_CHANGED_EVENT, load);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', load);
      window.removeEventListener(THREADS_CHANGED_EVENT, load);
    };
  }, [diagnosisId, reviewedAt]);
}
