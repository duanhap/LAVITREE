import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, ChevronLeft, ChevronRight, Circle, MessageSquarePlus, Pencil } from 'lucide-react';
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
  type PlanColor,
} from './calendar';
import { extractCarePlanError, fetchPlanWeather } from './carePlanApi';
import { plantEmoji } from './plantEmoji';
import { TIME_OF_DAY_LABEL, formatDateDdMm, todayIso } from './scheduleText';
import { STEP_TYPE_META } from './stepMeta';
import {
  OPEN_METEO_URL,
  RAIN_ICON,
  RAIN_LABEL,
  chipRain,
  describeWeather,
  forecastDayCount,
  lookupWeather,
  needsOpenMeteoCredit,
  rainLevel,
  weatherFor,
  weatherLocations,
  type PlanWeatherSlots,
} from './weather';
import { rainDisplay } from './hubFilter';
import { CARE_PLAN_DRAG_MIME, type CarePlan, type CarePlanDragPayload, type CarePlanProposal, type CarePlanStep } from './types';

interface CarePlanCalendarProps {
  plans: CarePlan[];
  proposals: CarePlanProposal[];
  /** Đã tải xong lần đầu: dữ liệu đến sau đó mới tính là thay đổi */
  loaded: boolean;
  onAskStep: (plan: CarePlan, step: CarePlanStep) => void;
  onToggleStep: (planId: string, step: CarePlanStep) => Promise<void>;
  onMoveStep: (planId: string, stepId: string, date: string) => Promise<unknown>;
  /** TASK-76: mở trang chi tiết để sửa bước (khung chat không truyền). */
  onOpenPlan?: (plan: CarePlan) => void;
  /** TASK-70: dự báo đã có sẵn theo địa điểm (lịch chung): không gọi API thời tiết theo từng kế hoạch nữa. */
  weatherByLocation?: Record<string, PlanWeatherSlots>;
  /** TASK-70: tô viền trái mỗi việc theo màu của kế hoạch (lịch chung nhiều vườn). */
  planColors?: Record<string, PlanColor>;
  /** Việc vừa dời: lịch nhảy tới tuần đó và làm nổi việc ấy trong vài giây. Mỗi lần dời truyền một object mới. */
  focus?: { stepId: string; date: string } | null;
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
  onOpenPlan,
  weatherByLocation,
  planColors,
  focus,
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

  const [flashId, setFlashId] = useState<string | null>(null);
  useEffect(() => {
    if (!focus) return;
    setMonday(weekStart(focus.date));
    setFlashId(focus.stepId);
    const timer = setTimeout(() => setFlashId(null), 4000);
    return () => clearTimeout(timer);
  }, [focus]);

  // Dự báo mưa theo buổi: một địa điểm một lúc; nhiều địa điểm thì cho chọn
  const locations = useMemo(() => weatherLocations(plans), [plans]);
  const [weatherLocation, setWeatherLocation] = useState<string | null>(null);
  const activeLocation = locations.find((l) => l.location === weatherLocation) || locations[0] || null;
  // TASK-70: lịch chung nhiều địa điểm thì không hiện mưa của một nơi như thể cho mọi vườn: mỗi việc phun tự gắn mưa
  // theo địa điểm của kế hoạch đó. Khung chat (không truyền weatherByLocation) giữ như cũ.
  const rainMode = weatherByLocation ? rainDisplay(plans) : null;
  const perChipRain = rainMode === 'chip';
  const planLocation = useMemo(() => new Map(plans.map((p) => [p.id, p.location])), [plans]);
  const [weather, setWeather] = useState<PlanWeatherSlots | null>(null);
  const [weatherNote, setWeatherNote] = useState<string | null>(null);
  useEffect(() => {
    setWeatherNote(null);
    if (!activeLocation) {
      setWeather(null);
      return;
    }
    if (weatherByLocation) {
      setWeather(lookupWeather(weatherByLocation, activeLocation.location));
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
  }, [activeLocation?.planId, weatherByLocation]);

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
    const rain =
      perChipRain && weatherByLocation && item.planId && !item.done && !item.skipped
        ? chipRain(lookupWeather(weatherByLocation, planLocation.get(item.planId)), item.type, item.date, item.slot)
        : null;
    const rainText = rain ? `, dự báo ${RAIN_LABEL[rain.level].toLowerCase()} ${Math.round(rain.weather.rain_probability_percent)}% tại ${planLocation.get(item.planId as string)}` : '';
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
        aria-label={`${meta.label}: ${item.title}, ${item.planTitle}${item.pending ? `, ${PENDING_LABEL[item.pending]}` : ''}${item.rainMove ? ', đề xuất dời vì dự báo mưa' : ''}${rainText}`}
        title={`${item.title} · ${item.planTitle}${rainText}`}
        className={cn(
          'relative flex w-full min-w-0 flex-col items-center gap-0.5 rounded-md border px-0.5 py-1 text-xs leading-snug focus:outline-hidden focus:ring-2 focus:ring-ring @min-[520px]:flex-row @min-[520px]:gap-1 @min-[520px]:px-1.5',
          meta.className,
          item.planId && planColors?.[item.planId]?.chip,
          canDrag && 'cursor-grab active:cursor-grabbing',
          item.pending && 'border-dashed border-2',
          item.pending === 'remove' && 'opacity-50 line-through',
          (item.done || item.skipped) && 'opacity-50 line-through',
          selectedKey === item.key && 'ring-2 ring-primary',
          flashId !== null && item.stepId === flashId && !item.pending && 'ring-2 ring-primary ring-offset-2 ring-offset-card motion-safe:animate-pulse'
        )}
      >
        {item.rainMove && (
          <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-red-500 ring-1 ring-card" />
        )}
        {rain && (
          <span aria-hidden="true" className="absolute -left-1.5 -top-2 rounded-full bg-card px-px text-[12px] leading-none shadow-sm">{RAIN_ICON[rain.level]}</span>
        )}
        <span aria-hidden="true">{item.done ? '✅' : meta.icon}</span>
        <span className="@min-[520px]:hidden">{meta.short}</span>
        <span className="hidden min-w-0 flex-1 text-left @min-[520px]:line-clamp-2">
          {plans.length > 1 && <span aria-hidden="true">{plantEmoji(item.plantName)} </span>}
          {item.title}
        </span>
      </button>
    );
  };

  const cellWeather = (date: string, slot: CalendarSlot) =>
    slot === 'ALL_DAY' || perChipRain ? null : weatherFor(weather, date, slot);

  // Tô nhẹ ô có mưa để dễ tránh khi chọn ngày phun
  const cellTint = (date: string, slot: CalendarSlot) => {
    const w = cellWeather(date, slot);
    if (!w) return null;
    const level = rainLevel(w);
    return level === 'rain' ? 'bg-sky-100/70 dark:bg-sky-950/40' : level === 'maybe' ? 'bg-sky-50/70 dark:bg-sky-950/20' : null;
  };

  const renderWeather = (date: string, slot: CalendarSlot, label: string) => {
    const w = cellWeather(date, slot);
    if (!w) return null;
    const text = describeWeather(date, label, w);
    return (
      <button
        type="button"
        onClick={() => setWeatherNote((prev) => (prev === text ? null : text))}
        title={text}
        aria-label={text}
        className="flex w-full items-center justify-center gap-0.5 rounded text-[9px] leading-none text-sky-900 dark:text-sky-200 hover:bg-sky-200/40 focus:outline-hidden focus:ring-2 focus:ring-ring"
      >
        <span aria-hidden="true">{RAIN_ICON[rainLevel(w)]}</span>
        <span className="tabular-nums">{Math.round(w.rain_probability_percent)}%</span>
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
                    cellTint(date, slot),
                    dropDate === date && 'bg-primary/10'
                  )}
                >
                  {renderWeather(date, slot, label)}
                  {weekItems.filter((item) => item.date === date && item.slot === slot).map(renderChip)}
                </div>
              ))}
            </React.Fragment>
          ))}
        </div>
      </div>

      {weatherNote && (
        <p className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-[11px] text-sky-950 dark:border-sky-900 dark:bg-sky-950/30 dark:text-sky-100" aria-live="polite">
          {weatherNote}
        </p>
      )}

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
                {selected.rainMove
                  ? 'Đề xuất dời vì dự báo mưa. Chưa đổi cho tới khi bạn bấm "Dời" ở mục Dời lịch vì dự báo mưa.'
                  : `${PENDING_LABEL[selected.pending]}. Chưa lưu cho tới khi bạn bấm Áp dụng.`}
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
              {onOpenPlan && (
                <Button type="button" size="sm" variant="outline" className="h-7 gap-1 px-2 text-[11px]" onClick={() => onOpenPlan(selectedPlan)}>
                  <Pencil className="h-3.5 w-3.5" /> Mở kế hoạch
                </Button>
              )}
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

      {plans.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[10.5px] leading-relaxed text-muted-foreground">
          {locations.length === 0 ? (
            <span>Thêm địa điểm cho kế hoạch để xem dự báo mưa theo buổi.</span>
          ) : perChipRain ? (
            <>
              <span>Chọn một địa điểm để xem dự báo mưa theo buổi. Lúc này 🌦️ / 🌧️ trên việc phun là dự báo tại chính vườn đó.</span>
              {Object.values(weatherByLocation ?? {}).some((w) => needsOpenMeteoCredit(w)) && (
                <a href={OPEN_METEO_URL} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-foreground">
                  Weather data by Open-Meteo.com
                </a>
              )}
            </>
          ) : (
            <>
              <span>Dự báo mưa {forecastDayCount(weather) || 5} ngày tại</span>
              {locations.length > 1 && !weatherByLocation ? (
                <select
                  aria-label="Xem dự báo tại"
                  value={activeLocation?.location ?? ''}
                  onChange={(e) => setWeatherLocation(e.target.value)}
                  className="h-6 max-w-[11rem] rounded border border-border bg-background px-1 text-[10.5px] text-foreground"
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
              <span>
                ☀️ Khô · 🌦️ Có thể mưa · 🌧️ Mưa
                {weather?.is_simulated ? ' · đang là số liệu mô phỏng' : ''}
                {weather && !weather.available ? ' · chưa lấy được dự báo' : ''}
              </span>
              {needsOpenMeteoCredit(weather) && (
                <a href={OPEN_METEO_URL} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-foreground">
                  Weather data by Open-Meteo.com
                </a>
              )}
            </>
          )}
        </div>
      )}

      <p className="text-[10.5px] leading-relaxed text-muted-foreground">
        💧 Phun · 🌱 Bón · ✂️ Canh tác · 🔍 Kiểm tra · 🧺 Thu hoạch · ⛔ Hạn cuối phun. Viền đứt là đề xuất chưa áp dụng, chấm đỏ là đề xuất dời vì mưa.
        Bấm vào việc để xem, kéo sang ngày khác để dời.
      </p>
    </div>
  );
};
