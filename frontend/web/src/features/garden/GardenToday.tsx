import React from 'react';
import { Link } from 'react-router-dom';
import { Bell, CalendarDays, Check, ListChecks, MapPin, MessageSquarePlus, Sprout, UserCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { formatDateDdMm, TIME_OF_DAY_LABEL } from '@/features/carePlans/scheduleText';
import { STEP_TYPE_META } from '@/features/carePlans/stepMeta';
import { asksIfRecovered } from '@/features/carePlans/stillSick';
import type { CarePlan, CarePlanStep } from '@/features/carePlans/types';
import { RAIN_ICON, RAIN_LABEL, rainLevel, weatherKey, weatherOfPlans, type LocationWeather, type PartOfDayWeather } from '@/features/carePlans/weather';
import { cn } from '@/lib/utils';
import { stepsOfToday, upcomingSteps } from './gardenNav';
import { StillSickRow } from './StillSickRow';

interface Props {
  plans: CarePlan[];
  today: string;
  weather: LocationWeather[];
  noticeCount: number;
  expertUnread: number;
  notices: React.ReactNode;
  calendar: React.ReactNode;
  onToggleStep: (planId: string, step: CarePlanStep) => Promise<void>;
  askUrl: (plan: CarePlan, step?: CarePlanStep | null) => string;
}

const UPCOMING_LIMIT = 4;

const Part: React.FC<{ label: string; part: PartOfDayWeather }> = ({ label, part }) => (
  <span className="whitespace-nowrap">
    {label}: {RAIN_ICON[rainLevel(part)]} {RAIN_LABEL[rainLevel(part)]}
  </span>
);

interface TileProps {
  icon: React.ElementType;
  value: number | string;
  label: string;
  to: string;
  alert?: boolean;
}

const Tile: React.FC<TileProps> = ({ icon: Icon, value, label, to, alert }) => {
  const className = cn(
    'flex min-w-0 flex-col items-center gap-0.5 rounded-xl border bg-card px-1.5 py-2.5 text-center hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-row sm:gap-3 sm:px-4 sm:py-3 sm:text-left',
    alert ? 'border-red-300 dark:border-red-800' : 'border-border'
  );
  const body = (
    <>
      <Icon className={cn('hidden h-5 w-5 shrink-0 sm:block', alert ? 'text-red-600' : 'text-primary')} aria-hidden="true" />
      <span className="min-w-0">
        <span className={cn('block text-xl font-bold leading-tight tabular-nums', alert ? 'text-red-600' : 'text-foreground')}>{value}</span>
        <span className="block text-[11px] leading-tight text-muted-foreground sm:text-xs">{label}</span>
      </span>
    </>
  );
  // Mục nằm ngay trên trang này thì chỉ cuộn tới, không đổi địa chỉ
  return to.startsWith('#') ? (
    <button type="button" className={cn(className, 'cursor-pointer')} onClick={() => document.getElementById(to.slice(1))?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
      {body}
    </button>
  ) : (
    <Link to={to} className={className}>{body}</Link>
  );
};

/** Trang tổng quan của vườn: việc cần xem, việc hôm nay, lịch tuần và thời tiết trên một trang. */
export const GardenToday: React.FC<Props> = ({
  plans,
  today,
  weather,
  noticeCount,
  expertUnread,
  notices,
  calendar,
  onToggleStep,
  askUrl,
}) => {
  const todays = stepsOfToday<CarePlanStep, CarePlan>(plans, today);
  const upcoming = upcomingSteps<CarePlanStep, CarePlan>(plans, today);
  const forecasts = weatherOfPlans(weather, plans)
    .filter((w) => w.available)
    .map((w) => ({ location: w.location, gardens: plans.filter((p) => weatherKey(p.location ?? '') === weatherKey(w.location)).map((p) => p.title), simulated: w.is_simulated, day: w.days.find((d) => d.date.slice(0, 10) === today) }))
    .filter((w) => w.day?.morning || w.day?.afternoon);
  const left = todays.filter(({ step }) => step.status !== 'DONE').length;
  const [busyId, setBusyId] = React.useState<string | null>(null);

  const toggle = async (planId: string, step: CarePlanStep) => {
    if (busyId) return;
    setBusyId(step.id);
    try {
      await onToggleStep(planId, step);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-4 gap-2 sm:gap-3">
        <Tile icon={Bell} value={noticeCount} label="Cần bạn xem" to="#can-xem" alert={noticeCount > 0} />
        <Tile icon={ListChecks} value={left} label="Việc hôm nay" to="#viec-hom-nay" />
        <Tile icon={Sprout} value={plans.length} label="Kế hoạch" to="/garden/plans" />
        <Tile icon={UserCheck} value={expertUnread} label="Tin chuyên gia" to="/consultations" alert={expertUnread > 0} />
      </div>

      {/* Màn hẹp: một cột, việc cần xem lên đầu. Màn rộng: việc và lịch bên trái, thông báo nằm cạnh nên dời xong thấy lịch đổi ngay */}
      <div className="flex flex-col gap-5 xl:grid xl:grid-cols-3 xl:items-start">
        <div className="contents xl:col-span-2 xl:flex xl:min-w-0 xl:flex-col xl:gap-5">
        <section id="viec-hom-nay" aria-labelledby="today-tasks" className={cn('min-w-0 scroll-mt-32 space-y-2 xl:order-none', left > 0 ? 'order-1' : 'order-3')}>
          <h2 id="today-tasks" className="text-base font-bold text-foreground">Việc hôm nay</h2>
          {todays.length === 0 ? (
            <p className="rounded-xl border border-border bg-card px-3.5 py-4 text-sm text-muted-foreground">
              Hôm nay không có việc nào đến hạn.
            </p>
          ) : (
            <ul className="space-y-2">
              {todays.map(({ plan, step }) => {
                const done = step.status === 'DONE';
                return (
                  <li key={step.id} className="flex items-center gap-2 rounded-xl border border-border bg-card p-2 pr-2.5">
                    <button
                      type="button"
                      aria-pressed={done}
                      aria-label={`${done ? 'Bỏ đánh dấu xong' : 'Đánh dấu xong'}: ${step.title}`}
                      disabled={busyId !== null}
                      onClick={() => void toggle(plan.id, step)}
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
                    <div className="min-w-0 flex-1">
                      <p className={cn('break-words text-sm font-semibold text-foreground', done && 'text-muted-foreground line-through')}>
                        {(STEP_TYPE_META[step.step_type] || STEP_TYPE_META.NOTE).icon} {step.title}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        <Link to={`/garden/plans/${encodeURIComponent(plan.id)}`} className="hover:text-primary hover:underline">{plan.title}</Link>
                        {step.time_of_day ? ` · ${TIME_OF_DAY_LABEL[step.time_of_day]}` : ''}
                      </p>
                      {/* UAT 23/12: vòng tròn không có chữ nên bác Sáu không biết bấm để đánh dấu xong */}
                      {!done && (
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          <Button type="button" size="sm" className="h-9 text-xs" disabled={busyId !== null} onClick={() => void toggle(plan.id, step)}>
                            <Check className="mr-1 h-3.5 w-3.5" /> Đã làm xong
                          </Button>
                          <Button asChild size="sm" variant="outline" className="h-9 text-xs">
                            <Link to={askUrl(plan, step)}>
                              <MessageSquarePlus className="mr-1 h-3.5 w-3.5" /> Hỏi Lavi
                            </Link>
                          </Button>
                        </div>
                      )}
                      {done && (step.step_type === 'RECHECK' || step.step_type === 'SPRAY') && asksIfRecovered(plan, today) && (
                        <StillSickRow plan={plan} className="mt-1.5" />
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

          <section aria-labelledby="week-calendar" className="order-4 min-w-0 space-y-2 xl:order-none">
            <div className="flex items-center justify-between gap-2">
              <h2 id="week-calendar" className="text-base font-bold text-foreground">Lịch tuần</h2>
              <Link to="/garden/plans" className="inline-flex min-h-9 items-center gap-1 text-xs font-semibold text-primary hover:underline">
                <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" /> Lọc theo vườn
              </Link>
            </div>
            <Card className="border-border">
              <CardContent className="p-2.5 sm:p-3">{calendar}</CardContent>
            </Card>
          </section>
        </div>

        <div className="contents xl:flex xl:min-w-0 xl:flex-col xl:gap-5">
          <div className="order-2 min-w-0 xl:order-none">{notices}</div>
          {forecasts.length > 0 && (
            <section aria-labelledby="today-weather" className="order-5 space-y-2 xl:order-none">
              <h2 id="today-weather" className="text-base font-bold text-foreground">Dự báo mưa hôm nay</h2>
              <Card className="border-border">
                <CardContent className="divide-y divide-border p-0">
                  {forecasts.map((f) => (
                    <div key={f.location} className="space-y-1 px-3.5 py-2.5 text-xs">
                      <p className="flex items-center gap-1.5 font-semibold text-foreground">
                        <MapPin className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                        <span className="truncate">{f.location}</span>
                        {f.simulated && <span className="shrink-0 font-normal text-muted-foreground">(dữ liệu mẫu)</span>}
                      </p>
                      <p className="break-words text-muted-foreground">{f.gardens.join(', ')}</p>
                      {/* Buổi đã qua không còn dự báo: bỏ hẳn thay vì báo "chưa có" */}
                      <p className="flex flex-wrap gap-x-4 gap-y-0.5 text-foreground">
                        {f.day?.morning && <Part label="Sáng" part={f.day.morning} />}
                        {f.day?.afternoon && <Part label="Chiều" part={f.day.afternoon} />}
                      </p>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </section>
          )}

          <section aria-labelledby="today-next" className="order-6 space-y-2 xl:order-none">
            <h2 id="today-next" className="text-base font-bold text-foreground">7 ngày tới</h2>
            <Card className="border-border">
              <CardContent className="divide-y divide-border p-0">
                {upcoming.length === 0 ? (
                  <p className="px-3.5 py-4 text-sm text-muted-foreground">Chưa có việc nào trong 7 ngày tới.</p>
                ) : (
                  upcoming.slice(0, UPCOMING_LIMIT).map(({ plan, step, date }) => (
                    <Link key={step.id} to={`/garden/plans/${encodeURIComponent(plan.id)}`} className="flex items-center gap-3 px-3.5 py-2.5 text-xs hover:bg-muted/50">
                      <span className="w-10 shrink-0 font-semibold tabular-nums text-primary">{formatDateDdMm(date).slice(0, 5)}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium text-foreground">{step.title}</span>
                        <span className="block truncate text-muted-foreground">{plan.title}</span>
                      </span>
                    </Link>
                  ))
                )}
                {upcoming.length > UPCOMING_LIMIT && (
                  <p className="px-3.5 py-2 text-xs text-muted-foreground">Còn {upcoming.length - UPCOMING_LIMIT} việc nữa trong lịch tuần.</p>
                )}
              </CardContent>
            </Card>
          </section>
        </div>
      </div>
    </div>
  );
};
