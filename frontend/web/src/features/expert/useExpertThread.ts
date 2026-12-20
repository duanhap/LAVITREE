import { useCallback, useEffect, useRef, useState } from 'react';
import { getErrorMessage } from '@/lib/api-client';
import { mergeMessages, unreadFromOther, type ThreadMessage, type ThreadPage } from './thread';
import {
  fetchThreadByCase,
  fetchThreadMessages,
  markThreadRead,
  sendThreadConclusion,
  sendThreadMessage,
  type ThreadCase,
} from './threadApi';
import { THREADS_CHANGED_EVENT } from './useUnreadThreads';

const POLL_MS = 15_000;

/** Tải, gửi và đánh dấu đã đọc cho cuộc trao đổi của một ca. Hỏi tin mới mỗi 15 giây khi tab đang mở. */
export function useExpertThread(target: ThreadCase, visible: boolean) {
  const diagnosisId = 'diagnosisId' in target ? target.diagnosisId : null;
  const approvalId = 'approvalId' in target ? target.approvalId : null;
  const [page, setPage] = useState<ThreadPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const current = useRef<ThreadPage | null>(null);
  const caseKey = useRef('');
  current.current = page;

  const load = useCallback(async () => {
    const key = `${diagnosisId}|${approvalId}`;
    caseKey.current = key;
    setError(null);
    try {
      const data = await fetchThreadByCase(diagnosisId ? { diagnosisId } : { approvalId: approvalId as string });
      if (caseKey.current === key) setPage(data);
    } catch (err) {
      if (caseKey.current === key) setError(getErrorMessage(err));
    }
  }, [diagnosisId, approvalId]);

  useEffect(() => {
    setPage(null);
    void load();
    return () => {
      caseKey.current = '';
    };
  }, [load]);

  const apply = useCallback((threadId: string, status: ThreadPage['status'], messages: ThreadMessage[], quoted: ThreadMessage[] = []) => {
    setPage((prev) =>
      prev && prev.id === threadId
        ? { ...prev, status, messages: mergeMessages(prev.messages, messages), quoted: mergeMessages(prev.quoted ?? [], quoted) }
        : prev
    );
  }, []);

  /** Lấy mọi tin sau mốc, kể cả dòng "mở lại ca" và tin hai bên gửi cùng lúc. */
  const pullAfter = useCallback(
    async (threadId: string, afterId: number) => {
      try {
        const fresh = await fetchThreadMessages(threadId, { after: afterId, limit: 50 });
        apply(threadId, fresh.status, fresh.messages, fresh.quoted);
      } catch {
        // Lỗi mạng: lượt hỏi sau thử lại
      }
    },
    [apply]
  );

  useEffect(() => {
    const tick = () => {
      const now = current.current;
      if (now && document.visibilityState === 'visible') {
        void pullAfter(now.id, now.messages[now.messages.length - 1]?.id ?? 0);
      }
    };
    const timer = window.setInterval(tick, POLL_MS);
    window.addEventListener('focus', tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', tick);
    };
  }, [pullAfter]);

  const lastId = page?.messages[page.messages.length - 1]?.id;
  const unread = page ? unreadFromOther(page.messages, page.my_role, page.my_last_read_at) : 0;
  useEffect(() => {
    if (!visible || !page || !lastId || unread === 0 || document.visibilityState !== 'visible') return;
    const readAt = page.messages[page.messages.length - 1].created_at;
    const threadId = page.id;
    markThreadRead(threadId, lastId)
      .then(() => {
        setPage((prev) => (prev && prev.id === threadId ? { ...prev, my_last_read_at: readAt } : prev));
        window.dispatchEvent(new Event(THREADS_CHANGED_EVENT));
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, lastId, unread]);

  const loadOlder = useCallback(async () => {
    const now = current.current;
    if (!now || !now.messages.length) return;
    setLoadingOlder(true);
    try {
      const older = await fetchThreadMessages(now.id, { before: now.messages[0].id });
      setPage((prev) =>
        prev && prev.id === now.id
          ? { ...prev, has_more: older.has_more, messages: mergeMessages(older.messages, prev.messages), quoted: mergeMessages(prev.quoted ?? [], older.quoted ?? []) }
          : prev
      );
    } finally {
      setLoadingOlder(false);
    }
  }, []);

  const send = useCallback(
    async (body: string, clientId: string, image: File | null, conclude: boolean, replyToId: number | null = null) => {
      const now = current.current;
      if (!now) return;
      const sent = conclude ? await sendThreadConclusion(now.id, body, replyToId) : await sendThreadMessage(now.id, body, clientId, image, replyToId);
      apply(now.id, sent.status, [sent.message]);
      void pullAfter(now.id, now.messages[now.messages.length - 1]?.id ?? 0);
      window.dispatchEvent(new Event(THREADS_CHANGED_EVENT));
    },
    [apply, pullAfter]
  );

  return { page, error, loadingOlder, reload: load, loadOlder, send };
}
