import { useCallback, useEffect, useMemo, useState } from 'react';
import apiClient from '@/lib/api-client';
import { useAuth } from '@/context/AuthContext';
import { EXPERT_SEEN_EVENT, isNewExpertReply } from '@/features/diagnose/expertReplies';
import { getExpertRepliesLastSeen } from '@/features/diagnose/expertReplySeen';
import {
  buildConsultations,
  chatReplyMark,
  chatSeenKey,
  type Consultation,
  type ConsultationApprovalRow,
  type ConsultationHistoryRow,
} from './consultations';

const POLL_MS = 3 * 60 * 1000;
const MAX_SEEN_MARKS = 200;

function readChatSeen(userId: string): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(chatSeenKey(userId)) || '[]');
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

/** Nông dân đã nhìn thấy phản hồi của phiếu này trong khung chat. */
export function markChatReplySeen(userId: string | null | undefined, row: { id: string; reviewed_at?: string | null }): void {
  if (!userId || !row.reviewed_at) return;
  const mark = chatReplyMark(row);
  const seen = readChatSeen(userId);
  if (seen.includes(mark)) return;
  try {
    localStorage.setItem(chatSeenKey(userId), JSON.stringify([...seen, mark].slice(-MAX_SEEN_MARKS)));
  } catch {
    // Trình duyệt chặn localStorage: chỉ mất số đếm, không lỗi
  }
  window.dispatchEvent(new Event(EXPERT_SEEN_EVENT));
}

export interface ExpertInbox {
  items: Consultation[];
  newCount: number;
  newDiagnosisCount: number;
  loading: boolean;
  failed: boolean;
  refresh: () => Promise<void>;
}

/** Mọi ca đã gửi chuyên gia (ca khám ảnh và câu trong chat), kèm số phản hồi mới. Tải lại mỗi 3 phút và khi quay lại tab. */
export function useExpertInbox(): ExpertInbox {
  const { user, isAuthenticated } = useAuth();
  const userId = isAuthenticated ? user?.id ?? null : null;
  const [history, setHistory] = useState<ConsultationHistoryRow[]>([]);
  const [approvals, setApprovals] = useState<ConsultationApprovalRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [seenVersion, setSeenVersion] = useState(0);

  const refresh = useCallback(async () => {
    if (!userId) return;
    // Hai nguồn độc lập: một bên lỗi thì vẫn hiện bên kia
    const [h, a] = await Promise.allSettled([
      apiClient.get<{ items: ConsultationHistoryRow[] }>('/diagnose/history?page=1&pageSize=50'),
      apiClient.get<{ items: ConsultationApprovalRow[] }>('/plan-approvals/my', { params: { limit: 50 } }),
    ]);
    if (h.status === 'fulfilled') setHistory(h.value.data?.items ?? []);
    if (a.status === 'fulfilled') setApprovals(a.value.data?.items ?? []);
    setFailed(h.status === 'rejected' && a.status === 'rejected');
    setLoading(false);
  }, [userId]);

  useEffect(() => {
    setHistory([]);
    setApprovals([]);
    if (!userId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, POLL_MS);
    const onFocus = () => void refresh();
    const onSeen = () => setSeenVersion((v) => v + 1);
    window.addEventListener('focus', onFocus);
    window.addEventListener(EXPERT_SEEN_EVENT, onSeen);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener(EXPERT_SEEN_EVENT, onSeen);
    };
  }, [userId, refresh]);

  const items = useMemo(
    () => {
      if (!userId) return [];
      const lastSeen = getExpertRepliesLastSeen(userId);
      return buildConsultations(history, approvals, (h) => isNewExpertReply(h, lastSeen), new Set(readChatSeen(userId)));
    },
    // seenVersion: mốc đã xem nằm ở localStorage nên phải tính lại khi có sự kiện
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [userId, history, approvals, seenVersion]
  );

  const fresh = items.filter((i) => i.isNew);
  return {
    items,
    newCount: fresh.length,
    newDiagnosisCount: fresh.filter((i) => i.kind === 'diagnosis').length,
    loading,
    failed,
    refresh,
  };
}
