import React from 'react';
import { Clock, UserCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { PlanApprovalItem } from '@/features/chat/types';
import type { ExpertReviewInfo } from './types';

interface Props {
  review?: ExpertReviewInfo | null;
  approval?: PlanApprovalItem | null;
  canRequest: boolean;
  onRequest: () => void;
}

/**
 * TASK-71: nút hỏi chuyên gia dưới câu trả lời. Chỉ có ở câu có thuốc, cách điều trị hoặc kết quả khám.
 * Lavi có lý do thì đề nghị rõ ràng; không có lý do thì chỉ là một nút nhỏ. Lavi không tự gửi.
 */
export const AskExpertBar: React.FC<Props> = ({ review, approval, canRequest, onRequest }) => {
  if (approval?.status === 'PENDING') {
    return (
      <p className="flex items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-2.5 py-2 text-xs text-muted-foreground">
        <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Đã gửi chuyên gia, đang chờ trả lời. Câu trả lời sẽ hiện ngay tại đây.
      </p>
    );
  }
  if (approval || !review?.eligible || !canRequest) return null;

  if (review.suggested) {
    return (
      <div
        data-testid="expert-suggestion"
        className="flex flex-col gap-2 rounded-xl border border-amber-300/80 bg-amber-50 p-3 text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="min-w-0 text-xs leading-relaxed">
          <p className="font-semibold">Nên hỏi chuyên gia trước khi làm</p>
          {review.reasons.map((r) => (
            <p key={r.code}>{r.text}</p>
          ))}
        </div>
        <Button type="button" size="sm" onClick={onRequest} className="h-9 shrink-0">
          <UserCheck className="mr-1.5 h-4 w-4" /> Hỏi chuyên gia
        </Button>
      </div>
    );
  }
  return (
    <div>
      <Button type="button" size="sm" variant="outline" onClick={onRequest} className="h-8 text-xs">
        <UserCheck className="mr-1.5 h-3.5 w-3.5" /> Hỏi chuyên gia về câu này
      </Button>
    </div>
  );
};

export default AskExpertBar;
