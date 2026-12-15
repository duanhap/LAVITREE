import React, { useEffect, useState } from 'react';
import { CheckCheck, MessagesSquare } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatDate } from '@/lib/format';
import type { PlanApprovalItem } from '@/features/chat/types';
import ExpertThreadPanel from './ExpertThreadPanel';

/** Chuyên gia kết luận lại sau khi trao đổi: hiện ngay trên câu trả lời, vì có thể khác quyết định đầu tiên. */
export const LatestConclusion: React.FC<{ approval: PlanApprovalItem }> = ({ approval }) => {
  const latest = approval.thread?.latest_conclusion;
  if (!latest) return null;
  return (
    <div
      data-testid="latest-conclusion"
      className="space-y-1 rounded-xl border-2 border-emerald-500/70 bg-emerald-50 p-3 text-xs text-emerald-950 dark:bg-emerald-950/40 dark:text-emerald-50"
    >
      <p className="flex flex-wrap items-center gap-x-1.5">
        <CheckCheck className="h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-300" aria-hidden="true" />
        <strong>Kết luận mới nhất của chuyên gia</strong>
        <span className="text-[11px] opacity-80">
          {latest.by} · {formatDate(latest.at)}
        </span>
      </p>
      <p className="whitespace-pre-wrap break-words leading-relaxed">{latest.body}</p>
    </div>
  );
};

interface Props {
  approval: PlanApprovalItem;
  /** Mở từ danh sách "Tư vấn từ chuyên gia" */
  focused?: boolean;
}

/** Khung trao đổi dưới câu trả lời của Lavi: tự mở khi có tin mới, còn lại thu gọn để không che cuộc trò chuyện. */
export const AnswerExpertThread: React.FC<Props> = ({ approval, focused }) => {
  const unread = approval.thread?.unread ?? 0;
  const [open, setOpen] = useState(Boolean(focused) || unread > 0);

  useEffect(() => {
    if (focused || unread > 0) setOpen(true);
  }, [focused, unread]);

  if (open) return <ExpertThreadPanel target={{ approvalId: approval.id }} scrollOnLoad={focused} />;
  return (
    <div>
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)} className="h-8 text-xs">
        <MessagesSquare className="mr-1.5 h-3.5 w-3.5" /> Trao đổi với chuyên gia
      </Button>
    </div>
  );
};

export default AnswerExpertThread;
