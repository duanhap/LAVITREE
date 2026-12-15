import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Eye, EyeOff, History, MapPin, MessageSquarePlus, Sprout, UserCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { useAuth } from '@/context/AuthContext';
import { CarePlanCalendar } from './CarePlanCalendar';
import { CarePlanProposalCard } from './CarePlanActionCards';
import { RainRecheckList } from './RainRecheckList';
import { CarePlanTimelineDialog } from '@/features/diagnose/components/CarePlanTimelineDialog';
import { findOverdueSteps } from '@/features/diagnose/recoveryHelpers';
import { calendarRange, nextTodoStep, planColorMap } from './calendar';
import {
  applyCarePlanProposal,
  dismissCarePlanProposal,
  extractCarePlanError,
  fetchCareCalendar,
  fetchCarePlanProposals,
  updateCarePlanStep,
} from './carePlanApi';
import { notifyCarePlansChanged } from './carePlanEvents';
import { isRainRecheck } from './rainRecheck';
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
import type { CarePlan, CarePlanStep } from './types';
import { GardenToday } from '@/features/garden/GardenToday';
import { NewPlanButton } from '@/features/garden/NewPlanButton';
import { useGardenAlerts } from '@/features/garden/useGardenAlerts';
import type { GardenView } from '@/features/garden/gardenNav';
import { useUnreadThreads } from '@/features/expert/useUnreadThreads';

const CARE_PLANS_KEY = ['carePlans'] as const;
/** Danh sách "Kế hoạch đang chạy" hiện trước bấy nhiêu thẻ, còn lại sau nút "Xem thêm". */
const PLAN_LIST_PREVIEW = 12;

const safeStorage = (): Storage | null => {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
};

/**
 * TASK-70, TASK-75: phần kế hoạch của "Vườn của tôi", mỗi mục trong menu hiện một phần:
 * "Hôm nay", "Lịch tuần" (mỗi kế hoạch một màu), "Kế hoạch" (nút Hiện trên lịch) và "Thông báo".
 * Dùng lại CarePlanCalendar, RainRecheckList và CarePlanProposalCard, không viết bản thứ hai.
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

  const plans = useMemo(() => calendarQuery.data?.plans ?? [], [calendarQuery.data]);
  const proposals = useMemo(() => proposalsQuery.data ?? [], [proposalsQuery.data]);
  const otherProposals = proposals.filter((p) => !isRainRecheck(p));
  const overdueItems = findOverdueSteps(plans, today);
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
  const [showAllPlans, setShowAllPlans] = useState(false);
  // Thẻ bị ẩn nằm sau nút "Xem thêm" vẫn được đếm và báo ra
  const hiddenBelow = listPlans.slice(PLAN_LIST_PREVIEW).filter((p) => unticked.has(p.id)).length;
  const [rainCount, setRainCount] = useState(0);
  const gardenAlerts = useGardenAlerts(true);
  const expertUnread = useUnreadThreads();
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

  // Đổi ở đây thì lịch chung tải lại (react-query) và khung chat cũng tải lại (sự kiện)
  const changed = () => {
    void queryClient.invalidateQueries({ queryKey: CARE_PLANS_KEY });
    notifyCarePlansChanged();
  };

  const applyProposal = async (id: string) => {
    const res = await applyCarePlanProposal(id);
    toast.success('Đã áp dụng đề xuất vào kế hoạch.');
    changed();
    return res;
  };
  const dismissProposal = async (id: string) => {
    const res = await dismissCarePlanProposal(id);
    toast.info('Đã bỏ qua đề xuất.');
    changed();
    return res;
  };

  const moveStep = async (planId: string, stepId: string, date: string) => {
    const plan = plans.find((p) => p.id === planId);
    try {
      return await updateCarePlanStep(planId, stepId, { scheduled_date: date, row_version: plan?.row_version });
    } finally {
      changed();
    }
  };
  const toggleStep = async (planId: string, step: CarePlanStep) => {
    const plan = plans.find((p) => p.id === planId);
    try {
      await updateCarePlanStep(planId, step.id, { status: step.status === 'DONE' ? 'TODO' : 'DONE', row_version: plan?.row_version });
    } catch (err) {
      toast.error(extractCarePlanError(err).detail);
    } finally {
      changed();
    }
  };
  const askUrl = (plan: CarePlan, step?: CarePlanStep | null) =>
    `/chat?plan=${encodeURIComponent(plan.id)}&message=${encodeURIComponent(
      step
        ? `Kế hoạch "${plan.title}": việc "${step.title}" ngày ${formatDateDdMm(step.scheduled_date as string).slice(0, 5)} mình cần chuẩn bị gì?`
        : `Kế hoạch "${plan.title}": tuần này mình nên làm gì?`
    )}`;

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

  if (plans.length === 0 && view !== 'alerts') {
    return (
      <Card className="border-dashed border-border">
        <CardContent className="space-y-3 p-5">
          <p className="flex items-center gap-2 font-semibold text-foreground">
            <Sprout className="h-5 w-5 text-primary" /> Bạn chưa có kế hoạch chăm vườn
          </p>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
            <li>Khám lá cây bị bệnh, xem kết quả rồi bấm "Lập kế hoạch".</li>
            <li>Hoặc bấm "Tạo kế hoạch" để tự nhập cây trồng và ngày thu hoạch.</li>
            <li>Kế hoạch có ngày sẽ hiện ở mục Lịch tuần, kèm dự báo mưa theo buổi.</li>
          </ol>
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm"><Link to="/">Khám lá</Link></Button>
            {view !== 'plans' && <NewPlanButton variant="outline" />}
          </div>
        </CardContent>
      </Card>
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

  return (
    <div className="space-y-5">
      {view === 'today' && (
        <GardenToday
          plans={plans}
          today={today}
          weather={calendarQuery.data?.weather ?? []}
          alertCount={gardenAlerts}
          onToggleStep={toggleStep}
          askUrl={askUrl}
        />
      )}

      {/* Thông báo: gom từ dữ liệu đang có, xử lý xong thì tự hết */}
      {view === 'alerts' && (
        <section aria-label="Thông báo" className="space-y-3">
          {expertUnread > 0 && (
            <Link
              to="/consultations"
              className="flex min-h-11 items-center gap-2.5 rounded-xl border border-primary/40 bg-card px-3.5 py-2.5 text-sm font-medium text-foreground hover:border-primary"
            >
              <UserCheck className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <span className="min-w-0 flex-1">{expertUnread} ca có tin mới của chuyên gia</span>
              <span className="shrink-0 text-xs font-semibold text-primary">Mở chat</span>
            </Link>
          )}
          {(() => {
            if (overdueItems.length === 0) return null;
            return (
              <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50/80 dark:bg-amber-950/25 px-3.5 py-2.5 text-xs text-amber-950 dark:text-amber-100">
                <div className="flex items-center gap-2 font-medium">
                  <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                  <span>{overdueItems.length} việc quá hạn cần xem hoặc dời lịch sang hôm nay.</span>
                </div>
                <ul className="space-y-1.5">
                  {overdueItems.map((item) => {
                    const plan = plans.find((p) => p.id === item.planId);
                    const step = plan?.steps.find((s) => s.id === item.stepId);
                    return (
                      <li
                        key={`${item.planId}-${item.stepId}`}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-background/80 px-2.5 py-1.5 border border-amber-200/80"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-foreground truncate">{item.stepTitle}</p>
                          <p className="text-[11px] text-muted-foreground truncate">
                            {item.planTitle} · Hạn {formatDateDdMm(item.scheduledDate).slice(0, 5)}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={async () => {
                              try {
                                await moveStep(item.planId, item.stepId, today);
                                toast.success('Đã dời việc sang hôm nay.');
                              } catch (err) {
                                toast.error(extractCarePlanError(err).detail);
                              }
                            }}
                            className="h-7 px-2.5 text-[11px] cursor-pointer"
                          >
                            Dời sang hôm nay
                          </Button>
                          {plan && step && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => navigate(askUrl(plan, step))}
                              className="h-7 px-2 text-[11px] cursor-pointer"
                            >
                              Xem / hỏi Lavi
                            </Button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })()}
          <RainRecheckList
            refreshKey={proposals.map((p) => p.id).join('|') + plans.map((p) => p.row_version).join('|')}
            onChanged={changed}
            onCountChange={setRainCount}
          />
          {otherProposals.map((prop) => (
            <CarePlanProposalCard
              key={prop.id}
              proposalId={prop.id}
              carePlanId={prop.care_plan_id}
              carePlanTitle={prop.care_plan_title}
              summary={prop.summary}
              operations={prop.operations}
              previewLastSafeSprayDate={prop.preview_last_safe_spray_date}
              liveProposal={prop}
              currentPlan={plans.find((p) => p.id === prop.care_plan_id) || null}
              compact
              onApply={applyProposal}
              onDismiss={dismissProposal}
            />
          ))}
          {expertUnread === 0 && overdueItems.length === 0 && rainCount === 0 && otherProposals.length === 0 && (
            <p className="rounded-xl border border-border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">Không có thông báo nào cần xem.</p>
          )}
        </section>
      )}

      {/* Lịch tuần: bộ lọc địa điểm dùng chung với mục Kế hoạch */}
      {view === 'calendar' && (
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
                <CarePlanCalendar
                  plans={shownPlans}
                  proposals={proposals.filter((p) => !p.care_plan_id || shownPlans.some((sp) => sp.id === p.care_plan_id))}
                  loaded={!calendarQuery.isFetching}
                  onAskStep={(plan, step) => navigate(askUrl(plan, step))}
                  onToggleStep={toggleStep}
                  onMoveStep={moveStep}
                  weatherByLocation={weatherMap}
                  planColors={colors}
                />
              )}
            </CardContent>
          </Card>
        </section>
      )}

      {/* Kế hoạch đang chạy: nơi duy nhất bật / tắt từng kế hoạch trên lịch */}
      {view === 'plans' && (
        <section aria-labelledby="hub-plans" className="space-y-3">
          {locationFilter}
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
                          <p className="break-words font-semibold leading-snug text-foreground">{p.title}</p>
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
                            '-mr-0.5 -mt-1 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors focus:outline-hidden focus:ring-2 focus:ring-ring sm:h-9 sm:w-9',
                            shown ? 'text-primary hover:bg-primary/10' : 'text-muted-foreground hover:bg-muted'
                          )}
                        >
                          {shown ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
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
                          <Link to={`/chat?plan=${encodeURIComponent(p.id)}`}>Mở kế hoạch</Link>
                        </Button>
                        <Button asChild size="sm" variant="ghost" className="h-8 text-xs">
                          <Link to={askUrl(p, next)}>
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

      <CarePlanTimelineDialog
        open={Boolean(timelinePlan)}
        planId={timelinePlan?.id ?? null}
        planTitle={timelinePlan?.title}
        onClose={() => setTimelinePlan(null)}
      />
    </div>
  );
};
