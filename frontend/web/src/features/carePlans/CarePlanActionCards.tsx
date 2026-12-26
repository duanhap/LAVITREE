import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Loader2,
  MessageSquarePlus,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { extractCarePlanError } from './carePlanApi';
import { notifyCarePlansChanged } from './carePlanEvents';
import { newPlanView, type ProposalStepView } from './proposalView';
import { todayIso } from './scheduleText';
import type {
  ApplyCarePlanProposalResponse,
  CarePlan,
  CarePlanOperation,
  CarePlanProposal,
  CarePlanProposalStatus,
  CarePlanStepType,
  PlanProposalEvent,
  PlanUpdateEvent,
} from './types';

const STEP_TYPE_LABEL: Record<CarePlanStepType, string> = {
  SPRAY: 'Phun thuốc',
  FERTILIZE: 'Bón phân',
  CULTURAL: 'Canh tác',
  RECHECK: 'Kiểm tra lại',
  HARVEST: 'Thu hoạch',
  NOTE: 'Ghi chú',
};

const STATUS_LABEL: Record<string, string> = {
  TODO: 'chưa làm',
  DONE: 'đã xong',
  SKIPPED: 'bỏ qua',
  ACTIVE: 'đang theo dõi',
  ARCHIVED: 'lưu trữ',
};

/** "ngày cũ → ngày mới"; không biết ngày cũ (hoặc đã áp dụng rồi) thì chỉ ghi ngày mới. */
function dateChange(before: string | null | undefined, after: string): string {
  const from = before && before.slice(0, 10) !== after.slice(0, 10) ? `${formatDateDdMm(before.slice(0, 10))} ` : '';
  return `${from}→ ${formatDateDdMm(after)}`;
}

function formatDateDdMm(isoDate: string | null | undefined): string {
  if (!isoDate) return '';
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function describeCarePlanOperation(
  op: CarePlanOperation,
  currentPlan?: CarePlan | null
): string {
  switch (op.op) {
    case 'create_plan': {
      const parts = [`Tạo kế hoạch mới: "${op.title || 'Chưa đặt tên'}"`];
      parts.push(op.plant_name ? `cây ${op.plant_name}` : 'chưa chọn loài cây');
      if (op.disease_name_vi) parts.push(op.disease_name_vi);
      if (op.location) parts.push(`địa điểm ${op.location}`);
      if (op.harvest_date) parts.push(`thu hoạch ${formatDateDdMm(op.harvest_date)}`);
      if (op.steps && op.steps.length > 0) {
        const dates = op.steps
          .map((s) => formatDateDdMm(s.scheduled_date))
          .filter(Boolean)
          .join(', ');
        parts.push(`${op.steps.length} bước${dates ? ` (${dates})` : ''}`);
      }
      return parts.join(' · ');
    }
    case 'update_plan': {
      const changes: string[] = [];
      if (op.harvest_date) {
        changes.push(`Ngày thu hoạch: ${dateChange(currentPlan?.harvest_date, op.harvest_date)}`);
      } else if (op.clear_harvest_date) {
        changes.push('Xóa ngày thu hoạch');
      }
      if (op.title) changes.push(`Tên kế hoạch → "${op.title}"`);
      if (op.plant_name) changes.push(`Loài cây → ${op.plant_name}`);
      if (op.disease_name_vi) changes.push(`Bệnh theo dõi → ${op.disease_name_vi}`);
      if (op.location) changes.push(`Địa điểm → ${op.location}`);
      if (op.status) changes.push(`Trạng thái → ${STATUS_LABEL[op.status] || op.status}`);
      if (op.notes) changes.push(`Ghi chú: "${op.notes}"`);
      return changes.length > 0 ? changes.join(' · ') : 'Cập nhật thông tin kế hoạch';
    }
    case 'delete_plan':
      return `Xóa kế hoạch${currentPlan?.title ? ` "${currentPlan.title}"` : ''}`;
    case 'add_step': {
      const stLabel = op.step_type ? STEP_TYPE_LABEL[op.step_type] || op.step_type : 'Bước';
      const parts = [`Thêm bước (${stLabel}): ${op.title || 'Chưa đặt tên'}`];
      if (op.scheduled_date) parts.push(`ngày ${formatDateDdMm(op.scheduled_date)}`);
      if (op.dosage_text) parts.push(/^liều/i.test(op.dosage_text) ? op.dosage_text : `liều ${op.dosage_text}`);
      return parts.join(' · ');
    }
    case 'update_step': {
      const existing = currentPlan?.steps.find((s) => s.id === op.step_id);
      const name = op.title || existing?.title || 'bước trong kế hoạch';
      const changes: string[] = [];
      const sameDate = existing?.scheduled_date?.slice(0, 10) === op.scheduled_date?.slice(0, 10);
      if (op.scheduled_date && !(op.product_id && sameDate)) changes.push(`ngày ${dateChange(existing?.scheduled_date, op.scheduled_date)}`);
      if (op.dosage_text) changes.push(`liều → ${op.dosage_text}`);
      if (op.status) changes.push(`trạng thái → ${STATUS_LABEL[op.status] || op.status}`);
      if (op.product_id) changes.push(existing?.product_name ? `thay ${existing.product_name}` : 'đổi thuốc');
      return `Sửa bước "${name}"${changes.length ? `: ${changes.join(', ')}` : ''}`;
    }
    case 'delete_step': {
      const existing = currentPlan?.steps.find((s) => s.id === op.step_id);
      const when = existing?.scheduled_date ? ` ngày ${formatDateDdMm(existing.scheduled_date.slice(0, 10))}` : '';
      return `Bỏ bước "${existing?.title || op.title || 'đã chọn'}"${when}`;
    }
    default:
      return 'Thay đổi kế hoạch chăm vườn';
  }
}

/** Khung bên hẹp: hiện chừng này việc, còn lại bấm xem thêm. */
const COMPACT_STEPS = 3;

const ProposalSteps: React.FC<{ steps: ProposalStepView[] }> = ({ steps }) => (
  <ul className="divide-y divide-border/60">
    {steps.map((s, i) => (
      <li key={i} className="flex items-baseline gap-3 py-1.5 text-sm leading-snug text-foreground">
        <span className="w-12 shrink-0 font-semibold tabular-nums text-primary">{s.date || 'Tùy bạn'}</span>
        <span className="min-w-0 break-words">
          {s.title}
          {s.dose && <span className="line-clamp-2 text-xs text-muted-foreground">{s.dose}</span>}
          {s.moved && <span className="block text-xs text-muted-foreground">{s.moved}</span>}
          {s.past && <span className="block text-xs text-amber-700 dark:text-amber-300">Đã qua ngày này</span>}
        </span>
      </li>
    ))}
  </ul>
);

interface CarePlanProposalCardProps {
  proposalId: string;
  carePlanId?: string | null;
  carePlanTitle?: string | null;
  summary: string;
  operations: CarePlanOperation[];
  previewLastSafeSprayDate?: string | null;
  liveProposal?: CarePlanProposal | null;
  currentPlan?: CarePlan | null;
  compact?: boolean;
  onApply: (proposalId: string) => Promise<ApplyCarePlanProposalResponse>;
  onDismiss: (proposalId: string) => Promise<unknown>;
  onAskRepropose?: (planId: string | null, summary: string, errorDetail: string) => void;
}

export const CarePlanProposalCard: React.FC<CarePlanProposalCardProps> = ({
  proposalId,
  carePlanId,
  carePlanTitle,
  summary,
  operations,
  previewLastSafeSprayDate,
  liveProposal,
  currentPlan,
  compact = false,
  onApply,
  onDismiss,
  onAskRepropose,
}) => {
  const [localStatus, setLocalStatus] = useState<CarePlanProposalStatus | null>(null);
  const [busyAction, setBusyAction] = useState<'apply' | 'dismiss' | null>(null);
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const [isConflict, setIsConflict] = useState(false);

  const effectiveStatus: CarePlanProposalStatus =
    localStatus || liveProposal?.status || 'PENDING';
  // Áp dụng xong thì kế hoạch đã đổi: giữ bản trước đó để thẻ vẫn ghi đúng "cũ → mới"
  const planBeforeRef = useRef(currentPlan);
  if (effectiveStatus === 'PENDING' && busyAction === null) planBeforeRef.current = currentPlan;
  const effectiveFailure = errorDetail || liveProposal?.failure_reason || null;
  const resolvedTitle =
    carePlanTitle || liveProposal?.care_plan_title || currentPlan?.title || null;
  const effectivePreview =
    previewLastSafeSprayDate || liveProposal?.preview_last_safe_spray_date || null;

  // Tạo kế hoạch mới: vẽ thông tin + việc theo ngày thay cho một dòng dài
  const newPlan = newPlanView(operations, todayIso());
  const shownSteps = newPlan ? newPlan.steps.slice(0, compact ? COMPACT_STEPS : undefined) : [];
  const moreSteps = newPlan ? newPlan.steps.slice(shownSteps.length) : [];

  /** Thẻ này đã xử lý ở nơi khác (thẻ mới thay, tab khác): nói một câu rồi tải lại cho thẻ biến mất, không để nút bấm mãi vẫn lỗi. */
  const alreadyHandled = (error: ReturnType<typeof extractCarePlanError>): boolean => {
    if (error.error_code !== 'PROPOSAL_NOT_PENDING') return false;
    toast.info(error.detail);
    notifyCarePlansChanged();
    return true;
  };

  const handleApplyClick = async () => {
    setBusyAction('apply');
    setErrorDetail(null);
    setIsConflict(false);
    try {
      await onApply(proposalId);
      setLocalStatus('APPLIED');
    } catch (err) {
      const parsed = extractCarePlanError(err);
      if (alreadyHandled(parsed)) return;
      setErrorDetail(parsed.detail);
      if (parsed.status === 409) {
        setIsConflict(true);
      } else if (parsed.status === 410) {
        setLocalStatus('EXPIRED');
      } else if (parsed.status === 422) {
        setLocalStatus('FAILED');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleDismissClick = async () => {
    setBusyAction('dismiss');
    setErrorDetail(null);
    try {
      await onDismiss(proposalId);
      setLocalStatus('DISMISSED');
    } catch (err) {
      const parsed = extractCarePlanError(err);
      if (alreadyHandled(parsed)) return;
      setErrorDetail(parsed.detail);
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      className={cn(
        'rounded-xl border text-xs transition-all',
        effectiveStatus === 'APPLIED'
          ? 'border-emerald-300/80 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/25'
          : effectiveStatus === 'DISMISSED' || effectiveStatus === 'EXPIRED'
            ? 'border-border bg-muted/40 opacity-80'
            : effectiveStatus === 'FAILED' || errorDetail
              ? 'border-destructive/40 bg-destructive/5'
              : 'border-amber-300/90 dark:border-amber-800/80 bg-amber-50/60 dark:bg-amber-950/25 shadow-2xs',
        compact ? 'p-2.5 space-y-2' : 'p-3.5 space-y-2.5'
      )}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0">
          <div
            className={cn(
              'w-6 h-6 rounded-lg flex items-center justify-center shrink-0 mt-0.5',
              effectiveStatus === 'APPLIED'
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
            )}
          >
            {effectiveStatus === 'APPLIED' ? (
              <CheckCircle2 className="w-3.5 h-3.5" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
          </div>
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">
              {newPlan ? 'Lavi soạn sẵn kế hoạch mới' : resolvedTitle ? 'Lavi đề xuất sửa kế hoạch' : 'Lavi đề xuất'}
            </p>
            <p className="break-words text-sm font-bold leading-snug text-foreground">{newPlan?.title ?? resolvedTitle ?? summary}</p>
            {!newPlan && resolvedTitle && <p className="mt-1 text-sm leading-snug text-foreground">{summary}</p>}
          </div>
        </div>

        {/* Đang chờ thì hai nút bên dưới đã nói rõ, không cần nhãn */}
        {effectiveStatus !== 'PENDING' && <Badge
          variant="outline"
          className={cn(
            'text-[10px] px-1.5 py-0 shrink-0',
            effectiveStatus === 'APPLIED' &&
              'border-emerald-300 dark:border-emerald-800 bg-emerald-100/70 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200',
            effectiveStatus === 'DISMISSED' && 'text-muted-foreground',
            effectiveStatus === 'EXPIRED' && 'text-muted-foreground',
            effectiveStatus === 'FAILED' && 'border-destructive/40 text-destructive'
          )}
        >
          {effectiveStatus === 'APPLIED'
            ? 'Đã áp dụng'
            : effectiveStatus === 'DISMISSED'
              ? 'Đã bỏ qua'
              : effectiveStatus === 'EXPIRED'
                ? 'Hết hạn'
                : 'Không hợp lệ'}
        </Badge>}
      </div>

      {/* Chi tiết các thay đổi (diff) */}
      {newPlan ? (
        <div className="space-y-2">
          {newPlan.facts.length > 0 && (
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
              {newPlan.facts.map((f) => (
                <React.Fragment key={f.label}>
                  <dt className="text-muted-foreground">{f.label}</dt>
                  <dd className="break-words font-medium text-foreground">{f.value}</dd>
                </React.Fragment>
              ))}
            </dl>
          )}
          {newPlan.steps.length > 0 && (
            <div className="rounded-lg border border-border/70 bg-background/80 px-3 py-1.5">
              <ProposalSteps steps={shownSteps} />
              {moreSteps.length > 0 && (
                <details className="border-t border-border/60">
                  <summary className="cursor-pointer rounded py-2 text-sm font-semibold text-primary focus:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
                    Xem thêm {moreSteps.length} việc
                  </summary>
                  <ProposalSteps steps={moreSteps} />
                </details>
              )}
            </div>
          )}
        </div>
      ) : operations && operations.length > 0 && (
        // Khung bên thì gấp lại: các thay đổi đã hiện sẵn trên lịch tuần và trong khung chat
        <details open={!compact} className="relative rounded-lg bg-background/80 border border-border/70 px-2.5 py-1.5 text-sm text-foreground">
          <summary className={cn('cursor-pointer font-medium focus:outline-hidden focus-visible:ring-2 focus-visible:ring-ring rounded', !compact && 'sr-only')}>
            Xem chi tiết {operations.length} thay đổi
          </summary>
          <ul className="space-y-1 py-1">
            {operations.map((op, idx) => (
              <li key={`${proposalId}-op-${idx}`} className="flex items-start gap-1.5 leading-snug">
                <span className="text-primary font-bold shrink-0">•</span>
                <span>{describeCarePlanOperation(op, planBeforeRef.current)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {/* Xem trước ngày cuối được phun an toàn (PHI) */}
      {effectivePreview && !compact && (
        <div className="flex items-center gap-1.5 rounded-lg border border-amber-300/70 dark:border-amber-800/70 bg-background/80 px-2.5 py-1.5 text-[11px] text-amber-900 dark:text-amber-200">
          <Calendar className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
          <span>
            Hạn cuối phun thuốc an toàn dự kiến:{' '}
            <strong>{formatDateDdMm(effectivePreview)}</strong>
          </span>
        </div>
      )}

      {/* Thông báo lỗi nguyên văn từ server (409 / 422) */}
      {effectiveFailure && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-2 text-[11px] text-destructive space-y-1.5">
          <div className="flex items-start gap-1.5 leading-snug">
            <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>{effectiveFailure}</span>
          </div>
          {onAskRepropose && (isConflict || effectiveStatus === 'FAILED' || effectiveStatus === 'EXPIRED') && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onAskRepropose(carePlanId ?? null, summary, effectiveFailure)}
              className="h-6 px-2 text-[10px] gap-1 border-destructive/40 text-destructive hover:bg-destructive/10"
            >
              <MessageSquarePlus className="w-3 h-3" />
              <span>Hỏi Lavi đề xuất lại</span>
            </Button>
          )}
        </div>
      )}

      {/* Nút hành động */}
      {effectiveStatus === 'PENDING' && (
        <div className="flex items-center gap-2 pt-0.5">
          <Button
            type="button"
            size="sm"
            onClick={handleApplyClick}
            disabled={busyAction !== null}
            aria-label={`Áp dụng đề xuất ${summary}`}
            className="h-10 px-4 text-sm gap-1.5 bg-primary hover:bg-primary/90 text-primary-foreground"
          >
            {busyAction === 'apply' ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Check className="w-3 h-3" />
            )}
            <span>Áp dụng</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={handleDismissClick}
            disabled={busyAction !== null}
            aria-label={`Bỏ qua đề xuất ${summary}`}
            className="h-10 px-4 text-sm gap-1.5"
          >
            {busyAction === 'dismiss' ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <X className="w-3 h-3" />
            )}
            <span>Bỏ qua</span>
          </Button>
        </div>
      )}
    </div>
  );
};

interface CarePlanUpdateCardProps {
  update: PlanUpdateEvent;
  onUndo: (planId: string, revisionId: string) => Promise<CarePlan | null>;
}

const CarePlanUpdateCard: React.FC<CarePlanUpdateCardProps> = ({ update, onUndo }) => {
  const [undoing, setUndoing] = useState(false);
  const [undone, setUndone] = useState(false);
  const [undoError, setUndoError] = useState<string | null>(null);

  const latestRevisionId =
    update.revision_ids && update.revision_ids.length > 0
      ? update.revision_ids[update.revision_ids.length - 1]
      : null;

  const handleUndo = async () => {
    if (!latestRevisionId) return;
    setUndoing(true);
    setUndoError(null);
    try {
      await onUndo(update.plan_id, latestRevisionId);
      setUndone(true);
    } catch (err) {
      const parsed = extractCarePlanError(err);
      setUndoError(parsed.detail);
    } finally {
      setUndoing(false);
    }
  };

  return (
    <div
      className={cn(
        'rounded-xl border px-3 py-2.5 text-xs transition-all space-y-1.5',
        undone
          ? 'border-border bg-muted/40 text-muted-foreground'
          : 'border-emerald-300/80 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/25 text-foreground'
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0">
          {undone ? (
            <RotateCcw className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          )}
          <div className="min-w-0">
            <div className="font-semibold leading-snug">
              {undone ? (
                <>Đã hoàn tác cập nhật trên {update.plan_title || 'kế hoạch'}</>
              ) : (
                <>Lavi đã cập nhật {update.plan_title || 'kế hoạch chăm vườn'}</>
              )}
            </div>
            {update.summary && (
              <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">
                {update.summary}
              </p>
            )}
          </div>
        </div>

        {!undone && latestRevisionId && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={handleUndo}
            disabled={undoing}
            aria-label={`Hoàn tác thay đổi trên ${update.plan_title || 'kế hoạch'}`}
            className="h-7 px-2.5 text-[11px] gap-1 shrink-0 bg-background"
          >
            {undoing ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Undo2 className="w-3 h-3" />
            )}
            <span>Hoàn tác</span>
          </Button>
        )}
      </div>

      {undoError && (
        <div className="flex items-start gap-1.5 text-[11px] text-destructive bg-destructive/10 border border-destructive/30 rounded-lg px-2 py-1.5">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{undoError}</span>
        </div>
      )}
    </div>
  );
};

interface CarePlanActionCardsProps {
  updates?: PlanUpdateEvent[];
  proposals?: PlanProposalEvent[];
  plans?: CarePlan[];
  liveProposals?: CarePlanProposal[];
  onUndoRevision?: (planId: string, revisionId: string) => Promise<CarePlan | null>;
  onApplyProposal?: (proposalId: string) => Promise<ApplyCarePlanProposalResponse>;
  onDismissProposal?: (proposalId: string) => Promise<unknown>;
  onAskRepropose?: (planId: string | null, summary: string, errorDetail: string) => void;
}

export const CarePlanActionCards: React.FC<CarePlanActionCardsProps> = ({
  updates,
  proposals,
  plans = [],
  liveProposals = [],
  onUndoRevision,
  onApplyProposal,
  onDismissProposal,
  onAskRepropose,
}) => {
  const hasUpdates = Boolean(updates && updates.length > 0);
  const hasProposals = Boolean(proposals && proposals.length > 0);
  if (!hasUpdates && !hasProposals) return null;

  return (
    <div className="space-y-2.5 pt-1">
      {hasUpdates &&
        onUndoRevision &&
        updates!.map((u, idx) => (
          <CarePlanUpdateCard
            key={`${u.plan_id}-${u.revision_ids.join(',')}-${idx}`}
            update={u}
            onUndo={onUndoRevision}
          />
        ))}

      {hasProposals &&
        onApplyProposal &&
        onDismissProposal &&
        proposals!.map((p) => {
          const live = liveProposals.find((lp) => lp.id === p.proposal_id) || null;
          const matchedPlan = p.care_plan_id
            ? plans.find((pl) => pl.id === p.care_plan_id) || null
            : null;
          return (
            <CarePlanProposalCard
              key={p.proposal_id}
              proposalId={p.proposal_id}
              carePlanId={p.care_plan_id}
              carePlanTitle={p.care_plan_title}
              summary={p.summary}
              operations={p.operations}
              previewLastSafeSprayDate={p.preview_last_safe_spray_date}
              liveProposal={live}
              currentPlan={matchedPlan}
              onApply={onApplyProposal}
              onDismiss={onDismissProposal}
              onAskRepropose={onAskRepropose}
            />
          );
        })}
    </div>
  );
};
