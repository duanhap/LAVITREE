import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  History,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Undo2,
  User,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { extractCarePlanError, fetchCarePlanRevisions } from './carePlanApi';
import type { CarePlan, CarePlanActorType, CarePlanRevision } from './types';

interface CarePlanHistoryDialogProps {
  open: boolean;
  plan: CarePlan | null;
  onClose: () => void;
  onUndoRevision: (planId: string, revisionId: string) => Promise<CarePlan | null>;
}

const ACTOR_META: Record<
  CarePlanActorType,
  { label: string; badgeClass: string; icon: React.ReactNode }
> = {
  LAVI: {
    label: 'Lavi',
    badgeClass:
      'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200',
    icon: <Bot className="w-3 h-3" />,
  },
  USER: {
    label: 'Bạn',
    badgeClass: 'border-border bg-muted text-foreground',
    icon: <User className="w-3 h-3" />,
  },
  EXPERT: {
    label: 'Kỹ sư',
    badgeClass:
      'border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-200',
    icon: <ShieldCheck className="w-3 h-3" />,
  },
};

function formatDateTimeVi(iso: string): string {
  try {
    return new Date(iso).toLocaleString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const CarePlanHistoryDialog: React.FC<CarePlanHistoryDialogProps> = ({
  open,
  plan,
  onClose,
  onUndoRevision,
}) => {
  const [revisions, setRevisions] = useState<CarePlanRevision[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [undoingId, setUndoingId] = useState<string | null>(null);

  const loadRevisions = useCallback(async () => {
    if (!plan) return;
    setLoading(true);
    setError(null);
    try {
      const list = await fetchCarePlanRevisions(plan.id, 30);
      setRevisions(list);
    } catch (err) {
      setError(extractCarePlanError(err).detail);
    } finally {
      setLoading(false);
    }
  }, [plan]);

  useEffect(() => {
    if (open && plan) {
      loadRevisions();
    } else if (!open) {
      setRevisions([]);
      setError(null);
    }
  }, [open, plan, loadRevisions]);

  const handleUndo = async (rev: CarePlanRevision) => {
    if (!plan) return;
    setUndoingId(rev.id);
    setError(null);
    try {
      await onUndoRevision(plan.id, rev.id);
      await loadRevisions();
    } catch (err) {
      setError(extractCarePlanError(err).detail);
    } finally {
      setUndoingId(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-lg max-h-[85vh] flex flex-col bg-card border-border">
        <DialogHeader className="pr-8">
          <DialogTitle className="text-base font-bold text-foreground flex items-center gap-2">
            <History className="w-4 h-4 text-primary" />
            <span>Lịch sử thay đổi — {plan?.title || 'Kế hoạch'}</span>
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Ghi nhận mọi thao tác của bạn và Lavi. Bấm "Hoàn tác" để bỏ thay đổi mới nhất, hoặc lấy lại một bước đã xóa.
          </DialogDescription>
        </DialogHeader>

        {error && (
          <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
          {loading && revisions.length === 0 ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="w-4 h-4 animate-spin text-primary" />
              <span>Đang tải lịch sử thay đổi...</span>
            </div>
          ) : revisions.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              Chưa có lịch sử thay đổi nào cho kế hoạch này.
            </div>
          ) : (
            revisions.map((rev) => {
              const actor = ACTOR_META[rev.actor_type] || ACTOR_META.USER;
              const isUndone = Boolean(rev.undone_by_revision_id);
              return (
                <div
                  key={rev.id}
                  className={cn(
                    'rounded-xl border p-3 text-xs space-y-1.5 transition-colors',
                    isUndone
                      ? 'border-border/70 bg-muted/30 opacity-75'
                      : 'border-border bg-background/70'
                  )}
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <Badge
                        variant="outline"
                        className={cn('text-[10px] px-1.5 py-0 gap-1', actor.badgeClass)}
                      >
                        {actor.icon}
                        <span>{actor.label}</span>
                      </Badge>
                      <span className="text-[11px] text-muted-foreground">
                        {formatDateTimeVi(rev.created_at)}
                      </span>
                      {isUndone && (
                        <Badge variant="outline" className="text-[10px] px-1.5 py-0 gap-1 text-muted-foreground">
                          <RotateCcw className="w-2.5 h-2.5" />
                          Đã hoàn tác
                        </Badge>
                      )}
                    </div>

                    {rev.can_undo && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => handleUndo(rev)}
                        disabled={undoingId !== null}
                        aria-label={`Hoàn tác thay đổi: ${rev.summary}`}
                        className="h-6 px-2 text-[11px] gap-1"
                      >
                        {undoingId === rev.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Undo2 className="w-3 h-3" />
                        )}
                        <span>Hoàn tác</span>
                      </Button>
                    )}
                  </div>

                  <p className={cn('text-foreground leading-snug', isUndone && 'line-through text-muted-foreground')}>
                    {rev.summary}
                  </p>
                </div>
              );
            })
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};
