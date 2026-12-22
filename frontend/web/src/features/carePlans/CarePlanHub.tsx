import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, EyeOff, History, MapPin, MessageSquarePlus, Sprout } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { useAuth } from '@/context/AuthContext';
import { askLaviUrl } from './askUrl';
import { CarePlanCalendar } from './CarePlanCalendar';
import type { RainMoveResult } from './RainRecheckList';
import { CarePlanTimelineDialog } from '@/features/diagnose/components/CarePlanTimelineDialog';
import { findOverdueSteps } from '@/features/diagnose/recoveryHelpers';
import { calendarRange, nextTodoStep, planColorMap, slotPatch, type CalendarSlot } from './calendar';
import {
  applyCarePlanProposal,
  dismissCarePlanProposal,
  extractCarePlanError,
  fetchCareCalendar,
  fetchCarePlanProposals,
  fetchCarePlans,
  fetchRainRecheck,
  updateCarePlanStep,
  type CarePlanCalendarData,
} from './carePlanApi';
import { notifyCarePlansChanged } from './carePlanEvents';
import { patchStep, replacePlan } from './planCache';
import { isRainRecheck, noSafeDateWarnings, pendingRainMoves } from './rainRecheck';
import { formatDateDdMm, todayIso } from './scheduleText';
import { STEP_TYPE_META } from './stepMeta';
import { plantEmoji } from './plantEmoji';
import { weatherByLocation } from './weather';
import {
  ALL_LOCATIONS,
  groupLocations,
  loadHubFilter,
  plansAtLocation,
  pruneUnticked,
  resolveLocation,
  saveHubFilter,
  setTicked,
  visiblePlans,
  NO_LOCATION,
  shownCount,
  sprayDeadlineSoon,
  toggleHidden,
} from './hubFilter';
import type { CarePlan, CarePlanProposal, CarePlanStep } from './types';
import { GardenNotices } from '@/features/garden/GardenNotices';
import { GardenToday } from '@/features/garden/GardenToday';
import { overdueNoticeCount, pastHarvestPlans } from '@/features/garden/gardenNav';
import type { GardenView } from '@/features/garden/gardenNav';
import { useUnreadThreads } from '@/features/expert/useUnreadThreads';

const CARE_PLANS_KEY = ['carePlans'] as const;
/** Danh sách "Kế hoạch đang chạy" hiện trước bấy nhiêu thẻ, còn lại sau nút "Xem thêm". */
const PLAN_LIST_PREVIEW = 12;

const planUrl = (plan: CarePlan) => `/garden/plans/${encodeURIComponent(plan.id)}`;

const safeStorage = (): Storage | null => {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
};

/**
 * TASK-70, TASK-75: phần kế hoạch của "Vườn của tôi", mỗi mục trong menu hiện một phần:
 * "Tổng quan" (thông báo, việc hôm nay và lịch tuần trên một trang) và "Lịch & kế hoạch" (lọc, bật / tắt từng kế hoạch).
 * Dời hay đánh dấu việc thì sửa ngay dữ liệu trên màn hình rồi mới tải lại ngầm, vì tải cả lịch mất vài giây.
 */
export const CarePlanHub: React.FC<{ view: GardenView }> = ({ view }) => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const today = todayIso();
  const range = useMemo(() => calendarRange(today), [today]);

  const calendarQuery = useQuery({
    queryKey: [...CARE_PLANS_KEY, 'calendar', range.from, range.to],
    queryFn: () => fetchCareCalendar(range.from, range.to),
    // Khung chat đổi kế hoạch bằng state riêng: vào lại trang này luôn lấy bản mới (bỏ staleTime 5 phút mặc định)
    staleTime: 0,
  });
  const proposalsQuery = useQuery({
    queryKey: [...CARE_PLANS_KEY, 'proposals', 'PENDING'],
    queryFn: () => fetchCarePlanProposals('PENDING'),
    staleTime: 0,
  });

  const rainQuery = useQuery({
    queryKey: [...CARE_PLANS_KEY, 'rain-recheck'],
    queryFn: fetchRainRecheck,
    staleTime: 0,
    enabled: view === 'today',
  });

  // Kế hoạch đã kết thúc hoặc đã cất: không nằm trên lịch nhưng vẫn phải tìm lại được
  const closedQuery = useQuery({
    queryKey: [...CARE_PLANS_KEY, 'closed'],
    queryFn: async () => (await Promise.all([fetchCarePlans('DONE'), fetchCarePlans('ARCHIVED')])).flat(),
    staleTime: 0,
    enabled: view === 'plans',
  });
  const closedPlans = closedQuery.data ?? [];

  const plans = useMemo(() => calendarQuery.data?.plans ?? [], [calendarQuery.data]);
  const proposals = useMemo(() => proposalsQuery.data ?? [], [proposalsQuery.data]);

  const colors = useMemo(() => planColorMap(plans), [plans]);

  // Bộ lọc 2 cấp: địa điểm → tích từng kế hoạch. Ghi nhớ theo người dùng; lưu danh sách BỎ tích nên kế hoạch mới mặc định hiện.
  const [savedFilter] = useState(() => loadHubFilter(safeStorage(), userId));
  const [locationChoice, setLocationChoice] = useState<string>(savedFilter.location);
  const [unticked, setUnticked] = useState<Set<string>>(() => new Set(savedFilter.unticked));
  const groups = useMemo(() => groupLocations(plans), [plans]);
  const location = calendarQuery.data ? resolveLocation(locationChoice, groups) : locationChoice;
  const locationGroup = groups.find((g) => g.key === location) ?? null;
  const listPlans = plansAtLocation(plans, location);
  const shownPlans = visiblePlans(plans, location, unticked);
  // UAT 21/12: kế hoạch đã bấm ẩn (con mắt) cũng ẩn ở Tổng quan, "Cần bạn xem" và chuông, không chỉ ở lịch tuần
  const unhidden = useMemo(() => plans.filter((p) => !unticked.has(p.id)), [plans, unticked]);
  const otherProposals = proposals.filter((p) => !isRainRecheck(p) && !(p.care_plan_id && unticked.has(p.care_plan_id)));
  const overdueItems = findOverdueSteps(unhidden, today);
  const pastHarvest = pastHarvestPlans(unhidden, today);
  const shownRain = (planId: string) => !unticked.has(planId);
  const [showAllPlans, setShowAllPlans] = useState(false);
  // Thẻ bị ẩn nằm sau nút "Xem thêm" vẫn được đếm và báo ra
  const hiddenBelow = listPlans.slice(PLAN_LIST_PREVIEW).filter((p) => unticked.has(p.id)).length;
  const expertUnread = useUnreadThreads();
  const noticeCount =
    expertUnread +
    overdueNoticeCount(overdueItems, today) +
    pastHarvest.length +
    pendingRainMoves(rainQuery.data).filter((m) => shownRain(m.plan_id)).length +
    noSafeDateWarnings(rainQuery.data).filter((w) => shownRain(w.plan_id)).length +
    otherProposals.length;
  const [focus, setFocus] = useState<{ stepId: string; date: string } | null>(null);
  const [timelinePlan, setTimelinePlan] = useState<{ id: string; title: string } | null>(null);

  useEffect(() => {
    if (!calendarQuery.data) return;
    saveHubFilter(safeStorage(), userId, {
      location,
      unticked: pruneUnticked(unticked, plans.map((p) => p.id)),
    });
  }, [calendarQuery.data, location, unticked, plans, userId]);

  // Chọn một địa điểm: lấy riêng dự báo nơi đó, nên địa điểm thứ 6 trở đi vẫn có (Core dùng chung cache, cùng hạn mức)
  const weatherLocation = locationGroup && locationGroup.key !== NO_LOCATION ? locationGroup.label : null;
  const locationWeatherQuery = useQuery({
    queryKey: [...CARE_PLANS_KEY, 'location-weather', weatherLocation?.toLowerCase()],
    queryFn: () => fetchCareCalendar(today, today, weatherLocation as string),
    enabled: Boolean(weatherLocation),
    staleTime: 30 * 60_000,
  });
  const weatherMap = useMemo(
    () => ({
      ...weatherByLocation(calendarQuery.data?.weather),
      ...weatherByLocation(locationWeatherQuery.data?.weather),
    }),
    [calendarQuery.data, locationWeatherQuery.data]
  );

  // Khung vườn (GardenLayout) và khung chat nghe sự kiện này để tải lại ngầm
  const changed = notifyCarePlansChanged;
  const calendarKey = [...CARE_PLANS_KEY, 'calendar', range.from, range.to];
  const proposalsKey = [...CARE_PLANS_KEY, 'proposals', 'PENDING'];
  const editCalendar = (edit: (data: CarePlanCalendarData | undefined) => CarePlanCalendarData | undefined) =>
    queryClient.setQueryData<CarePlanCalendarData>(calendarKey, edit);
  const dropProposal = (id: string) =>
    queryClient.setQueryData<CarePlanProposal[]>(proposalsKey, (list) => list?.filter((p) => p.id !== id));
  // Lần tải cũ đang chạy mà về sau sẽ ghi đè ngày vừa đổi
  const stopLoading = () =>
    Promise.all([
      queryClient.cancelQueries({ queryKey: calendarKey }),
      queryClient.cancelQueries({ queryKey: proposalsKey }),
    ]);

  const applyProposal = async (id: string) => {
    const res = await applyCarePlanProposal(id);
    await stopLoading();
    editCalendar((data) => replacePlan(data, res.plan));
    dropProposal(id);
    toast.success('Đã áp dụng đề xuất vào kế hoạch.');
    changed();
    return res;
  };
  const dismissProposal = async (id: string) => {
    const res = await dismissCarePlanProposal(id);
    await stopLoading();
    dropProposal(id);
    toast.info('Đã bỏ qua đề xuất.');
    changed();
    return res;
  };
  const rainChanged = async ({ move, applied, plan }: RainMoveResult) => {
    if (applied) {
      const date = move.to_date.slice(0, 10);
      await stopLoading();
      editCalendar((data) => (plan ? replacePlan(data, plan) : patchStep(data, move.plan_id, move.step_id, { scheduled_date: date })));
      dropProposal(move.proposal_id);
      setFocus({ stepId: move.step_id, date });
    }
    changed();
  };

  /** Sửa ngay trên màn hình, gửi máy chủ, rồi lấy bản máy chủ trả về. Máy chủ từ chối thì trả lại như cũ. */
  const saveStep = async (planId: string, stepId: string, patch: Partial<Pick<CarePlanStep, 'scheduled_date' | 'status'>>, slot?: CalendarSlot) => {
    await stopLoading();
    const latest = queryClient.getQueryData<CarePlanCalendarData>(calendarKey);
    const plan = latest?.plans.find((p) => p.id === planId);
    editCalendar((data) => patchStep(data, planId, stepId, slot ? { ...patch, time_of_day: slot === 'ALL_DAY' ? null : slot } : patch));
    try {
      const saved = await updateCarePlanStep(planId, stepId, { ...patch, ...slotPatch(slot), row_version: plan?.row_version });
      editCalendar((data) => replacePlan(data, saved));
      return saved;
    } catch (err) {
      editCalendar((data) => replacePlan(data, plan));
      throw err;
    } finally {
      changed();
    }
  };
  const moveStep = (planId: string, stepId: string, date: string, slot?: CalendarSlot) => {
    setFocus({ stepId, date });
    return saveStep(planId, stepId, { scheduled_date: date }, slot);
  };
  const toggleStep = async (planId: string, step: CarePlanStep) => {
    try {
      const saved = await saveStep(planId, step.id, { status: step.status === 'DONE' ? 'TODO' : 'DONE' });
      // Lỡ tay bấm xong một việc chưa tới ngày thì phải thấy và bỏ được ngay
      if (step.status !== 'DONE' && step.scheduled_date && step.scheduled_date.slice(0, 10) > today) {
        toast.warning(`"${step.title}" tới ${formatDateDdMm(step.scheduled_date)} mới tới ngày, đã đánh dấu xong sớm.`, {
          duration: 10_000,
          action: {
            label: 'Bỏ đánh dấu',
            onClick: () => void toggleStep(planId, saved.steps.find((s) => s.id === step.id) ?? { ...step, status: 'DONE' }),
          },
        });
      }
    } catch (err) {
      toast.error(extractCarePlanError(err).detail);
    }
  };
  if (calendarQuery.isLoading) {
    return <div className="h-40 animate-pulse rounded-2xl bg-muted/50" aria-label="Đang tải kế hoạch" />;
  }
  if (calendarQuery.isError) {
    return (
      <Card className="border-border">
        <CardContent className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
          <span>Chưa tải được kế hoạch chăm vườn.</span>
          <Button size="sm" variant="outline" onClick={() => void calendarQuery.refetch()}>Thử lại</Button>
        </CardContent>
      </Card>
    );
  }

  const notices = (
    <GardenNotices
      count={noticeCount}
      expertUnread={expertUnread}
      overdue={overdueItems}
      today={today}
      pastHarvest={pastHarvest}
      proposals={otherProposals}
      plans={unhidden}
      hiddenPlanIds={unticked}
      onMoveToToday={async (item) => {
        await moveStep(item.planId, item.stepId, today);
        toast.success(`Đã dời "${item.stepTitle}" sang hôm nay.`);
      }}
      onMarkDone={async (item) => {
        await saveStep(item.planId, item.stepId, { status: 'DONE' });
        toast.success(`Đã đánh dấu xong "${item.stepTitle}".`);
      }}
      onRainChanged={(result) => void rainChanged(result)}
      onApply={applyProposal}
      onDismiss={dismissProposal}
    />
  );

  const closedList = view === 'plans' && closedPlans.length > 0 && (
    <details className="group rounded-xl border border-border bg-card px-3.5 py-2">
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 text-sm font-semibold text-foreground [&::-webkit-details-marker]:hidden">
        <History className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> Kế hoạch đã xong, đã cất ({closedPlans.length})
      </summary>
      <ul className="divide-y divide-border">
        {closedPlans.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <span className="min-w-0 break-words">
              {plantEmoji(p.plant_name)} {p.title}
              <span className="text-xs text-muted-foreground"> · {p.status === 'DONE' ? 'đã xong vụ' : 'đã cất'}</span>
            </span>
            <Button asChild size="sm" variant="outline" className="h-8 text-xs">
              <Link to={planUrl(p)}>Mở xem, lấy ra lại</Link>
            </Button>
          </li>
        ))}
      </ul>
    </details>
  );

  if (plans.length === 0) {
    return (
      <div className="space-y-5">
      {view === 'today' && noticeCount > 0 && notices}
      <Card className="border-dashed border-border">
        <CardContent className="space-y-3 p-5">
          <p className="flex items-center gap-2 font-semibold text-foreground">
            <Sprout className="h-5 w-5 text-primary" /> Bạn chưa có kế hoạch chăm vườn
          </p>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
            <li>Khám lá cây bị bệnh, xem kết quả rồi bấm "Lập kế hoạch".</li>
            <li>Hoặc bấm "Tạo kế hoạch" để tự nhập cây trồng và ngày thu hoạch.</li>
            <li>Kế hoạch có ngày sẽ hiện trên lịch tuần ở mục này, kèm dự báo mưa theo buổi.</li>
          </ol>
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm"><Link to="/">Khám lá</Link></Button>
          </div>
        </CardContent>
      </Card>
      {closedList}
      </div>
    );
  }

  const locationFilter = (
    <div className="relative -mx-1">
      <div
        role="radiogroup"
        aria-label="Lọc theo địa điểm"
        className="flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none] sm:flex-wrap sm:overflow-visible [&::-webkit-scrollbar]:hidden"
      >
        {[{ key: ALL_LOCATIONS, label: 'Tất cả', count: plans.length }, ...groups.map((g) => ({ key: g.key, label: g.label, count: g.planIds.length }))].map((g) => {
          const on = location === g.key;
          return (
            <button
              key={g.key}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => {
                setLocationChoice(g.key);
                setShowAllPlans(false);
              }}
              className={cn(
                'inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-xs font-medium transition-colors focus:outline-hidden focus:ring-2 focus:ring-ring',
                on ? 'border-primary bg-primary text-primary-foreground shadow-sm' : 'border-border bg-card text-foreground hover:bg-muted'
              )}
            >
              {g.key !== ALL_LOCATIONS && <MapPin aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />}
              <span>{g.label}</span>
              <span className={cn('rounded-full px-1.5 text-[10px] tabular-nums', on ? 'bg-primary-foreground/20' : 'bg-muted text-muted-foreground')}>{g.count}</span>
            </button>
          );
        })}
      </div>
      {/* Mép mờ báo còn chip để vuốt (chỉ màn hẹp, nơi chip nằm một hàng) */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-background to-transparent sm:hidden" />
    </div>
  );

  const calendarOf = (calendarPlans: CarePlan[]) => (
    <CarePlanCalendar
      plans={calendarPlans}
      proposals={proposals.filter((p) => !p.care_plan_id || calendarPlans.some((sp) => sp.id === p.care_plan_id))}
      loaded={!calendarQuery.isFetching}
      onAskStep={(plan, step) => navigate(askLaviUrl(plan, step))}
      onToggleStep={toggleStep}
      onMoveStep={moveStep}
      onOpenPlan={(plan) => navigate(planUrl(plan))}
      weatherByLocation={weatherMap}
      planColors={colors}
      focus={focus}
      filterKey={view === 'plans' ? `${location}|${[...unticked].sort().join(',')}` : ''}
    />
  );

  return (
    <div className="space-y-5">
      {view === 'today' && (
        <GardenToday
          plans={unhidden}
          today={today}
          weather={calendarQuery.data?.weather ?? []}
          noticeCount={noticeCount}
          expertUnread={expertUnread}
          notices={notices}
          calendar={calendarOf(unhidden)}
          onToggleStep={toggleStep}
          askUrl={askLaviUrl}
        />
      )}

      {/* TASK-76: lịch tuần nằm ngay trên danh sách, cùng một bộ lọc địa điểm */}
      {view === 'plans' && (
        <section aria-label="Lịch tuần" className="space-y-3">
          {locationFilter}
          <Card className="border-border">
            <CardContent className="p-2.5 sm:p-3">
              {shownPlans.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">
                  Đang ẩn mọi kế hoạch ở đây.{' '}
                  <button
                    type="button"
                    className="min-h-9 font-semibold text-primary hover:underline"
                    onClick={() => setUnticked((prev) => setTicked(prev, listPlans.map((p) => p.id), true))}
                  >
                    Hiện tất cả
                  </button>
                </p>
              ) : (
                calendarOf(shownPlans)
              )}
            </CardContent>
          </Card>
        </section>
      )}

      {/* Kế hoạch đang chạy: nơi duy nhất bật / tắt từng kế hoạch trên lịch */}
      {view === 'plans' && (
        <section aria-labelledby="hub-plans" className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
            <h2 id="hub-plans" className="flex items-center gap-2 text-base font-bold text-foreground">
              <Sprout className="h-5 w-5 shrink-0 text-primary" />
              <span>
                Kế hoạch đang chạy{' '}
                <span className="text-sm font-normal text-muted-foreground">
                  ({listPlans.length} · đang hiện {shownCount(listPlans, unticked)} trên lịch)
                </span>
              </span>
            </h2>
            <div className="flex items-center gap-1 text-xs">
              <button type="button" className="min-h-9 rounded px-2 font-medium text-primary hover:bg-muted focus:outline-hidden focus:ring-2 focus:ring-ring" onClick={() => setUnticked((prev) => setTicked(prev, listPlans.map((p) => p.id), true))}>
                Hiện tất cả
              </button>
              <span aria-hidden="true" className="text-border">|</span>
              <button type="button" className="min-h-9 rounded px-2 font-medium text-primary hover:bg-muted focus:outline-hidden focus:ring-2 focus:ring-ring" onClick={() => setUnticked((prev) => setTicked(prev, listPlans.map((p) => p.id), false))}>
                Ẩn tất cả
              </button>
            </div>
          </div>
          <ul className="grid gap-2 md:grid-cols-2">
            {(showAllPlans ? listPlans : listPlans.slice(0, PLAN_LIST_PREVIEW)).map((p) => {
              const next = nextTodoStep(p.steps, today);
              const shown = !unticked.has(p.id);
              const soon = sprayDeadlineSoon(p.last_safe_spray_date, today);
              return (
                <li key={p.id}>
                  <Card className={cn('h-full overflow-hidden border-border transition-opacity', colors[p.id]?.chip, !shown && 'opacity-55')}>
                    <CardContent className="flex h-full flex-col gap-2 p-3 pr-2">
                      <div className="flex items-start gap-2">
                        <div className="min-w-0 flex-1">
                          <Link to={planUrl(p)} className="block break-words font-semibold leading-snug text-foreground hover:text-primary hover:underline">{p.title}</Link>
                          <p className="truncate text-xs text-muted-foreground">
                            {plantEmoji(p.plant_name)} {p.plant_name || 'Chưa chọn cây'}
                            {p.location ? ` · ${p.location}` : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          aria-pressed={shown}
                          aria-label={`Hiện trên lịch: ${p.title}`}
                          title={shown ? 'Đang hiện trên lịch, bấm để ẩn' : 'Đang ẩn khỏi lịch, bấm để hiện'}
                          onClick={() => setUnticked((prev) => toggleHidden(prev, p.id))}
                          className={cn(
                            '-mr-0.5 -mt-1 inline-flex h-11 shrink-0 items-center justify-center gap-1 rounded-full px-2 text-xs font-medium transition-colors focus:outline-hidden focus:ring-2 focus:ring-ring sm:h-9',
                            shown ? 'text-primary hover:bg-primary/10' : 'text-muted-foreground hover:bg-muted'
                          )}
                        >
                          {shown ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                          {shown ? 'Ẩn' : 'Hiện lại'}
                        </button>
                      </div>
                      <ul className="flex flex-wrap gap-1.5 text-[11px]" aria-label="Thông tin nhanh">
                        <li className="max-w-full rounded-full bg-muted px-2 py-0.5 text-foreground">
                          <span className="sr-only">Việc tiếp theo: </span>
                          {next
                            ? `${(STEP_TYPE_META[next.step_type] || STEP_TYPE_META.NOTE).icon} ${next.title} · ${formatDateDdMm(next.scheduled_date as string).slice(0, 5)}`
                            : 'Chưa có việc sắp tới'}
                        </li>
                        <li className="rounded-full bg-muted px-2 py-0.5 text-foreground">
                          🧺 {p.harvest_date ? `Thu ${formatDateDdMm(p.harvest_date).slice(0, 5)}` : 'Chưa đặt ngày thu'}
                        </li>
                        {p.last_safe_spray_date && (
                          <li className={cn('rounded-full px-2 py-0.5', soon ? 'bg-red-100 font-medium text-red-800 dark:bg-red-950/50 dark:text-red-200' : 'bg-muted text-foreground')}>
                            ⛔ Hạn phun {formatDateDdMm(p.last_safe_spray_date)}
                          </li>
                        )}
                      </ul>
                      <div className="mt-auto flex flex-wrap gap-1.5 pt-0.5">
                        <Button asChild size="sm" variant="outline" className="h-8 text-xs">
                          <Link to={planUrl(p)}>Mở kế hoạch</Link>
                        </Button>
                        <Button asChild size="sm" variant="ghost" className="h-8 text-xs">
                          <Link to={askLaviUrl(p, next)}>
                            <MessageSquarePlus className="mr-1 h-3.5 w-3.5" /> Hỏi Lavi
                          </Link>
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setTimelinePlan({ id: p.id, title: p.title })}
                          className="h-8 text-xs"
                        >
                          <History className="mr-1 h-3.5 w-3.5" /> Theo dõi bệnh
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                </li>
              );
            })}
          </ul>
          {listPlans.length > PLAN_LIST_PREVIEW && (
            <Button type="button" variant="outline" size="sm" className="w-full" aria-expanded={showAllPlans} onClick={() => setShowAllPlans((v) => !v)}>
              {showAllPlans ? 'Thu gọn' : `Xem thêm (${listPlans.length - PLAN_LIST_PREVIEW}${hiddenBelow > 0 ? `, ${hiddenBelow} đang ẩn` : ''})`}
            </Button>
          )}
        </section>
      )}

      {closedList}

      <CarePlanTimelineDialog
        open={Boolean(timelinePlan)}
        planId={timelinePlan?.id ?? null}
        planTitle={timelinePlan?.title}
        onClose={() => setTimelinePlan(null)}
      />
    </div>
  );
};
