import React from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Circle,
  MapPin,
  MessageSquarePlus,
  Pencil,
  ShieldAlert,
  Sprout,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { CarePlan, CarePlanStep, CarePlanStepType } from './types';

interface CarePlanCardProps {
  plan: CarePlan;
  isActive: boolean;
  onAskLavi: (plan: CarePlan) => void;
  onEdit: (plan: CarePlan) => void;
  onDelete: (plan: CarePlan) => void;
  onToggleStep: (planId: string, step: CarePlanStep) => void;
  onClickMissingField: (plan: CarePlan, field: string) => void;
}

const STEP_TYPE_LABEL: Record<CarePlanStepType, string> = {
  SPRAY: 'Phun thuốc',
  CULTURAL: 'Canh tác',
  RECHECK: 'Kiểm tra lại',
  HARVEST: 'Thu hoạch',
  NOTE: 'Ghi chú',
};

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

export const CarePlanCard: React.FC<CarePlanCardProps> = ({
  plan,
  isActive,
  onAskLavi,
  onEdit,
  onDelete,
  onToggleStep,
  onClickMissingField,
}) => {
  const daysText =
    plan.days_to_harvest === null || plan.days_to_harvest === undefined
      ? null
      : plan.days_to_harvest > 0
        ? `còn ${plan.days_to_harvest} ngày`
        : plan.days_to_harvest === 0
          ? 'hôm nay thu hoạch'
          : `quá hạn ${Math.abs(plan.days_to_harvest)} ngày`;

  return (
    <article
      className={cn(
        'rounded-xl border bg-card p-3 space-y-2.5 text-xs transition-all',
        isActive
          ? 'border-primary ring-1 ring-primary/30 shadow-xs'
          : 'border-border hover:border-border/80'
      )}
    >
      {/* Tiêu đề & nhãn đang hỏi */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-semibold text-sm text-foreground leading-snug truncate">
            {plan.title}
          </h3>
          {(plan.plant_name || plan.disease_name_vi) && (
            <div className="flex items-center gap-1 text-[11px] text-muted-foreground mt-0.5 flex-wrap">
              <Sprout className="w-3 h-3 text-primary shrink-0" />
              {plan.plant_name && <span>{plan.plant_name}</span>}
              {plan.plant_name && plan.disease_name_vi && <span>·</span>}
              {plan.disease_name_vi && <span className="truncate">{plan.disease_name_vi}</span>}
            </div>
          )}
        </div>
        {isActive && (
          <Badge variant="secondary" className="text-[10px] shrink-0 bg-primary/10 text-primary border-primary/20">
            Đang hỏi
          </Badge>
        )}
      </div>

      {/* Địa điểm & Ngày thu hoạch */}
      <div className="space-y-1 text-[11px] text-muted-foreground">
        {plan.location && (
          <div className="flex items-center gap-1.5">
            <MapPin className="w-3 h-3 shrink-0 text-primary" />
            <span className="truncate">{plan.location}</span>
          </div>
        )}
        {plan.harvest_date && (
          <div className="flex items-center gap-1.5">
            <Calendar className="w-3 h-3 shrink-0 text-primary" />
            <span>
              Thu hoạch: <strong className="text-foreground">{formatDateDdMm(plan.harvest_date)}</strong>
              {daysText ? ` (${daysText})` : ''}
            </span>
          </div>
        )}
      </div>

      {/* Ngày cuối được phun thuốc (màu cảnh báo từ theme token, không hardcode hex) */}
      {plan.last_safe_spray_date && (
        <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-2.5 py-1.5 text-[11px] text-amber-900 dark:text-amber-200 flex items-center gap-1.5 font-medium">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
          <span>
            Ngày cuối được phun thuốc:{' '}
            <strong>{formatDateDdMm(plan.last_safe_spray_date)}</strong>
            {plan.max_phi_days !== null && ` (PHI ${plan.max_phi_days} ngày)`}
          </span>
        </div>
      )}

      {/* Cảnh báo PHI / thuốc không còn được phép */}
      {plan.phi_warnings && plan.phi_warnings.length > 0 && (
        <div className="space-y-1">
          {plan.phi_warnings.map((w, idx) => (
            <div
              key={`${w.code}-${w.step_id || idx}`}
              className={cn(
                'rounded-lg border px-2.5 py-1.5 text-[11px] flex items-start gap-1.5 leading-snug',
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

      {/* Chip thông tin còn thiếu */}
      {plan.missing_fields && plan.missing_fields.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {plan.missing_fields.map((field) => {
            const label = MISSING_FIELD_LABEL[field] || field;
            return (
              <button
                key={field}
                type="button"
                onClick={() => onClickMissingField(plan, field)}
                aria-label={`Hỏi Lavi bổ sung ${label} cho ${plan.title}`}
                className="inline-flex items-center gap-1 rounded-full border border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/30 px-2 py-0.5 text-[10px] font-medium text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40 focus:outline-hidden focus:ring-2 focus:ring-ring transition-colors"
              >
                <span>Thiếu: {label}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Danh sách các bước */}
      {plan.steps && plan.steps.length > 0 && (
        <div className="border-t border-border/70 pt-2 space-y-1.5">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            Các bước ({plan.steps.filter((s) => s.status === 'DONE').length}/{plan.steps.length})
          </div>
          <ul className="space-y-1">
            {plan.steps.map((step) => {
              const isDone = step.status === 'DONE';
              const isSkipped = step.status === 'SKIPPED';
              return (
                <li key={step.id} className="flex items-start gap-2 text-[11px]">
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
                    <span
                      className={cn(
                        'text-foreground',
                        (isDone || isSkipped) && 'line-through text-muted-foreground'
                      )}
                    >
                      {step.title}
                    </span>
                    <div className="text-[10px] text-muted-foreground flex items-center gap-1.5 flex-wrap mt-0.5">
                      <span>{STEP_TYPE_LABEL[step.step_type] || step.step_type}</span>
                      {step.scheduled_date && <span>· {formatDateDdMm(step.scheduled_date)}</span>}
                      {step.product_name && (
                        <span className={cn(step.product_is_allowed === false && 'text-destructive font-medium')}>
                          · {step.product_name}
                          {step.product_phi_days !== null ? ` (PHI ${step.product_phi_days}n)` : ''}
                        </span>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Thanh hành động */}
      <div className="flex items-center gap-1.5 pt-1 border-t border-border/60">
        <Button
          type="button"
          size="sm"
          variant={isActive ? 'default' : 'outline'}
          onClick={() => onAskLavi(plan)}
          aria-label={`Hỏi Lavi về kế hoạch ${plan.title}`}
          className="h-7 flex-1 text-[11px] gap-1"
        >
          <MessageSquarePlus className="w-3 h-3" />
          <span>{isActive ? 'Đang hỏi Lavi' : 'Hỏi Lavi'}</span>
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onEdit(plan)}
          aria-label={`Sửa kế hoạch ${plan.title}`}
          className="h-7 px-2 text-[11px] gap-1"
        >
          <Pencil className="w-3 h-3" />
          <span>Sửa</span>
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => {
            if (window.confirm(`Xóa kế hoạch "${plan.title}"?`)) {
              onDelete(plan);
            }
          }}
          aria-label={`Xóa kế hoạch ${plan.title}`}
          className="h-7 px-2 text-[11px] text-muted-foreground hover:text-destructive"
        >
          <Trash2 className="w-3 h-3" />
        </Button>
      </div>
    </article>
  );
};
