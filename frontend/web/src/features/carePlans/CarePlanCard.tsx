import React, { useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Calendar,
  CalendarClock,
  CheckCircle2,
  ChevronUp,
  Circle,
  GripVertical,
  History,
  MapPin,
  MessageSquarePlus,
  MoreVertical,
  Pencil,
  Plus,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import {
  CARE_PLAN_DRAG_MIME,
  type CarePlan,
  type CarePlanDragPayload,
  type CarePlanStep,
} from './types';
import { plantEmoji } from './plantEmoji';
import { TIME_OF_DAY_LABEL } from './scheduleText';
import { STEP_TYPE_META } from './stepMeta';
import { doseLine, howLine } from './stepHow';

interface CarePlanCardProps {
  plan: CarePlan;
  isActive: boolean;
  /** Cất đi: rời khỏi lịch, thông báo và Lavi, lấy ra lại được */
  onArchive: (plan: CarePlan) => void;
  activeStepId?: string | null;
  onAskLavi: (plan: CarePlan) => void;
  onAskStep: (plan: CarePlan, step: CarePlanStep) => void;
  onEdit: (plan: CarePlan) => void;
  onViewHistory: (plan: CarePlan) => void;
  onSuggestSchedule: (plan: CarePlan) => void;
  onDelete: (plan: CarePlan) => void;
  onToggleStep: (planId: string, step: CarePlanStep) => void;
}

const MISSING_FIELD_LABEL: Record<string, string> = {
  harvest_date: 'ngày thu hoạch',
  location: 'địa điểm',
  plant: 'loài cây',
};

function formatDateDdMm(isoDate: string | null | undefined): string {
  if (!isoDate) return '';
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function writeDragPayload(e: React.DragEvent, payload: CarePlanDragPayload) {
  e.dataTransfer.effectAllowed = 'copy';
  e.dataTransfer.setData(CARE_PLAN_DRAG_MIME, JSON.stringify(payload));
  const fallbackText =
    payload.kind === 'step' && payload.stepTitle
      ? `${payload.planTitle} › ${payload.stepTitle}`
      : payload.planTitle;
  e.dataTransfer.setData('text/plain', fallbackText);
}

export const CarePlanCard: React.FC<CarePlanCardProps> = ({
  plan,
  isActive,
  onArchive,
  activeStepId,
  onAskLavi,
  onAskStep,
  onEdit,
  onViewHistory,
  onSuggestSchedule,
  onDelete,
  onToggleStep,
}) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const [isDraggingPlan, setIsDraggingPlan] = useState(false);
  const [draggingStepId, setDraggingStepId] = useState<string | null>(null);

  const totalSteps = plan.steps?.length || 0;
  const doneSteps = plan.steps?.filter((s) => s.status === 'DONE').length || 0;
  const progressPct = totalSteps > 0 ? Math.round((doneSteps / totalSteps) * 100) : 0;

  const daysText =
    plan.days_to_harvest === null || plan.days_to_harvest === undefined
      ? null
      : plan.days_to_harvest > 0
        ? `còn ${plan.days_to_harvest} ngày`
        : plan.days_to_harvest === 0
          ? 'thu hoạch hôm nay'
          : `quá hạn ${Math.abs(plan.days_to_harvest)} ngày`;

  const daysBadgeClass =
    plan.days_to_harvest === null || plan.days_to_harvest === undefined
      ? ''
      : plan.days_to_harvest <= 3
        ? 'border-destructive/40 bg-destructive/10 text-destructive'
        : plan.days_to_harvest <= 7
          ? 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200'
          : 'border-emerald-300/80 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200';

  const subtitle = [plan.plant_name || 'Chưa chọn cây', plan.disease_name_vi].filter(Boolean).join(' · ');
  const warningCount = (plan.phi_warnings?.length || 0) + (plan.schedule_warnings?.length || 0);

  const askButton = (
    <Button
      type="button"
      size="sm"
      variant={isActive ? 'default' : 'outline'}
      onClick={() => onAskLavi(plan)}
      aria-label={`Hỏi Lavi về kế hoạch ${plan.title}`}
      className="h-7.5 w-full text-[11px] gap-1.5 rounded-xl font-medium"
    >
      <MessageSquarePlus className="w-3.5 h-3.5" />
      <span>{isActive ? 'Đã gắn @ vào chat' : 'Gắn @ hỏi Lavi'}</span>
    </Button>
  );

  const handlePlanDragStart = (e: React.DragEvent<HTMLElement>) => {
    setIsDraggingPlan(true);
    writeDragPayload(e, {
      kind: 'plan',
      planId: plan.id,
      planTitle: plan.title,
    });
  };

  return (
    <article
      draggable
      onDragStart={handlePlanDragStart}
      onDragEnd={() => setIsDraggingPlan(false)}
      className={cn(
        'group relative rounded-2xl border bg-card transition-all overflow-hidden text-xs cursor-grab active:cursor-grabbing',
        isExpanded && 'col-span-2',
        isActive
          ? 'border-primary ring-2 ring-primary/20 shadow-sm'
          : 'border-border/90 hover:border-primary/40 shadow-2xs hover:shadow-xs',
        isDraggingPlan && 'opacity-55 scale-[0.99]'
      )}
    >
      {/* Thanh nhấn đầu thẻ khi đang được gắn hỏi Lavi */}
      {isActive && <div className="h-1 w-full bg-primary" />}

      <Button
        type="button"
        size="icon"
        variant="ghost"
        aria-label={`Cất đi: ${plan.title}`}
        title="Cất đi: bỏ khỏi lịch, thông báo và Lavi. Lấy ra lại ở trang Lịch & kế hoạch."
        onClick={() => onArchive(plan)}
        className="absolute right-8.5 top-1.5 z-10 h-7 w-7 rounded-lg text-muted-foreground"
      >
        <Archive className="w-4 h-4" />
      </Button>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label={`Tùy chọn cho kế hoạch ${plan.title}`}
            className="absolute right-1.5 top-1.5 z-10 h-7 w-7 rounded-lg text-muted-foreground"
          >
            <MoreVertical className="w-4 h-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          {plan.status === 'ACTIVE' && (
            <DropdownMenuItem className="text-xs gap-2" onSelect={() => onSuggestSchedule(plan)}>
              <CalendarClock className="w-3.5 h-3.5" /> Gợi ý lịch phun, bón
            </DropdownMenuItem>
          )}
          <DropdownMenuItem className="text-xs gap-2" onSelect={() => onEdit(plan)}>
            <Pencil className="w-3.5 h-3.5" /> Sửa kế hoạch
          </DropdownMenuItem>
          <DropdownMenuItem className="text-xs gap-2" onSelect={() => onViewHistory(plan)}>
            <History className="w-3.5 h-3.5" /> Lịch sử thay đổi
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="text-xs gap-2 text-destructive focus:text-destructive"
            onSelect={() => {
              // Đợi menu đóng hẳn rồi mới hỏi, tránh hộp thoại chặn lúc menu đang giữ con trỏ
              setTimeout(() => {
                if (window.confirm(`Xóa kế hoạch "${plan.title}"?`)) onDelete(plan);
              }, 0);
            }}
          >
            <Trash2 className="w-3.5 h-3.5" /> Xóa kế hoạch
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {!isExpanded && (
        <div className="flex h-full flex-col p-3 pt-4">
          <button
            type="button"
            aria-expanded={false}
            onClick={() => setIsExpanded(true)}
            className="flex flex-1 flex-col items-center gap-1 rounded-xl text-center focus:outline-hidden focus:ring-2 focus:ring-ring"
          >
            <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-muted text-3xl" aria-hidden="true">
              {plantEmoji(plan.plant_name)}
            </span>
            <span className="mt-1 line-clamp-2 text-[13px] font-bold leading-snug text-foreground break-words">{plan.title}</span>
            <span className="line-clamp-2 text-[11px] leading-snug text-muted-foreground">{subtitle}</span>
            {daysText && (
              <span className={cn('mt-1 rounded-full border px-2 py-0.5 text-[10px] font-medium', daysBadgeClass)}>
                <Calendar className="mr-1 inline w-3 h-3 align-[-2px]" aria-label="Thu hoạch" />
                {daysText}
              </span>
            )}
            <span className="mt-auto flex items-center gap-1.5 pt-1.5 text-[10px] text-muted-foreground">
              {totalSteps === 0 ? (
                'Chưa có bước nào'
              ) : doneSteps === totalSteps ? (
                <span className="font-semibold text-emerald-700 dark:text-emerald-300">Đã xong hết {totalSteps} bước</span>
              ) : (
                `Xong ${doneSteps}/${totalSteps} bước`
              )}
              {warningCount > 0 && (
                <span className="inline-flex items-center gap-0.5 font-semibold text-destructive">
                  <ShieldAlert className="w-3 h-3" />
                  {warningCount} cảnh báo
                </span>
              )}
            </span>
          </button>
          <div className="pt-2.5">{askButton}</div>
        </div>
      )}

      {isExpanded && (
      <div className="p-3.5 space-y-3">
        {isExpanded && (
          <div className="flex items-start gap-2 pr-14">
            <span className="text-2xl leading-none" aria-hidden="true">{plantEmoji(plan.plant_name)}</span>
            <div className="min-w-0 flex-1">
              <h3 className="font-bold text-[13px] text-foreground leading-snug break-words">{plan.title}</h3>
              <p className="mt-0.5 text-[11px] text-muted-foreground">{subtitle}</p>
            </div>
          </div>
        )}

        {/* Metadata pills: Địa điểm & Ngày thu hoạch */}
        {(plan.location || plan.harvest_date) && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {plan.location && (
              <div className="inline-flex items-center gap-1 rounded-lg bg-muted/60 border border-border/60 px-2 py-1 text-muted-foreground max-w-full">
                <MapPin className="w-3 h-3 shrink-0 text-primary" />
                <span className="truncate">{plan.location}</span>
              </div>
            )}
            {plan.harvest_date && (
              <div className="inline-flex items-center gap-1.5 rounded-lg bg-muted/60 border border-border/60 px-2 py-1 text-muted-foreground">
                <Calendar className="w-3 h-3 shrink-0 text-primary" />
                <span>
                  Thu hoạch: <strong className="text-foreground">{formatDateDdMm(plan.harvest_date)}</strong>
                </span>
                {daysText && (
                  <span
                    className={cn(
                      'rounded-full border px-1.5 py-0 text-[10px] font-medium',
                      daysBadgeClass
                    )}
                  >
                    {daysText}
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {/* Ghi chú ngắn của kế hoạch nếu có */}
        {plan.notes && (
          <p className="text-[11px] text-muted-foreground bg-muted/40 rounded-lg px-2.5 py-1.5 border border-border/50 leading-relaxed">
            {plan.notes}
          </p>
        )}

        {/* Ngày cuối được phun thuốc (PHI Safety Callout) */}
        {plan.last_safe_spray_date && (
          <div className="rounded-xl border border-amber-300/90 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/35 px-3 py-2 text-[11px] text-amber-950 dark:text-amber-100 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <div className="leading-snug">
              <span className="text-amber-800 dark:text-amber-300">Hạn cuối phun thuốc: </span>
              <strong className="font-bold">{formatDateDdMm(plan.last_safe_spray_date)}</strong>
              {plan.max_phi_days !== null && (
                <span className="text-amber-800/90 dark:text-amber-300/90">
                  {' '}
                  (cách ly {plan.max_phi_days} ngày)
                </span>
              )}
            </div>
          </div>
        )}

        {/* Cảnh báo PHI / thuốc không còn được phép */}
        {plan.phi_warnings && plan.phi_warnings.length > 0 && (
          <div className="space-y-1.5">
            {plan.phi_warnings.map((w, idx) => (
              <div
                key={`${w.code}-${w.step_id || idx}`}
                className={cn(
                  'rounded-xl border px-2.5 py-1.5 text-[11px] flex items-start gap-1.5 leading-snug',
                  w.code === 'MISSING_HARVEST_DATE'
                    ? 'border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/20 text-amber-900 dark:text-amber-200'
                    : 'border-destructive/40 bg-destructive/10 text-destructive'
                )}
              >
                <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{w.message}</span>
              </div>
            ))}
          </div>
        )}

        {/* TASK-49: cảnh báo quy tắc lịch (khoảng cách, số lần tối đa, ngày bận, trùng lịch) */}
        {plan.schedule_warnings && plan.schedule_warnings.length > 0 && (
          <div className="space-y-1.5">
            {plan.schedule_warnings.map((w, idx) => (
              <div
                key={`${w.code}-${w.step_id || idx}`}
                className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/20 text-amber-900 dark:text-amber-200 px-2.5 py-1.5 text-[11px] flex items-start gap-1.5 leading-snug"
              >
                <CalendarClock className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{w.message || w.code}</span>
              </div>
            ))}
          </div>
        )}

        {/* Chip thông tin còn thiếu (bấm để điền) */}
        {plan.missing_fields && plan.missing_fields.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {plan.missing_fields.map((field) => {
              const label = MISSING_FIELD_LABEL[field] || field;
              return (
                <button
                  key={field}
                  type="button"
                  onClick={() => onEdit(plan)}
                  aria-label={`Điền ${label} cho ${plan.title}`}
                  className="inline-flex items-center gap-1 rounded-full border border-dashed border-amber-400 dark:border-amber-700 bg-amber-50/70 dark:bg-amber-950/25 px-2.5 py-0.5 text-[10px] font-medium text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40 hover:border-solid focus:outline-hidden focus:ring-2 focus:ring-ring transition-all"
                >
                  <Plus className="w-2.5 h-2.5" />
                  <span>Thiếu: {label}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Tiến độ & Danh sách từng bước (mỗi bước kéo thả được + nút "Hỏi về bước này") */}
        {totalSteps > 0 && (
          <div className="border-t border-border/70 pt-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Lịch trình ({doneSteps}/{totalSteps} bước)
              </span>
              <div className="w-20 h-1.5 rounded-full bg-muted overflow-hidden">
                <div
                  className="h-full rounded-full bg-primary transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>

            <ul className="space-y-1.5">
              {plan.steps.map((step) => {
                const isDone = step.status === 'DONE';
                const isSkipped = step.status === 'SKIPPED';
                const isStepFocused = isActive && activeStepId === step.id;
                const typeMeta = STEP_TYPE_META[step.step_type] || STEP_TYPE_META.NOTE;

                return (
                  <li
                    key={step.id}
                    draggable
                    onDragStart={(e) => {
                      e.stopPropagation();
                      setDraggingStepId(step.id);
                      writeDragPayload(e, {
                        kind: 'step',
                        planId: plan.id,
                        planTitle: plan.title,
                        stepId: step.id,
                        stepTitle: step.title,
                      });
                    }}
                    onDragEnd={(e) => {
                      e.stopPropagation();
                      setDraggingStepId(null);
                    }}
                    className={cn(
                      'group/step flex items-start gap-1.5 rounded-xl border px-2 py-1.5 text-[11px] transition-all',
                      isStepFocused
                        ? 'border-primary/70 bg-primary/8 ring-1 ring-primary/20'
                        : 'border-border/60 bg-muted/25 hover:bg-muted/55 hover:border-border',
                      draggingStepId === step.id && 'opacity-50'
                    )}
                  >
                    <span
                      className="mt-1 text-muted-foreground/45 group-hover/step:text-muted-foreground cursor-grab active:cursor-grabbing shrink-0"
                      title="Kéo bước này vào khung chat để hỏi Lavi"
                      aria-hidden="true"
                    >
                      <GripVertical className="w-3 h-3" />
                    </span>

                    <button
                      type="button"
                      onClick={() => onToggleStep(plan.id, step)}
                      aria-label={`${isDone ? 'Bỏ đánh dấu xong' : 'Đánh dấu đã xong'} bước ${step.title}`}
                      className="mt-0.5 shrink-0 text-muted-foreground hover:text-primary focus:outline-hidden focus:ring-2 focus:ring-ring rounded"
                    >
                      {isDone ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-primary" />
                      ) : (
                        <Circle className="w-3.5 h-3.5" />
                      )}
                    </button>

                    <div className="min-w-0 flex-1 leading-snug">
                      <div
                        className={cn(
                          'font-medium text-foreground break-words',
                          (isDone || isSkipped) && 'line-through text-muted-foreground font-normal'
                        )}
                      >
                        {step.title}
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap mt-1">
                        <span
                          className={cn(
                            'inline-flex items-center rounded-md border px-1.5 py-0 text-[9.5px] font-medium',
                            typeMeta.className
                          )}
                        >
                          {typeMeta.label}
                        </span>
                        {step.scheduled_date && (
                          <span className="text-[10px] text-muted-foreground">
                            {formatDateDdMm(step.scheduled_date)}
                            {step.time_of_day ? ` · ${TIME_OF_DAY_LABEL[step.time_of_day]}` : ''}
                          </span>
                        )}
                      </div>
                      {step.product_name && (
                        <div
                          title={step.product_name}
                          className={cn(
                            // UAT2 P2: khung "Vườn của tôi" hẹp khi mở 3 cột: xuống dòng thay vì cắt tên thuốc
                            'text-[10px] text-muted-foreground mt-0.5 break-words',
                            step.product_is_allowed === false && 'text-destructive font-semibold'
                          )}
                        >
                          {step.step_type === 'FERTILIZE' ? 'Vật tư' : 'Thuốc'}: {step.product_name}
                          {step.product_phi_days !== null ? ` (cách ly ${step.product_phi_days} ngày)` : ''}
                        </div>
                      )}
                      {doseLine(step.step_type, step.dosage_text) && (
                        <div className="mt-0.5 line-clamp-2 break-words text-[11px] font-medium text-foreground/80" title={step.dosage_text ?? undefined}>
                          {doseLine(step.step_type, step.dosage_text)}
                        </div>
                      )}
                      {howLine(step.notes) && (
                        <div className="mt-0.5 line-clamp-2 break-words text-[11px] text-muted-foreground" title={step.notes ?? undefined}>
                          {howLine(step.notes)}
                        </div>
                      )}
                    </div>

                    {/* Nút "Hỏi về bước này" cho bàn phím / cảm ứng (bắt buộc theo TASK-39) */}
                    <button
                      type="button"
                      onClick={() => onAskStep(plan, step)}
                      aria-label={`Hỏi về bước này: ${step.title}`}
                      title="Hỏi Lavi về bước này"
                      className={cn(
                        'shrink-0 mt-0.5 p-1 rounded-lg transition-colors focus:outline-hidden focus:ring-2 focus:ring-ring',
                        isStepFocused
                          ? 'bg-primary text-primary-foreground'
                          : 'text-muted-foreground hover:text-primary hover:bg-primary/10'
                      )}
                    >
                      <MessageSquarePlus className="w-3.5 h-3.5" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {askButton}
        <button
          type="button"
          onClick={() => setIsExpanded(false)}
          className="flex w-full items-center justify-center gap-1 rounded-lg py-0.5 text-[11px] text-muted-foreground hover:text-foreground focus:outline-hidden focus:ring-2 focus:ring-ring"
        >
          <ChevronUp className="w-3.5 h-3.5" /> Thu gọn
        </button>
      </div>
      )}
    </article>
  );
};
