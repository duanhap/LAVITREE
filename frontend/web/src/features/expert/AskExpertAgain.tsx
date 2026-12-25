import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2, MessagesSquare } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { getErrorMessage } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { unreadOf, type ThreadPage } from './thread';
import { fetchThreadByCase, markThreadRead, type ThreadCase } from './threadApi';
import { THREADS_CHANGED_EVENT } from './useUnreadThreads';

export interface AskExpertState {
  status: ThreadPage['status'];
  hasExpertReply: boolean;
}

/**
 * Ở nơi phát sinh (tin nhắn Lavi, trang lịch sử khám) không còn khung chat nhúng: nội dung bị lặp và tin
 * nhắn ở đây làm chuyên gia khó biết đang hỏi về ca nào (UAT 21/12). Chỉ còn trạng thái + nút sang màn
 * "Chat với chuyên gia", ô nhập đã gắn sẵn ca này.
 */
export const AskExpertAgain: React.FC<{
  target: ThreadCase;
  onState?: (s: AskExpertState) => void;
  /** Trang đang hiện sẵn kết luận: nếu tin mới chỉ là kết luận thì coi như đã đọc, chuông hết báo. */
  conclusionShown?: boolean;
}> = ({ target, onState, conclusionShown }) => {
  const navigate = useNavigate();
  const [thread, setThread] = useState<ThreadPage | null>(null);
  const [going, setGoing] = useState(false);
  const key = 'diagnosisId' in target ? `d:${target.diagnosisId}` : `a:${target.approvalId}`;

  useEffect(() => {
    let alive = true;
    fetchThreadByCase(target)
      .then((page) => {
        if (!alive) return;
        setThread(page);
        onState?.({ status: page.status, hasExpertReply: page.messages.some((m) => m.sender_role === 'EXPERT') });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
    // target đổi thì key đổi; onState là hàm gọi lại, không cần chạy lại khi nó đổi
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const unreadMessages = thread ? unreadOf(thread) : [];
  const unread = unreadMessages.length;
  const seenConclusionId =
    conclusionShown && unread > 0 && unreadMessages.every((m) => m.kind === 'CONCLUSION') ? unreadMessages[unread - 1].id : null;
  const threadId = thread?.id;
  useEffect(() => {
    if (!threadId || seenConclusionId === null) return;
    markThreadRead(threadId, seenConclusionId)
      .then(() => window.dispatchEvent(new Event(THREADS_CHANGED_EVENT)))
      .catch(() => undefined);
  }, [threadId, seenConclusionId]);
  const label = !thread ? null : thread.status === 'CLOSED' ? 'Đã có kết luận' : thread.status === 'WAITING' ? 'Đang chờ chuyên gia' : 'Đang trao đổi';

  const go = async () => {
    setGoing(true);
    try {
      const id = thread?.id ?? (await fetchThreadByCase(target)).id;
      navigate(`/consultations?thread=${encodeURIComponent(id)}`);
    } catch (err) {
      toast.error(getErrorMessage(err));
      setGoing(false);
    }
  };

  return (
    <div data-testid="ask-expert-again" className="flex flex-wrap items-center gap-2">
      <Button type="button" size="sm" variant="outline" className="h-9 gap-1.5" disabled={going} onClick={() => void go()}>
        {going ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessagesSquare className="h-4 w-4" />}
        Hỏi tiếp chuyên gia
      </Button>
      {label && (
        <span
          className={cn(
            'rounded-full px-2.5 text-xs font-semibold leading-6',
            thread?.status === 'CLOSED' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300' : 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
          )}
        >
          {label}
        </span>
      )}
      {unread > 0 && seenConclusionId === null && <span className="rounded-full bg-red-600 px-2 text-xs font-bold leading-6 text-white">{unread} tin mới</span>}
    </div>
  );
};

export default AskExpertAgain;
