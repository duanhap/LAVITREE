import React from 'react';
import { Link } from 'react-router-dom';
import { Bell, CalendarDays, Check, ChevronRight, MapPin, MessageSquarePlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { formatDateDdMm, TIME_OF_DAY_LABEL } from '@/features/carePlans/scheduleText';
import { STEP_TYPE_META } from '@/features/carePlans/stepMeta';
import type { CarePlan, CarePlanStep } from '@/features/carePlans/types';
import { RAIN_ICON, RAIN_LABEL, rainLevel, type LocationWeather, type PartOfDayWeather } from '@/features/carePlans/weather';
import { cn } from '@/lib/utils';
import { stepsOfToday, upcomingSteps } from './gardenNav';

interface Props {
  plans: CarePlan[];
  today: string;
  weather: LocationWeather[];
  alertCount: number;
  onToggleStep: (planId: string, step: CarePlanStep) => Promise<void>;
  askUrl: (plan: CarePlan, step?: CarePlanStep | null) => string;
}

const UPCOMING_LIMIT = 6;

const Part: React.FC<{ label: string; part: PartOfDayWeather | null | undefined }> = ({ label, part }) => (
  <span className="whitespace-nowrap">
    {label}: {part ? `${RAIN_ICON[rainLevel(part)]} ${RAIN_LABEL[rainLevel(part)]}` : 'chưa có dự báo'}
  </span>
);

/** TASK-75: mục "Hôm nay", trả lời câu "hôm nay tôi phải làm gì". */
export const GardenToday: React.FC<Props> = ({ plans, today, weather, alertCount, onToggleStep, askUrl }) => {
  const todays = stepsOfToday<CarePlanStep, CarePlan>(plans, today);
  const upcoming = upcomingSteps<CarePlanStep, CarePlan>(plans, today);
  const forecasts = weather
    .filter((w) => w.available)
    .map((w) => ({ location: w.location, simulated: w.is_simulated, day: w.days.find((d) => d.date.slice(0, 10) === today) }))
    .filter((w) => w.day?.morning || w.day?.afternoon);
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
      {alertCount > 0 && (
        <Link
          to="/garden/alerts"
          className="flex min-h-11 items-center gap-2.5 rounded-xl border border-amber-300 bg-amber-50/80 px-3.5 py-2.5 text-sm font-medium text-amber-950 hover:border-amber-400 dark:border-amber-800 dark:bg-amber-950/25 dark:text-amber-100"
        >
          <Bell className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
          <span className="min-w-0 flex-1">Có {alertCount} việc của vườn cần bạn xem</span>
          <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
        </Link>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-5">
        <section aria-labelledby="today-tasks" className="min-w-0 space-y-2 lg:col-span-3">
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
                    </div>
                    {!done && (
                      <Button asChild size="sm" variant="ghost" className="h-9 shrink-0 text-xs">
                        <Link to={askUrl(plan, step)}>
                          <MessageSquarePlus className="mr-1 h-3.5 w-3.5" /> Hỏi Lavi
                        </Link>
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <div className="min-w-0 space-y-5 lg:col-span-2">
          {forecasts.length > 0 && (
            <section aria-labelledby="today-weather" className="space-y-2">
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
                      <p className="flex flex-wrap gap-x-4 gap-y-0.5 text-muted-foreground">
                        <Part label="Sáng" part={f.day?.morning} />
                        <Part label="Chiều" part={f.day?.afternoon} />
                      </p>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </section>
          )}

          <section aria-labelledby="today-next" className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h2 id="today-next" className="text-base font-bold text-foreground">7 ngày tới</h2>
              <Link to="/garden/plans" className="inline-flex min-h-9 items-center gap-1 text-xs font-semibold text-primary hover:underline">
                <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" /> Xem lịch tuần
              </Link>
            </div>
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
