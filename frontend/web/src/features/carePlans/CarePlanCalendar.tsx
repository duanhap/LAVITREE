import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, ChevronLeft, ChevronRight, Circle, MessageSquarePlus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import {
  addDays,
  buildCalendarItems,
  buildDayMarks,
  calendarSignatures,
  firstChangedDate,
  weekDays,
  weekStart,
  type CalendarItem,
  type CalendarSlot,
} from './calendar';
import { extractCarePlanError } from './carePlanApi';
import { plantEmoji } from './plantEmoji';
import { TIME_OF_DAY_LABEL, formatDateDdMm, todayIso } from './scheduleText';
import { STEP_TYPE_META } from './stepMeta';
import { CARE_PLAN_DRAG_MIME, type CarePlan, type CarePlanDragPayload, type CarePlanProposal, type CarePlanStep } from './types';

interface CarePlanCalendarProps {
  plans: CarePlan[];
  proposals: CarePlanProposal[];
  /** Đã tải xong lần đầu: dữ liệu đến sau đó mới tính là thay đổi */
  loaded: boolean;
  onAskStep: (plan: CarePlan, step: CarePlanStep) => void;
  onToggleStep: (planId: string, step: CarePlanStep) => Promise<void>;
  onMoveStep: (planId: string, stepId: string, date: string) => Promise<unknown>;
}

const DAY_LABELS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const SLOTS: Array<{ slot: CalendarSlot; label: string }> = [
  { slot: 'SANG_SOM', label: 'Sáng' },
  { slot: 'CHIEU_MAT', label: 'Chiều' },
  { slot: 'ALL_DAY', label: 'Cả ngày' },
];
const PENDING_LABEL = { add: 'Lavi đề xuất thêm', move: 'Lavi đề xuất đổi thành', remove: 'Lavi đề xuất bỏ hoặc đổi' } as const;

const shortDate = (iso: string) => formatDateDdMm(iso).slice(0, 5);

export const CarePlanCalendar: React.FC<CarePlanCalendarProps> = ({
  plans,
  proposals,
  loaded,
  onAskStep,
  onToggleStep,
  onMoveStep,
}) => {
  const today = todayIso();
  const [monday, setMonday] = useState(() => weekStart(today));
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [dropDate, setDropDate] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);

  const items = useMemo(() => buildCalendarItems(plans, proposals), [plans, proposals]);
  const marks = useMemo(() => buildDayMarks(plans), [plans]);
  const days = weekDays(monday);
  const weekItems = items.filter((item) => item.date && item.date >= days[0] && item.date <= days[6]);
  const undated = items.filter((item) => !item.date);
  const nextDate = items
    .map((item) => item.date)
    .filter((date): date is string => Boolean(date) && (date as string) > days[6])
    .sort()[0];

  // Áp dụng đề xuất hoặc Lavi dời lịch: nhảy tới tuần có thay đổi để người dùng thấy ngay
  const knownDates = useRef<Map<string, string> | null>(null);
  useEffect(() => {
    if (!loaded) return;
    if (knownDates.current) {
      const changed = firstChangedDate(knownDates.current, items);
      if (changed) setMonday(weekStart(changed));
    }
    knownDates.current = calendarSignatures(items);
  }, [items, loaded]);

  const selected = items.find((item) => item.key === selectedKey) || null;
  const selectedPlan = selected?.planId ? plans.find((p) => p.id === selected.planId) || null : null;
  const selectedStep = selectedPlan?.steps.find((s) => s.id === selected?.stepId) || null;

  const moveStep = async (planId: string, stepId: string, date: string) => {
    if (moving) return;
    setMoving(true);
    try {
      await onMoveStep(planId, stepId, date);
      toast.success(`Đã dời sang ${formatDateDdMm(date)}.`);
    } catch (err) {
      const parsed = extractCarePlanError(err);
      // 409 đã được báo ở useCarePlans
      if (parsed.status !== 409) toast.error(parsed.detail);
    } finally {
      setMoving(false);
    }
  };

  const handleDrop = (e: React.DragEvent, date: string) => {
    setDropDate(null);
    const raw = e.dataTransfer.getData(CARE_PLAN_DRAG_MIME);
    if (!raw) return;
    e.preventDefault();
    try {
      const payload = JSON.parse(raw) as CarePlanDragPayload;
      if (payload.kind !== 'step' || !payload.stepId) return;
      const current = items.find((item) => item.stepId === payload.stepId && item.key === payload.stepId);
      if (current && current.date !== date) void moveStep(payload.planId, payload.stepId, date);
    } catch {
      // Dữ liệu kéo từ nơi khác: bỏ qua
    }
  };

  const renderChip = (item: CalendarItem) => {
    const meta = STEP_TYPE_META[item.type] || STEP_TYPE_META.NOTE;
    const canDrag = Boolean(item.stepId && item.planId && !item.pending && !item.done);
    return (
      <button
        key={item.key}
        type="button"
        draggable={canDrag}
        onDragStart={(e) => {
          const payload: CarePlanDragPayload = {
            kind: 'step',
            planId: item.planId as string,
            planTitle: item.planTitle,
            stepId: item.stepId as string,
            stepTitle: item.title,
          };
          e.dataTransfer.effectAllowed = 'copyMove';
          e.dataTransfer.setData(CARE_PLAN_DRAG_MIME, JSON.stringify(payload));
          e.dataTransfer.setData('text/plain', `${item.planTitle} › ${item.title}`);
        }}
        onClick={() => setSelectedKey((prev) => (prev === item.key ? null : item.key))}
        aria-pressed={selectedKey === item.key}
        aria-label={`${meta.label}: ${item.title}, ${item.planTitle}${item.pending ? `, ${PENDING_LABEL[item.pending]}` : ''}`}
        title={`${item.title} · ${item.planTitle}`}
        className={cn(
          'flex w-full min-w-0 flex-col items-center gap-0.5 rounded-md border px-0.5 py-1 text-[10px] leading-tight focus:outline-hidden focus:ring-2 focus:ring-ring @min-[520px]:flex-row @min-[520px]:gap-1 @min-[520px]:px-1.5',
          meta.className,
          canDrag && 'cursor-grab active:cursor-grabbing',
          item.pending && 'border-dashed border-2',
          item.pending === 'remove' && 'opacity-50 line-through',
          (item.done || item.skipped) && 'opacity-50 line-through',
          selectedKey === item.key && 'ring-2 ring-primary'
        )}
      >
        <span aria-hidden="true">{item.done ? '✅' : meta.icon}</span>
        <span className="@min-[520px]:hidden">{meta.short}</span>
        <span className="hidden min-w-0 flex-1 text-left @min-[520px]:line-clamp-2">
          {plans.length > 1 && <span aria-hidden="true">{plantEmoji(item.plantName)} </span>}
          {item.title}
        </span>
      </button>
    );
  };

  return (
    <div className="@container space-y-2.5 text-xs">
      <div className="flex items-center justify-between gap-1">
        <Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label="Tuần trước" onClick={() => setMonday(addDays(monday, -7))}>
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <div className="flex items-center gap-2">
          <span className="font-semibold text-foreground" aria-live="polite">
            {shortDate(days[0])} – {formatDateDdMm(days[6])}
          </span>
          {monday !== weekStart(today) && (
            <button type="button" onClick={() => setMonday(weekStart(today))} className="rounded-full border border-border px-2 py-0.5 text-[10px] hover:bg-muted focus:outline-hidden focus:ring-2 focus:ring-ring">
              Tuần này
            </button>
          )}
        </div>
        <Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label="Tuần sau" onClick={() => setMonday(addDays(monday, 7))}>
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>

      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="grid grid-cols-[2.4rem_repeat(7,minmax(0,1fr))]">
          <div className="border-b border-border bg-muted/40" />
          {days.map((date, index) => {
            const mark = marks[date];
            return (
              <div
                key={date}
                title={[
                  mark?.harvest.length ? `Thu hoạch: ${mark.harvest.join(', ')}` : '',
                  mark?.lastSpray.length ? `Hạn cuối phun thuốc: ${mark.lastSpray.join(', ')}` : '',
                ].filter(Boolean).join('\n') || undefined}
                className={cn(
                  'flex flex-col items-center border-b border-l border-border py-1 text-[10px]',
                  date === today ? 'bg-primary text-primary-foreground' : 'bg-muted/40 text-muted-foreground'
                )}
              >
                <span className="font-semibold">{DAY_LABELS[index]}</span>
                <span>{Number(date.slice(8))}</span>
                {mark && (
                  <span className="leading-none">
                    {mark.harvest.length > 0 && '🧺'}
                    {mark.lastSpray.length > 0 && '⛔'}
                  </span>
                )}
              </div>
            );
          })}
          {SLOTS.map(({ slot, label }) => (
            <React.Fragment key={slot}>
              <div className="flex items-center justify-center border-b border-border bg-muted/20 px-0.5 text-center text-[10px] text-muted-foreground">
                {label}
              </div>
              {days.map((date) => (
                <div
                  key={date}
                  onDragOver={(e) => {
                    if (!e.dataTransfer.types.includes(CARE_PLAN_DRAG_MIME)) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'copy';
                    if (dropDate !== date) setDropDate(date);
                  }}
                  onDragLeave={() => setDropDate(null)}
                  onDrop={(e) => handleDrop(e, date)}
                  className={cn(
                    'min-h-12 min-w-0 space-y-1 border-b border-l border-border/70 p-0.5',
                    dropDate === date && 'bg-primary/10'
                  )}
                >
                  {weekItems.filter((item) => item.date === date && item.slot === slot).map(renderChip)}
                </div>
              ))}
            </React.Fragment>
          ))}
        </div>
      </div>

      {selected && (
        <div className="space-y-2 rounded-xl border border-primary/30 bg-card p-2.5">
          <div>
            <p className="font-semibold text-foreground">
              <span aria-hidden="true">{(STEP_TYPE_META[selected.type] || STEP_TYPE_META.NOTE).icon}</span> {selected.title}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {plantEmoji(selected.plantName)} {selected.planTitle}
              {selected.date && ` · ${formatDateDdMm(selected.date)}`}
              {selected.slot !== 'ALL_DAY' && ` · ${TIME_OF_DAY_LABEL[selected.slot]}`}
            </p>
            {selected.pending && (
              <p className="mt-1 text-[11px] font-medium text-amber-800 dark:text-amber-300">
                {PENDING_LABEL[selected.pending]}. Chưa lưu cho tới khi bạn bấm Áp dụng.
              </p>
            )}
          </div>
          {selectedPlan && selectedStep && !selected.pending && (
            <div className="flex flex-wrap items-center gap-1.5">
              <Button type="button" size="sm" variant="outline" className="h-7 gap-1 px-2 text-[11px]" onClick={() => void onToggleStep(selectedPlan.id, selectedStep)}>
                {selected.done ? <Circle className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                {selected.done ? 'Chưa xong' : 'Đã làm xong'}
              </Button>
              <Button type="button" size="sm" variant="outline" className="h-7 gap-1 px-2 text-[11px]" onClick={() => onAskStep(selectedPlan, selectedStep)}>
                <MessageSquarePlus className="h-3.5 w-3.5" /> Hỏi Lavi
              </Button>
              {!selected.done && (
                <label className="flex items-center gap-1 text-[11px] text-muted-foreground">
                  Dời sang
                  <Input
                    type="date"
                    value={selected.date ?? ''}
                    disabled={moving}
                    onChange={(e) => {
                      const next = e.target.value;
                      // Gõ dở năm (0002, 0020...) cũng phát sự kiện: chỉ nhận ngày hợp lý
                      if (next >= '2020-01-01' && next !== selected.date) void moveStep(selectedPlan.id, selectedStep.id, next);
                    }}
                    className="h-7 w-32 text-[11px]"
                  />
                </label>
              )}
            </div>
          )}
        </div>
      )}

      {weekItems.length === 0 && (
        <p className="text-center text-[11px] text-muted-foreground">
          Tuần này không có việc.{' '}
          {nextDate && (
            <button type="button" onClick={() => setMonday(weekStart(nextDate))} className="font-medium text-primary hover:underline focus:outline-hidden focus:ring-2 focus:ring-ring">
              Xem việc kế tiếp ({shortDate(nextDate)})
            </button>
          )}
        </p>
      )}

      {undated.length > 0 && (
        <div className="space-y-1">
          <p className="text-[11px] text-muted-foreground">Chưa có ngày (kéo vào lịch để xếp):</p>
          <div className="grid grid-cols-6 gap-1 @min-[520px]:grid-cols-3">{undated.map(renderChip)}</div>
        </div>
      )}

      <p className="text-[10.5px] leading-relaxed text-muted-foreground">
        💧 Phun · 🌱 Bón · ✂️ Canh tác · 🔍 Kiểm tra · 🧺 Thu hoạch · ⛔ Hạn cuối phun. Viền đứt là đề xuất chưa áp dụng.
        Bấm vào việc để xem, kéo sang ngày khác để dời.
      </p>
    </div>
  );
};
