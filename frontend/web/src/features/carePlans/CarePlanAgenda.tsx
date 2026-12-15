import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AtSign,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  GripVertical,
  Maximize2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  addDays,
  buildCalendarItems,
  buildDayMarks,
  calendarSignatures,
  firstChangedDate,
  planColorMap,
  weekDays,
  weekStart,
  type CalendarItem,
} from './calendar';
import { fetchPlanWeather } from './carePlanApi';
import { plantEmoji } from './plantEmoji';
import { TIME_OF_DAY_LABEL, formatDateDdMm, todayIso } from './scheduleText';
import { STEP_TYPE_META } from './stepMeta';
import {
  OPEN_METEO_URL,
  RAIN_ICON,
  RAIN_LABEL,
  describeWeather,
  needsOpenMeteoCredit,
  rainLevel,
  weatherFor,
  weatherLocations,
  type PlanWeatherSlots,
} from './weather';
import {
  CARE_PLAN_DRAG_MIME,
  type CarePlan,
  type CarePlanDragPayload,
  type CarePlanProposal,
  type CarePlanStep,
} from './types';

interface CarePlanAgendaProps {
  plans: CarePlan[];
  proposals: CarePlanProposal[];
  loaded: boolean;
  activePlanId?: string | null;
  activeStepId?: string | null;
  onAskStep: (plan: CarePlan, step: CarePlanStep) => void;
  onToggleStep: (planId: string, step: CarePlanStep) => Promise<void>;
  onOpenFullCalendar: () => void;
}

const WEEKDAY_VI = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const shortDate = (iso: string) => formatDateDdMm(iso).slice(0, 5);

function dayHeaderLabel(iso: string, today: string): string {
  const wd = WEEKDAY_VI[new Date(`${iso}T00:00:00Z`).getUTCDay()];
  const ddmm = shortDate(iso);
  if (iso === today) return `Hôm nay · ${wd}, ${ddmm}`;
  if (iso === addDays(today, 1)) return `Ngày mai · ${wd}, ${ddmm}`;
  return `${wd}, ${ddmm}`;
}

export const CarePlanAgenda: React.FC<CarePlanAgendaProps> = ({
  plans,
  proposals,
  loaded,
  activeStepId,
  onAskStep,
  onToggleStep,
  onOpenFullCalendar,
}) => {
  const today = todayIso();
  const [monday, setMonday] = useState(() => weekStart(today));
  const [planFilter, setPlanFilter] = useState<string>('ALL');
  const [showDone, setShowDone] = useState(false);
  const [weatherNote, setWeatherNote] = useState<string | null>(null);

  const visiblePlans = useMemo(
    () => (planFilter === 'ALL' ? plans : plans.filter((p) => p.id === planFilter)),
    [plans, planFilter]
  );
  const visibleProposals = useMemo(
    () => (planFilter === 'ALL' ? proposals : proposals.filter((p) => p.care_plan_id === planFilter)),
    [proposals, planFilter]
  );

  const colors = useMemo(() => planColorMap(plans), [plans]);
  const items = useMemo(
    () => buildCalendarItems(visiblePlans, visibleProposals),
    [visiblePlans, visibleProposals]
  );
  const marks = useMemo(() => buildDayMarks(visiblePlans), [visiblePlans]);
  const days = weekDays(monday);

  // Khi Lavi vừa thêm/dời bước, nhảy tới tuần có thay đổi để người dùng thấy ngay
  const knownDates = useRef<Map<string, string> | null>(null);
  useEffect(() => {
    if (!loaded) return;
    if (knownDates.current) {
      const changed = firstChangedDate(knownDates.current, items);
      if (changed) setMonday(weekStart(changed));
    }
    knownDates.current = calendarSignatures(items);
  }, [items, loaded]);

  // Dự báo thời tiết theo địa điểm (gom 1 dòng tóm tắt cho đầu mỗi ngày)
  const locations = useMemo(() => weatherLocations(visiblePlans), [visiblePlans]);
  const [weatherLocation, setWeatherLocation] = useState<string | null>(null);
  const activeLocation = locations.find((l) => l.location === weatherLocation) || locations[0] || null;
  const [weather, setWeather] = useState<PlanWeatherSlots | null>(null);

  useEffect(() => {
    setWeatherNote(null);
    if (!activeLocation) {
      setWeather(null);
      return;
    }
    let cancelled = false;
    fetchPlanWeather(activeLocation.planId)
      .then((data) => {
        if (!cancelled) setWeather(data);
      })
      .catch(() => {
        if (!cancelled) setWeather(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeLocation?.planId]);

  const filteredItems = useMemo(
    () => (showDone ? items : items.filter((item) => !(item.done || item.skipped))),
    [items, showDone]
  );
  const doneCount = useMemo(
    () => items.filter((item) => (item.done || item.skipped) && item.date && item.date >= days[0] && item.date <= days[6]).length,
    [items, days]
  );

  const activeDays = useMemo(() => {
    return days
      .map((date) => {
        const dayItems = filteredItems.filter((item) => item.date === date);
        const mark = marks[date];
        return { date, dayItems, mark };
      })
      .filter(({ date, dayItems, mark }) => {
        if (dayItems.length > 0) return true;
        if (mark && (mark.harvest.length > 0 || mark.lastSpray.length > 0)) return true;
        return date === today;
      });
  }, [days, filteredItems, marks, today]);

  const undated = useMemo(() => filteredItems.filter((item) => !item.date), [filteredItems]);
  const nextDate = useMemo(
    () =>
      filteredItems
        .map((item) => item.date)
        .filter((d): d is string => Boolean(d) && d > days[6])
        .sort()[0] ?? null,
    [filteredItems, days]
  );

  const dayWeatherSummary = (date: string) => {
    const morning = weatherFor(weather, date, 'SANG_SOM');
    const afternoon = weatherFor(weather, date, 'CHIEU_MAT');
    if (!morning && !afternoon) return null;
    const worse =
      morning && afternoon
        ? (afternoon.rain_probability_percent ?? 0) >= (morning.rain_probability_percent ?? 0)
          ? { slot: afternoon, label: 'Chiều' }
          : { slot: morning, label: 'Sáng' }
        : morning
          ? { slot: morning, label: 'Sáng' }
          : { slot: afternoon!, label: 'Chiều' };
    const level = rainLevel(worse.slot);
    const detailParts = [
      morning ? describeWeather(date, 'Sáng', morning) : null,
      afternoon ? describeWeather(date, 'Chiều', afternoon) : null,
    ].filter(Boolean);
    return {
      icon: RAIN_ICON[level],
      label: RAIN_LABEL[level],
      rainPct: Math.round(worse.slot.rain_probability_percent),
      level,
      tooltip: detailParts.join(' · '),
    };
  };

  const renderTaskRow = (item: CalendarItem) => {
    const meta = STEP_TYPE_META[item.type] || STEP_TYPE_META.NOTE;
    const plan = item.planId ? plans.find((p) => p.id === item.planId) || null : null;
    const step = plan?.steps.find((s) => s.id === item.stepId) || null;
    const color = item.planId ? colors[item.planId] : undefined;
    const isAttached = Boolean(step && activeStepId === step.id);
    const canDrag = Boolean(step && plan && !item.pending && !item.done);

    return (
      <div
        key={item.key}
        draggable={canDrag}
        onDragStart={(e) => {
          if (!plan || !step) return;
          const payload: CarePlanDragPayload = {
            kind: 'step',
            planId: plan.id,
            planTitle: plan.title,
            stepId: step.id,
            stepTitle: step.title,
          };
          e.dataTransfer.effectAllowed = 'copy';
          e.dataTransfer.setData(CARE_PLAN_DRAG_MIME, JSON.stringify(payload));
          e.dataTransfer.setData('text/plain', `${plan.title} › ${step.title}`);
        }}
        className={cn(
          'group flex items-start gap-2 rounded-xl border bg-card px-2.5 py-2 transition-colors',
          color?.chip,
          isAttached ? 'border-primary ring-1 ring-primary/40 bg-primary/5' : 'border-border/80 hover:border-primary/40',
          item.pending && 'border-dashed bg-amber-50/40 dark:bg-amber-950/15',
          (item.done || item.skipped) && 'opacity-60'
        )}
      >
        {plan && step && !item.pending ? (
          <button
            type="button"
            onClick={() => void onToggleStep(plan.id, step)}
            aria-label={item.done ? `Đánh dấu chưa xong: ${item.title}` : `Đánh dấu đã xong: ${item.title}`}
            className="mt-0.5 text-muted-foreground hover:text-primary shrink-0 focus:outline-hidden"
          >
            {item.done ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            ) : (
              <Circle className="h-4 w-4" />
            )}
          </button>
        ) : (
          <span className="mt-0.5 text-sm leading-none shrink-0" aria-hidden="true">
            {meta.icon}
          </span>
        )}

        <div className="min-w-0 flex-1 space-y-1">
          <div className={cn('text-xs font-medium text-foreground leading-snug', (item.done || item.skipped) && 'line-through')}>
            {item.title}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground">
            <span className="inline-flex items-center gap-1 rounded-md bg-muted/70 px-1.5 py-0.5 font-medium text-foreground/80">
              <span aria-hidden="true">{meta.icon}</span>
              {meta.label}
              {item.slot !== 'ALL_DAY' && ` · ${TIME_OF_DAY_LABEL[item.slot]}`}
            </span>

            {plans.length > 1 && (
              <span className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-background px-1.5 py-0.5 truncate max-w-[10.5rem]">
                <span aria-hidden="true">{plantEmoji(item.plantName)}</span>
                <span className="truncate">{item.planTitle}</span>
              </span>
            )}

            {item.productName && (
              <span className="truncate text-emerald-700 dark:text-emerald-300 font-medium">
                {item.productName}
              </span>
            )}
          </div>

          {(item.pending || item.rainMove) && (
            <div className="inline-flex items-center gap-1 text-[10.5px] font-medium text-amber-800 dark:text-amber-300">
              <AlertTriangle className="h-3 w-3 shrink-0" />
              <span>
                {item.rainMove
                  ? 'Đề xuất dời vì mưa'
                  : item.pending === 'add'
                    ? 'Đề xuất thêm (chưa áp dụng)'
                    : item.pending === 'move'
                      ? 'Đề xuất dời lịch (chưa áp dụng)'
                      : 'Đề xuất bỏ hoặc dời'}
              </span>
            </div>
          )}
        </div>

        {plan && step && !item.pending && (
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => onAskStep(plan, step)}
              title="Đính kèm @bước này vào khung chat"
              aria-label={`Đính kèm bước ${step.title} vào chat`}
              className={cn(
                'inline-flex items-center gap-0.5 rounded-lg border px-1.5 py-1 text-[10.5px] font-medium transition-colors focus:outline-hidden focus:ring-2 focus:ring-ring',
                isAttached
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border/80 bg-background text-muted-foreground hover:text-primary hover:border-primary/50'
              )}
            >
              <AtSign className="h-3 w-3" />
              <span>Hỏi</span>
            </button>
            {canDrag && (
              <GripVertical className="h-3.5 w-3.5 text-muted-foreground/50 hidden sm:block cursor-grab" />
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-2.5 text-xs">
      {/* Thanh lọc + Mở lịch tuần lớn */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          {plans.length > 1 && (
            <select
              aria-label="Lọc theo kế hoạch"
              value={planFilter}
              onChange={(e) => setPlanFilter(e.target.value)}
              className="h-7 max-w-[11rem] rounded-lg border border-border bg-background px-2 text-[11px] font-medium text-foreground"
            >
              <option value="ALL">Tất cả vườn ({plans.length})</option>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {plantEmoji(p.plant_name)} {p.title}
                </option>
              ))}
            </select>
          )}
          {doneCount > 0 && (
            <button
              type="button"
              onClick={() => setShowDone((v) => !v)}
              className={cn(
                'h-7 rounded-lg border px-2 text-[11px] font-medium transition-colors',
                showDone
                  ? 'border-primary/40 bg-primary/10 text-primary'
                  : 'border-border bg-background text-muted-foreground hover:text-foreground'
              )}
            >
              {showDone ? 'Ẩn việc xong' : `Việc xong (${doneCount})`}
            </button>
          )}
        </div>

        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={onOpenFullCalendar}
          className="h-7 gap-1 rounded-lg px-2 text-[11px] font-medium"
        >
          <Maximize2 className="h-3 w-3 text-primary" />
          <span>Lịch tuần lớn</span>
        </Button>
      </div>

      {/* Điều hướng tuần */}
      <div className="flex items-center justify-between rounded-xl border border-border/80 bg-muted/25 px-1.5 py-1">
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="h-6 w-6 rounded-lg"
          aria-label="Tuần trước"
          onClick={() => setMonday(addDays(monday, -7))}
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </Button>

        <div className="flex items-center gap-2">
          <span className="text-[11.5px] font-semibold text-foreground">
            {shortDate(days[0])} – {formatDateDdMm(days[6])}
          </span>
          {monday !== weekStart(today) && (
            <button
              type="button"
              onClick={() => setMonday(weekStart(today))}
              className="rounded-full border border-border bg-background px-2 py-0.5 text-[10px] font-medium hover:bg-muted"
            >
              Tuần này
            </button>
          )}
        </div>

        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="h-6 w-6 rounded-lg"
          aria-label="Tuần sau"
          onClick={() => setMonday(addDays(monday, 7))}
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </Button>
      </div>

      {/* Chọn địa điểm xem thời tiết nếu có nhiều vườn khác vùng */}
      {locations.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-1 px-0.5 text-[10.5px] text-muted-foreground">
          <div className="flex items-center gap-1.5">
            <span>Thời tiết:</span>
            {locations.length > 1 ? (
              <select
                aria-label="Xem dự báo tại"
                value={activeLocation?.location ?? ''}
                onChange={(e) => setWeatherLocation(e.target.value)}
                className="h-6 max-w-[10.5rem] rounded border border-border bg-background px-1.5 text-[10.5px] text-foreground"
              >
                {locations.map((l) => (
                  <option key={l.location} value={l.location}>
                    {l.location}
                  </option>
                ))}
              </select>
            ) : (
              <span className="font-medium text-foreground">{activeLocation?.location}</span>
            )}
          </div>
          {needsOpenMeteoCredit(weather) && (
            <a
              href={OPEN_METEO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-2 hover:text-foreground"
            >
              Open-Meteo
            </a>
          )}
        </div>
      )}

      {weatherNote && (
        <div className="rounded-xl border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-[11px] text-sky-950 dark:border-sky-900 dark:bg-sky-950/30 dark:text-sky-100">
          {weatherNote}
        </div>
      )}

      {/* Danh sách gom nhóm theo ngày */}
      {activeDays.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-muted/20 px-3 py-5 text-center text-[11px] text-muted-foreground space-y-1.5">
          <p>Tuần này chưa có việc nào cần làm.</p>
          {nextDate && (
            <button
              type="button"
              onClick={() => setMonday(weekStart(nextDate))}
              className="font-semibold text-primary hover:underline"
            >
              Đi tới việc kế tiếp ({formatDateDdMm(nextDate)})
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {activeDays.map(({ date, dayItems, mark }) => {
            const w = dayWeatherSummary(date);
            const isToday = date === today;
            return (
              <section key={date} className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 px-0.5">
                  <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                    <span
                      className={cn(
                        'inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold',
                        isToday
                          ? 'bg-primary text-primary-foreground'
                          : 'bg-muted text-foreground'
                      )}
                    >
                      {dayHeaderLabel(date, today)}
                    </span>
                    {mark?.harvest.map((t) => (
                      <span
                        key={`h-${t}`}
                        title={`Thu hoạch: ${t}`}
                        className="inline-flex items-center gap-0.5 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200"
                      >
                        🧺 {plans.length > 1 ? t : 'Thu hoạch'}
                      </span>
                    ))}
                    {mark?.lastSpray.map((t) => (
                      <span
                        key={`s-${t}`}
                        title={`Hạn cuối phun thuốc: ${t}`}
                        className="inline-flex items-center gap-0.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-900 dark:bg-amber-950/50 dark:text-amber-200"
                      >
                        ⛔ Hạn phun{plans.length > 1 ? ` · ${t}` : ''}
                      </span>
                    ))}
                  </div>

                  {w && (
                    <button
                      type="button"
                      onClick={() => setWeatherNote((prev) => (prev === w.tooltip ? null : w.tooltip))}
                      title={w.tooltip}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] shrink-0 transition-colors',
                        w.level === 'rain'
                          ? 'border-sky-300 bg-sky-100/80 text-sky-950 dark:border-sky-800 dark:bg-sky-950/50 dark:text-sky-100'
                          : 'border-border/80 bg-background text-muted-foreground hover:text-foreground'
                      )}
                    >
                      <span aria-hidden="true">{w.icon}</span>
                      <span className="tabular-nums font-medium">{w.rainPct}%</span>
                    </button>
                  )}
                </div>

                {dayItems.length > 0 ? (
                  <div className="space-y-1.5">{dayItems.map(renderTaskRow)}</div>
                ) : (
                  <p className="rounded-xl border border-dashed border-border/70 px-2.5 py-2 text-[11px] text-muted-foreground">
                    Không có việc cần làm hôm nay.
                    {nextDate && isToday && (
                      <>
                        {' '}
                        <button
                          type="button"
                          onClick={() => setMonday(weekStart(nextDate))}
                          className="font-medium text-primary hover:underline"
                        >
                          Xem việc sắp tới ({shortDate(nextDate)})
                        </button>
                      </>
                    )}
                  </p>
                )}
              </section>
            );
          })}
        </div>
      )}

      {undated.length > 0 && (
        <section className="space-y-1.5 pt-1 border-t border-border/60">
          <div className="px-0.5 text-[11px] font-semibold text-muted-foreground">
            Chưa xếp ngày ({undated.length}) — mở &ldquo;Lịch tuần lớn&rdquo; để kéo xếp ngày
          </div>
          <div className="space-y-1.5">{undated.map(renderTaskRow)}</div>
        </section>
      )}
    </div>
  );
};
