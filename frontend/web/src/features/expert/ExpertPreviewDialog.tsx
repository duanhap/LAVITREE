import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Send, UserCheck } from 'lucide-react';
import { toast } from 'sonner';
import { getErrorMessage } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { fetchPlanApprovalPreview, submitPlanApproval } from '@/features/chat/planApprovalApi';
import type { PlanApprovalItem } from '@/features/chat/types';
import ExpertContextView, { ClampedText } from './ExpertContextView';
import { plainText } from './plainText';
import type { ExpertRequestPreview } from './types';

export interface ExpertRequestTarget {
  conversationId: string;
  traceId: string;
}

interface Props {
  target: ExpertRequestTarget | null;
  onClose: () => void;
  onSent: (created: PlanApprovalItem) => void;
}

/** TASK-71: nông dân xem đúng những gì sẽ gửi rồi mới bấm gửi. Nội dung do máy chủ dựng, web không tự ghép. */
export const ExpertPreviewDialog: React.FC<Props> = ({ target, onClose, onSent }) => {
  const [preview, setPreview] = useState<ExpertRequestPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [sending, setSending] = useState(false);
  const inFlight = useRef(false);

  useEffect(() => {
    setPreview(null);
    setError(null);
    setReason(null);
    setNotes('');
    if (!target) return;
    let cancelled = false;
    fetchPlanApprovalPreview(target.conversationId, target.traceId)
      .then((data) => {
        if (!cancelled) setPreview(data);
      })
      .catch((err) => {
        if (!cancelled) setError(getErrorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [target]);

  const send = async () => {
    if (!target || !preview || inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    try {
      const created = await submitPlanApproval({
        conversation_id: target.conversationId,
        trace_id: target.traceId,
        reason_code: reason,
        farmer_notes: notes.trim() || null,
      });
      toast.success('Đã gửi cho chuyên gia. Khi có trả lời, bạn sẽ thấy số đỏ ở góc trên.');
      onSent(created);
      onClose();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  };

  return (
    <Dialog open={!!target} onOpenChange={(open) => !open && !sending && onClose()}>
      <DialogContent className="flex max-h-[90dvh] w-[calc(100%-1.5rem)] flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-xl">
        <DialogHeader className="space-y-1 border-b border-border p-4 pr-12 text-left sm:p-5 sm:pr-12">
          <DialogTitle className="flex items-center gap-2 text-base">
            <UserCheck className="h-5 w-5 shrink-0 text-primary" /> Hỏi chuyên gia về câu này
          </DialogTitle>
          <DialogDescription className="text-xs">
            Đây là những gì chuyên gia sẽ thấy. Chưa gửi gì cho tới khi bạn bấm Gửi.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden p-4 sm:p-5">
          {error ? (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-foreground">
              {error}
            </p>
          ) : !preview ? (
            <div className="flex justify-center py-10 text-muted-foreground" role="status" aria-label="Đang tải">
              <Loader2 className="h-6 w-6 animate-spin" />
            </div>
          ) : (
            <>
              {preview.context.lavi_reasons.length > 0 && (
                <div className="rounded-lg border border-amber-300/80 bg-amber-50 p-2.5 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
                  <p className="font-semibold">Vì sao Lavi đề nghị hỏi</p>
                  <ul className="mt-0.5 list-disc pl-4">
                    {preview.context.lavi_reasons.map((r) => (
                      <li key={r.code}>{r.text}</li>
                    ))}
                  </ul>
                </div>
              )}

              <fieldset className="space-y-1.5">
                <legend className="mb-1.5 text-xs font-semibold text-foreground">Bạn muốn hỏi vì (không bắt buộc)</legend>
                <div className="flex flex-wrap gap-1.5">
                  {preview.reason_options.map((o) => (
                    <button
                      key={o.code}
                      type="button"
                      aria-pressed={reason === o.code}
                      onClick={() => setReason((cur) => (cur === o.code ? null : o.code))}
                      className={cn(
                        'rounded-full border px-3 py-1.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        reason === o.code
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border bg-card text-foreground hover:bg-muted'
                      )}
                    >
                      {o.text}
                    </button>
                  ))}
                </div>
              </fieldset>

              <div className="space-y-1.5">
                <label htmlFor="expert-request-notes" className="mb-1 block text-xs font-semibold text-foreground">
                  Nói thêm với chuyên gia (không bắt buộc)
                </label>
                <Textarea
                  id="expert-request-notes"
                  rows={3}
                  maxLength={500}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Ví dụ: vườn 500 m², đã phun một lần cách đây 5 ngày"
                  className="text-sm"
                />
              </div>

              <div className="space-y-3.5 border-t border-border pt-4">
                <div className="space-y-1.5">
                  <h4 className="text-xs font-semibold text-foreground">Câu bạn hỏi và câu Lavi trả lời</h4>
                  <div className="min-w-0 space-y-1.5 rounded-lg border border-border/70 bg-muted/30 p-2.5 text-xs">
                    <p className="break-words font-medium text-foreground">{preview.user_question}</p>
                    <ClampedText text={plainText(preview.draft_answer)} className="text-muted-foreground" />
                  </div>
                </div>
                <ExpertContextView context={preview.context} />
                <p className="break-words text-xs text-muted-foreground">
                  Gửi kèm:{' '}
                  {[
                    preview.farmer_name ? `tên ${preview.farmer_name}` : null,
                    preview.farmer_phone ? `số điện thoại ${preview.farmer_phone}` : null,
                    preview.location ? `vườn ở ${preview.location}` : null,
                    preview.harvest_days_left != null ? `còn ${preview.harvest_days_left} ngày nữa hái` : 'chưa rõ ngày hái',
                  ]
                    .filter(Boolean)
                    .join(', ')}
                  .
                </p>
              </div>
            </>
          )}
        </div>

        <DialogFooter className="flex-row justify-end gap-2 border-t border-border p-3 sm:space-x-0 sm:p-4">
          <Button type="button" variant="outline" onClick={onClose} disabled={sending}>
            Để sau
          </Button>
          <Button type="button" onClick={send} disabled={!preview || sending}>
            {sending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Send className="mr-1.5 h-4 w-4" />}
            {sending ? 'Đang gửi' : 'Gửi cho chuyên gia'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default ExpertPreviewDialog;
