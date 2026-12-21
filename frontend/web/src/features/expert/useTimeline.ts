import { useCallback, useEffect, useRef, useState } from 'react';
import { getErrorMessage } from '@/lib/api-client';
import { mergeMessages, type ThreadMessage, type TimelinePage } from './thread';
import { fetchTimeline, markThreadRead, sendThreadMessage } from './threadApi';
import { THREADS_CHANGED_EVENT } from './useUnreadThreads';

// Đoạn chat đang mở hỏi tin mới 3 giây một lần (chỉ khi tab đang hiện; mỗi lần chỉ lấy tin sau after_id).
// UAT 21/12: 15 giây làm hai bên thấy tin rất chậm.
const POLL_MS = 3_000;

const lastIdOf = (messages: ThreadMessage[]) => messages.reduce((max, m) => Math.max(max, m.id), 0);

/** Đoạn chat gộp mọi ca của một nông dân. farmerId = null: đoạn chat của chính mình. */
export function useTimeline(farmerId: string | null) {
  const [data, setData] = useState<TimelinePage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const current = useRef<TimelinePage | null>(null);
  const call = useRef(0);
  current.current = data;

  const reload = useCallback(async () => {
    const mine = ++call.current;
    setError(null);
    try {
      const next = await fetchTimeline(farmerId);
      if (mine === call.current) setData(next);
    } catch (err) {
      if (mine === call.current) setError(getErrorMessage(err));
    }
  }, [farmerId]);

  useEffect(() => {
    setData(null);
    void reload();
    return () => {
      call.current += 1;
    };
  }, [reload]);

  /** Lấy tin mới và tình trạng mới của mọi ca, giữ phần tin cũ đã tải. */
  const pull = useCallback(async () => {
    const now = current.current;
    if (!now) return;
    const mine = call.current;
    try {
      const fresh = await fetchTimeline(farmerId, { after_id: lastIdOf(now.messages) });
      if (mine !== call.current) return;
      setData((prev) =>
        prev && {
          ...prev,
          cases: fresh.cases,
          messages: sortByTime(mergeMessages(prev.messages, fresh.messages)),
          quoted: mergeMessages(prev.quoted, fresh.quoted),
        }
      );
    } catch {
      // Lỗi mạng: lượt hỏi sau thử lại
    }
  }, [farmerId]);

  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === 'visible') void pull();
    };
    const timer = window.setInterval(tick, POLL_MS);
    window.addEventListener('focus', tick);
    window.addEventListener(THREADS_CHANGED_EVENT, tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', tick);
      window.removeEventListener(THREADS_CHANGED_EVENT, tick);
    };
  }, [pull]);

  /** Tiến mốc đọc của các ca này tới tin mới nhất đã tải. Lỗi mạng thì lượt hỏi sau gọi lại. */
  const marking = useRef(false);
  const markRead = useCallback(async (ids: string[]) => {
    const now = current.current;
    if (!now || !ids.length || marking.current || document.visibilityState !== 'visible') return;
    const marks = ids
      .map((id) => ({ id, last: [...now.messages].reverse().find((m) => m.thread_id === id)?.id }))
      .filter((m): m is { id: string; last: number } => m.last != null);
    if (!marks.length) return;
    const mine = call.current;
    marking.current = true;
    try {
      await Promise.all(marks.map((m) => markThreadRead(m.id, m.last)));
      if (mine !== call.current) return;
      const done = new Set(marks.map((m) => m.id));
      setData((prev) => prev && { ...prev, cases: prev.cases.map((c) => (done.has(c.id) ? { ...c, unread: 0 } : c)) });
      window.dispatchEvent(new Event(THREADS_CHANGED_EVENT));
    } catch {
      // Lượt hỏi sau thử lại
    } finally {
      marking.current = false;
    }
  }, []);

  const loadOlder = useCallback(async () => {
    const now = current.current;
    if (!now?.has_more || !now.messages.length) return;
    const mine = call.current;
    setLoadingOlder(true);
    try {
      const older = await fetchTimeline(farmerId, { before_id: now.messages[0].id });
      if (mine !== call.current) return;
      setData((prev) =>
        prev && {
          ...prev,
          has_more: older.has_more,
          messages: sortByTime(mergeMessages(older.messages, prev.messages)),
          quoted: mergeMessages(prev.quoted, older.quoted),
        }
      );
    } finally {
      setLoadingOlder(false);
    }
  }, [farmerId]);

  const send = useCallback(
    async (threadId: string, body: string, clientId: string, image: File | null, replyToId: number | null) => {
      await sendThreadMessage(threadId, body, clientId, image, replyToId);
      void pull();
      window.dispatchEvent(new Event(THREADS_CHANGED_EVENT));
    },
    [pull]
  );

  return { data, error, loadingOlder, reload, pull, loadOlder, send, markRead };
}

/** Kết luận cũ được chép vào sau nên mã lớn mà giờ nhỏ: sắp theo giờ, trùng giờ mới theo mã. */
function sortByTime(messages: ThreadMessage[]): ThreadMessage[] {
  return [...messages].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id - b.id);
}

export type Timeline = ReturnType<typeof useTimeline>;
