import React from 'react';
import { CheckCheck } from 'lucide-react';
import { formatDate } from '@/lib/format';
import type { PlanApprovalItem } from '@/features/chat/types';
import AskExpertAgain from './AskExpertAgain';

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

/** Dưới câu trả lời của Lavi: chỉ còn trạng thái + nút "Hỏi tiếp chuyên gia" (trao đổi ở màn Chat với chuyên gia). */
export const AnswerExpertThread: React.FC<Props> = ({ approval }) => <AskExpertAgain target={{ approvalId: approval.id }} />;

export default AnswerExpertThread;
