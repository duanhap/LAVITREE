import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  Check,
  ChevronDown,
  History,
  MessageSquarePlus,
  Pencil,
  Plus,
  RotateCcw,
  ShieldAlert,
  Stethoscope,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { askLaviUrl } from '@/features/carePlans/askUrl';
import { CarePlanEditor } from '@/features/carePlans/CarePlanEditor';
import { CarePlanHistoryDialog } from '@/features/carePlans/CarePlanHistoryDialog';
import { CarePlanStepDialog } from '@/features/carePlans/CarePlanStepDialog';
import { CareScheduleDialog } from '@/features/carePlans/CareScheduleDialog';
import {
  addCarePlanStep,
  createCarePlan,
  deleteCarePlan,
  deleteCarePlanStep,
  extractCarePlanError,
  fetchCarePlanById,
  undoCarePlanRevision,
  updateCarePlan,
  updateCarePlanStep,
} from '@/features/carePlans/carePlanApi';
import { notifyCarePlansChanged } from '@/features/carePlans/carePlanEvents';
import { plantEmoji } from '@/features/carePlans/plantEmoji';
import { TIME_OF_DAY_LABEL, formatDateDdMm, todayIso } from '@/features/carePlans/scheduleText';
import { groupPlanSteps } from '@/features/carePlans/stepForm';
import { STEP_TYPE_META } from '@/features/carePlans/stepMeta';
import type { CarePlan, CarePlanStep } from '@/features/carePlans/types';
import { usePlanOptions } from '@/features/carePlans/usePlanOptions';
import { CarePlanTimelineDialog } from '@/features/diagnose/components/CarePlanTimelineDialog';
import { cn } from '@/lib/utils';

const MAX_STEPS = 40;
const MISSING_LABEL: Record<string, string> = { harvest_date: 'ngày thu hoạch', location: 'địa điểm', plant: 'loài cây' };

type OpenDialog =
  | { kind: 'step'; step: CarePlanStep | null }
  | { kind: 'deleteStep' | 'doneEarly'; step: CarePlanStep }
  | { kind: 'edit'; focusField?: 'harvest_date' | 'location' | 'plant' }
  | { kind: 'schedule' | 'history' | 'timeline' | 'deletePlan' };

const harvestText = (days: number | null): string => {
  if (days === null) return '';
  if (days > 0) return ` (còn ${days} ngày)`;
  return days === 0 ? ' (hôm nay)' : ` (đã qua ${-days} ngày)`;
};

const Info: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="min-w-0">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="break-words text-sm font-medium text-foreground">{children}</dd>
  </div>
);

/** TASK-76: trang chi tiết kế hoạch trong "Vườn của tôi": xem và tự sửa mọi thứ, không cần qua Lavi. */
export const PlanDetail: React.FC = () => {
  const { planId = '' } = useParams<{ planId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const today = todayIso();
  const detailKey = ['carePlans', 'detail', planId];
  const query = useQuery({ queryKey: detailKey, queryFn: () => fetchCarePlanById(planId), staleTime: 0, retry: false });
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [busy, setBusy] = useState(false);
  const options = usePlanOptions(dialog?.kind === 'step' || dialog?.kind === 'edit' || dialog?.kind === 'schedule');
  const close = () => setDialog(null);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [planId]);

  const backLink = (
    <Link to="/garden/plans" className="inline-flex min-h-9 items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground">
      <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Tất cả kế hoạch
    </Link>
  );

  if (query.isLoading) return <div className="h-40 animate-pulse rounded-2xl bg-muted/50" aria-label="Đang tải kế hoạch" />;

  const plan = query.data;
  if (!plan) {
    const status = extractCarePlanError(query.error).status;
    const missing = status === 404 || status === 400;
    return (
      <div className="space-y-3">
        {backLink}
        <Card className="border-border">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
            <span>{missing ? 'Không tìm thấy kế hoạch này. Có thể kế hoạch đã bị xóa.' : 'Chưa tải được kế hoạch.'}</span>
            {!missing && (
              <Button size="sm" variant="outline" onClick={() => void query.refetch()}>
                Thử lại
              </Button>
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  const changed = () => {
    void queryClient.invalidateQueries({ queryKey: ['carePlans'] });
    notifyCarePlansChanged();
  };
  /** Ghi rồi lấy luôn bản server trả về. Lỗi 409 (kế hoạch vừa đổi ở nơi khác) thì tải lại bản mới. */
  const write = async (action: () => Promise<CarePlan | null>): Promise<CarePlan | null> => {
    try {
      const next = await action();
      if (next) queryClient.setQueryData(detailKey, next);
      changed();
      return next;
    } catch (err) {
      if (extractCarePlanError(err).status === 409) void query.refetch();
      throw err;
    }
  };
  /** Cho các nút bấm thẳng (không có hộp thoại để hiện lỗi). */
  const quick = async (action: () => Promise<CarePlan | null>, done?: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await write(action);
      if (done) toast.success(done);
    } catch (err) {
      toast.error(extractCarePlanError(err).detail);
    } finally {
      setBusy(false);
    }
  };

  const setStatus = (step: CarePlanStep, status: CarePlanStep['status']) =>
    quick(() => updateCarePlanStep(plan.id, step.id, { status, row_version: plan.row_version }));

  const setPlanStatus = (status: CarePlan['status'], done: string) =>
    quick(() => updateCarePlan(plan.id, { status, row_version: plan.row_version }), done);

  const removePlan = async () => {
    setBusy(true);
    try {
      await deleteCarePlan(plan.id);
      toast.success('Đã xóa kế hoạch.');
      navigate('/garden/plans', { replace: true });
      queryClient.removeQueries({ queryKey: detailKey });
      changed();
    } catch (err) {
      toast.error(extractCarePlanError(err).detail);
      setBusy(false);
    }
  };

  const { todo, undated, closed } = groupPlanSteps(plan.steps);
  const doneCount = plan.steps.filter((s) => s.status === 'DONE').length;
  const warnings = [...plan.phi_warnings, ...(plan.schedule_warnings ?? [])].filter((w) => w.code !== 'MISSING_HARVEST_DATE');
  const full = plan.steps.length >= MAX_STEPS;

  const renderStep = (step: CarePlanStep) => {
    const meta = STEP_TYPE_META[step.step_type] || STEP_TYPE_META.NOTE;
    const done = step.status === 'DONE';
    const skipped = step.status === 'SKIPPED';
    const date = step.scheduled_date?.slice(0, 10) ?? null;
    const late = step.status === 'TODO' && date !== null && date < today;
    const toggleDone = () => {
      // Lỡ tay bấm xong việc chưa tới ngày (nhất là thu hoạch) thì hỏi lại
      if (!done && date !== null && date > today) setDialog({ kind: 'doneEarly', step });
      else void setStatus(step, done ? 'TODO' : 'DONE');
    };
    return (
      <li key={step.id} className="flex items-start gap-1 rounded-xl border border-border bg-card p-2 sm:gap-2">
        <button
          type="button"
          aria-pressed={done}
          aria-label={`${done ? 'Bỏ đánh dấu xong' : 'Đánh dấu xong'}: ${step.title}`}
          disabled={busy}
          onClick={toggleDone}
          className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-wait"
        >
          <span
            className={cn(
              'flex h-6 w-6 items-center justify-center rounded-full border-2',
              done ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/50'
            )}
          >
            {done && <Check className="h-4 w-4" aria-hidden="true" />}
          </span>
        </button>
        <div className="min-w-0 flex-1 space-y-1 py-1">
          <p className={cn('break-words text-sm font-semibold text-foreground', (done || skipped) && 'text-muted-foreground line-through')}>{step.title}</p>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span className={cn('rounded-md border px-1.5 py-0.5 text-[11px] font-medium', meta.className)}>
              {meta.icon} {meta.label}
            </span>
            <span className={cn(late && 'font-semibold text-destructive')}>
              {date ? formatDateDdMm(date) : 'Chưa có ngày'}
              {step.time_of_day ? ` · ${TIME_OF_DAY_LABEL[step.time_of_day]}` : ''}
              {late ? ' · quá hạn' : ''}
              {skipped ? ' · đã bỏ qua' : ''}
            </span>
          </div>
          {step.product_name && (
            <p className={cn('break-words text-xs text-muted-foreground', step.product_is_allowed === false && 'font-semibold text-destructive')}>
              {step.step_type === 'FERTILIZE' ? 'Vật tư' : 'Thuốc'}:{' '}
              {step.product_id ? (
                <Link to={`/store/${step.product_id}`} className="font-medium text-primary hover:underline">
                  {step.product_name}
                </Link>
              ) : (
                step.product_name
              )}
              {step.product_phi_days !== null && ` (cách ly ${step.product_phi_days} ngày)`}
              {step.product_is_allowed === false && ' · không còn được phép dùng'}
            </p>
          )}
          {step.dosage_text && <p className="line-clamp-3 break-words text-xs text-muted-foreground">Liều pha: {step.dosage_text}</p>}
          {step.notes && <p className="break-words text-xs text-muted-foreground">Ghi chú: {step.notes}</p>}
          {!done && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {!skipped && (
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={toggleDone} className="h-8 px-2.5 text-xs">
                  <Check className="mr-1 h-3.5 w-3.5" /> Đã làm xong
                </Button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => void setStatus(step, skipped ? 'TODO' : 'SKIPPED')}
                className="min-h-8 cursor-pointer text-xs font-medium text-muted-foreground hover:underline"
              >
                {skipped ? 'Làm lại bước này' : 'Bỏ qua bước này'}
              </button>
            </div>
          )}
        </div>
        <div className="flex shrink-0 flex-col sm:flex-row">
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="h-10 w-10 cursor-pointer text-muted-foreground hover:text-foreground"
            aria-label={`Sửa bước: ${step.title}`}
            title="Sửa bước"
            onClick={() => setDialog({ kind: 'step', step })}
          >
            <Pencil className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="h-10 w-10 cursor-pointer text-muted-foreground hover:text-destructive"
            aria-label={`Xóa bước: ${step.title}`}
            title="Xóa bước"
            onClick={() => setDialog({ kind: 'deleteStep', step })}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </li>
    );
  };

  const stepGroup = (title: string, steps: CarePlanStep[]) =>
    steps.length > 0 && (
      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-muted-foreground">
          {title} ({steps.length})
        </h3>
        <ul className="space-y-2">{steps.map(renderStep)}</ul>
      </div>
    );

  const tool = (icon: React.ReactNode, label: string, onClick: () => void, className?: string) => (
    <Button type="button" variant="ghost" size="sm" className={cn('h-10 w-full cursor-pointer justify-start gap-2', className)} onClick={onClick}>
      {icon} {label}
    </Button>
  );

  return (
    <div className="space-y-4">
      {backLink}

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <h1 className="break-words text-xl font-bold text-foreground sm:text-2xl">{plan.title}</h1>
          <p className="text-sm text-muted-foreground">
            {plantEmoji(plan.plant_name)} {plan.plant_name || 'Chưa chọn cây'}
            {plan.disease_name_vi ? ` · ${plan.disease_name_vi}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" className="cursor-pointer" onClick={() => setDialog({ kind: 'edit' })}>
            <Pencil className="mr-1 h-4 w-4" /> Sửa thông tin
          </Button>
          <Button asChild size="sm" variant="outline">
            <Link to={askLaviUrl(plan)}>
              <MessageSquarePlus className="mr-1 h-4 w-4" /> Hỏi Lavi
            </Link>
          </Button>
        </div>
      </div>

      {plan.status !== 'ACTIVE' ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/40 px-3.5 py-2.5 text-sm">
          <span>{plan.status === 'DONE' ? 'Vụ này đã kết thúc' : 'Kế hoạch này đã cất'}, nên không hiện trên lịch.</span>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void setPlanStatus('ACTIVE', 'Đã lấy kế hoạch ra lại.')}>
            <RotateCcw className="mr-1 h-4 w-4" /> Lấy ra lại
          </Button>
        </div>
      ) : (
        plan.steps.length > 0 && todo.length + undated.length === 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/40 bg-primary/5 px-3.5 py-2.5 text-sm">
            <span>Mọi việc đã xong. Nếu đã hái xong thì kết thúc vụ để kế hoạch gọn lại, xem lại lúc nào cũng được.</span>
            <Button type="button" size="sm" disabled={busy} onClick={() => void setPlanStatus('DONE', 'Đã kết thúc vụ. Xem lại ở cuối trang "Lịch & kế hoạch".')}>
              <CheckCircle2 className="mr-1 h-4 w-4" /> Kết thúc vụ
            </Button>
          </div>
        )
      )}

      <div className="grid items-start gap-5 lg:grid-cols-3">
        <section aria-labelledby="plan-steps" className="min-w-0 space-y-4 lg:col-span-2">
          {warnings.length > 0 && (
            <ul className="space-y-1.5">
              {warnings.map((w, i) => (
                <li
                  key={`${w.code}-${w.step_id ?? i}`}
                  className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100"
                >
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 break-words">{w.message || w.code}</span>
                </li>
              ))}
            </ul>
          )}

          <div className="flex items-center justify-between gap-2">
            <h2 id="plan-steps" className="text-base font-bold text-foreground">
              Các bước{' '}
              <span className="text-sm font-normal text-muted-foreground">
                (xong {doneCount}/{plan.steps.length})
              </span>
            </h2>
            <Button type="button" size="sm" className="cursor-pointer" disabled={full} onClick={() => setDialog({ kind: 'step', step: null })}>
              <Plus className="mr-1 h-4 w-4" /> Thêm bước
            </Button>
          </div>
          {full && <p className="text-xs text-muted-foreground">Kế hoạch đã đủ {MAX_STEPS} bước, hãy xóa bớt trước khi thêm.</p>}

          {plan.steps.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-3.5 py-5 text-sm text-muted-foreground">
              Kế hoạch chưa có bước nào. Bấm "Thêm bước" để tự nhập, hoặc "Gợi ý lịch phun, bón" để hệ thống xếp ngày giúp.
            </p>
          ) : (
            <>
              {stepGroup('Cần làm', todo)}
              {stepGroup('Chưa có ngày', undated)}
              {closed.length > 0 && (
                <details className="group" open={todo.length + undated.length === 0}>
                  <summary className="flex min-h-10 cursor-pointer list-none items-center gap-1 text-sm font-semibold text-muted-foreground [&::-webkit-details-marker]:hidden">
                    <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden="true" />
                    Đã xong hoặc bỏ qua ({closed.length})
                  </summary>
                  <ul className="mt-2 space-y-2">{closed.map(renderStep)}</ul>
                </details>
              )}
            </>
          )}
        </section>

        <aside className="min-w-0 space-y-4">
          <Card className="border-border">
            <CardContent className="space-y-3 p-4">
              <dl className="grid grid-cols-2 gap-3 lg:grid-cols-1">
                <Info label="Địa điểm">{plan.location || 'Chưa có'}</Info>
                <Info label="Thu hoạch">
                  {plan.harvest_date ? `${formatDateDdMm(plan.harvest_date)}${harvestText(plan.days_to_harvest)}` : 'Chưa đặt ngày'}
                </Info>
                {plan.last_safe_spray_date && (
                  <Info label="Hạn cuối phun thuốc">
                    {formatDateDdMm(plan.last_safe_spray_date)}
                    {plan.max_phi_days !== null && <span className="font-normal text-muted-foreground"> (cách ly {plan.max_phi_days} ngày)</span>}
                    <span className="block text-xs font-normal text-muted-foreground">
                      Tính theo thuốc phải chờ lâu nhất trong kế hoạch. Thuốc chờ ít ngày hơn thì được phun trễ hơn.
                    </span>
                  </Info>
                )}
                {plan.notes && <Info label="Ghi chú vườn">{plan.notes}</Info>}
              </dl>
              {plan.missing_fields.length > 0 && (
                <button
                  type="button"
                  onClick={() => setDialog({ kind: 'edit', focusField: plan.missing_fields[0] as 'harvest_date' | 'location' | 'plant' })}
                  className="flex w-full cursor-pointer items-start gap-2 rounded-lg border border-dashed border-amber-400 bg-amber-50/70 px-3 py-2 text-left text-xs font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/25 dark:text-amber-200"
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  Còn thiếu {plan.missing_fields.map((f) => MISSING_LABEL[f] || f).join(', ')}. Bấm để điền.
                </button>
              )}
            </CardContent>
          </Card>
          <Card className="border-border">
            <CardContent className="p-1.5">
              {plan.status === 'ACTIVE' &&
                tool(<CalendarClock className="h-4 w-4" />, 'Gợi ý lịch phun, bón', () => setDialog({ kind: 'schedule' }))}
              {tool(<Stethoscope className="h-4 w-4" />, 'Theo dõi bệnh', () => setDialog({ kind: 'timeline' }))}
              {tool(<History className="h-4 w-4" />, 'Lịch sử thay đổi, hoàn tác', () => setDialog({ kind: 'history' }))}
              {plan.status === 'ACTIVE' && (
                <>
                  {tool(<CheckCircle2 className="h-4 w-4" />, 'Kết thúc vụ (đã hái xong)', () => void setPlanStatus('DONE', 'Đã kết thúc vụ. Xem lại ở cuối trang "Lịch & kế hoạch".'))}
                  {tool(<Archive className="h-4 w-4" />, 'Cất kế hoạch', () => void setPlanStatus('ARCHIVED', 'Đã cất. Lấy ra lại ở cuối trang "Lịch & kế hoạch".'))}
                </>
              )}
              {tool(<Trash2 className="h-4 w-4" />, 'Xóa kế hoạch', () => setDialog({ kind: 'deletePlan' }), 'text-destructive hover:text-destructive')}
            </CardContent>
          </Card>
        </aside>
      </div>

      {dialog?.kind === 'step' && (
        <CarePlanStepDialog
          step={dialog.step}
          medicines={options.medicines}
          medicinesLoading={options.medicinesLoading}
          plan={plan}
          diseases={options.diseases}
          onClose={close}
          onAdd={async (payload) => {
            await write(() => addCarePlanStep(plan.id, { ...payload, row_version: plan.row_version }));
            toast.success('Đã thêm bước.');
          }}
          onUpdate={async (stepId, payload) => {
            await write(() => updateCarePlanStep(plan.id, stepId, { ...payload, row_version: plan.row_version }));
            toast.success('Đã lưu bước.');
          }}
        />
      )}
      <CarePlanEditor
        open={dialog?.kind === 'edit'}
        editingPlan={plan}
        plants={options.plants}
        diseases={options.diseases}
        medicines={options.medicines}
        hideSteps
        focusField={dialog?.kind === 'edit' ? dialog.focusField : undefined}
        onClose={close}
        onCreatePlan={createCarePlan}
        onUpdatePlan={async (id, payload) => {
          try {
            const next = await write(() => updateCarePlan(id, payload));
            toast.success('Đã lưu thông tin kế hoạch.');
            return next as CarePlan;
          } catch (err) {
            // Hộp soạn tự đóng khi gặp 409 nên phải báo ở ngoài
            const parsed = extractCarePlanError(err);
            if (parsed.status === 409) toast.error(parsed.detail);
            throw err;
          }
        }}
        onAddStep={addCarePlanStep}
        onDeleteStep={deleteCarePlanStep}
      />
      <CareScheduleDialog
        open={dialog?.kind === 'schedule'}
        plan={plan}
        medicines={options.medicines}
        onClose={close}
        onApplied={(next) => {
          queryClient.setQueryData(detailKey, next);
          changed();
        }}
      />
      <CarePlanHistoryDialog
        open={dialog?.kind === 'history'}
        plan={plan}
        onClose={close}
        onUndoRevision={(id, revisionId) => write(() => undoCarePlanRevision(id, revisionId))}
      />
      <CarePlanTimelineDialog open={dialog?.kind === 'timeline'} planId={plan.id} planTitle={plan.title} onClose={close} />

      <Dialog open={dialog?.kind === 'doneEarly'} onOpenChange={(next) => !next && !busy && close()}>
        <DialogContent className="border-border bg-card sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-base">Việc này chưa tới ngày</DialogTitle>
            <DialogDescription className="break-words">
              {dialog?.kind === 'doneEarly' && `"${dialog.step.title}" tới ${formatDateDdMm(dialog.step.scheduled_date)} mới tới ngày. Bạn đã làm xong rồi à?`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" disabled={busy} onClick={close}>Chưa làm</Button>
            <Button
              type="button"
              disabled={busy}
              onClick={() => {
                if (dialog?.kind === 'doneEarly') void setStatus(dialog.step, 'DONE').then(close);
              }}
            >
              Đã làm xong
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog?.kind === 'deleteStep' || dialog?.kind === 'deletePlan'} onOpenChange={(next) => !next && !busy && close()}>
        <DialogContent className="border-border bg-card sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-base">{dialog?.kind === 'deleteStep' ? 'Xóa bước này?' : 'Xóa kế hoạch này?'}</DialogTitle>
            <DialogDescription className="break-words">
              {dialog?.kind === 'deleteStep'
                ? `"${dialog.step.title}" sẽ bị xóa. Có thể lấy lại trong "Lịch sử thay đổi, hoàn tác".`
                : `"${plan.title}" và ${plan.steps.length} bước sẽ không còn trong vườn của bạn.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" disabled={busy} onClick={close}>
              Giữ lại
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => {
                if (dialog?.kind === 'deleteStep') {
                  const { step } = dialog;
                  void quick(() => deleteCarePlanStep(plan.id, step.id), 'Đã xóa bước.').then(close);
                } else {
                  void removePlan();
                }
              }}
            >
              Xóa
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
