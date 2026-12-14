import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, ClipboardCheck, MessageSquarePlus, Plus, Sprout } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { useAuth } from '@/context/AuthContext';
import { CarePlanCalendar } from './CarePlanCalendar';
import { CarePlanProposalCard } from './CarePlanActionCards';
import { RainRecheckList } from './RainRecheckList';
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
} from './hubFilter';
import type { CarePlan, CarePlanStep } from './types';

const CARE_PLANS_KEY = ['carePlans'] as const;
/** Danh sách "Kế hoạch đang chạy" hiện trước bấy nhiêu thẻ, còn lại sau nút "Xem thêm". */
const PLAN_LIST_PREVIEW = 4;

const safeStorage = (): Storage | null => {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
};

/**
 * TASK-70: phần kế hoạch của trang Tài khoản. Từ trên xuống: "Cần bạn xem" (dời vì mưa + đề xuất chờ),
 * lịch tuần chung (lọc theo địa điểm rồi tích từng kế hoạch, mỗi kế hoạch một màu), danh sách kế hoạch đang chạy.
 * Dùng lại CarePlanCalendar, RainRecheckList và CarePlanProposalCard, không viết bản thứ hai.
 */
export const CarePlanHub: React.FC = () => {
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
  const [rainCount, setRainCount] = useState(0);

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

  if (plans.length === 0) {
    return (
      <Card className="border-dashed border-border">
        <CardContent className="space-y-3 p-5">
          <p className="flex items-center gap-2 font-semibold text-foreground">
            <Sprout className="h-5 w-5 text-primary" /> Bạn chưa có kế hoạch chăm vườn
          </p>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
            <li>Khám lá cây bị bệnh, xem kết quả rồi bấm "Lập kế hoạch".</li>
            <li>Hoặc vào Trò chuyện, mở khung "Vườn &amp; Kế hoạch" và bấm "Tạo mới".</li>
            <li>Kế hoạch có ngày sẽ hiện ở lịch tuần tại đây, kèm dự báo mưa theo buổi.</li>
          </ol>
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm"><Link to="/">Khám lá</Link></Button>
            <Button asChild size="sm" variant="outline"><Link to="/chat"><Plus className="mr-1 h-4 w-4" /> Tạo kế hoạch</Link></Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      {/* 1. Cần bạn xem */}
      <section aria-labelledby="hub-review" className="space-y-2">
        <h2 id="hub-review" className="flex items-center gap-2 text-base font-bold text-foreground">
          <ClipboardCheck className="h-5 w-5 text-primary" /> Cần bạn xem
        </h2>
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
        {rainCount === 0 && otherProposals.length === 0 && (
          <p className="rounded-xl border border-border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">Không có việc cần xem.</p>
        )}
      </section>

      {/* 2. Lịch tuần chung */}
      <section aria-labelledby="hub-calendar" className="space-y-2">
        <h2 id="hub-calendar" className="flex items-center gap-2 text-base font-bold text-foreground">
          <CalendarDays className="h-5 w-5 text-primary" /> Lịch tuần chung
        </h2>
        {/* Cấp 1: địa điểm */}
        <div role="radiogroup" aria-label="Lọc theo địa điểm" className="flex flex-wrap gap-1.5">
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
                  'inline-flex max-w-full items-center gap-1 rounded-full border px-3 py-1 text-xs focus:outline-hidden focus:ring-2 focus:ring-ring',
                  on ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground hover:bg-muted'
                )}
              >
                <span className="truncate">{g.label}</span>
                <span className={cn('tabular-nums', on ? 'opacity-90' : 'text-muted-foreground')}>({g.count})</span>
              </button>
            );
          })}
        </div>

        {/* Cấp 2: tích từng kế hoạch ở địa điểm đang chọn */}
        <fieldset className="rounded-xl border border-border bg-card/60 px-3 py-2">
          <legend className="sr-only">Kế hoạch hiện trên lịch</legend>
          <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
            <span className="text-muted-foreground">
              Hiện {listPlans.length - listPlans.filter((p) => unticked.has(p.id)).length}/{listPlans.length} kế hoạch
            </span>
            <button type="button" className="font-medium text-primary underline-offset-2 hover:underline focus:outline-hidden focus:ring-2 focus:ring-ring" onClick={() => setUnticked((prev) => setTicked(prev, listPlans.map((p) => p.id), true))}>
              Chọn hết
            </button>
            <button type="button" className="font-medium text-primary underline-offset-2 hover:underline focus:outline-hidden focus:ring-2 focus:ring-ring" onClick={() => setUnticked((prev) => setTicked(prev, listPlans.map((p) => p.id), false))}>
              Bỏ hết
            </button>
          </div>
          <ul className="grid gap-x-3 gap-y-0.5 sm:grid-cols-2">
            {listPlans.map((p) => (
              <li key={p.id} className="min-w-0">
                <label className="flex min-h-8 cursor-pointer items-center gap-2 rounded px-1 text-xs hover:bg-muted/60">
                  <input
                    type="checkbox"
                    className="h-4 w-4 shrink-0 accent-primary"
                    checked={!unticked.has(p.id)}
                    onChange={(e) => setUnticked((prev) => setTicked(prev, [p.id], e.target.checked))}
                  />
                  <span aria-hidden="true" className={cn('h-2.5 w-2.5 shrink-0 rounded-full', colors[p.id]?.swatch)} />
                  <span className="min-w-0 truncate text-foreground">
                    {plantEmoji(p.plant_name)} {p.title}
                  </span>
                  {location === ALL_LOCATIONS && p.location && (
                    <span className="ml-auto hidden shrink-0 text-[10px] text-muted-foreground sm:inline">{p.location}</span>
                  )}
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
        <Card className="border-border">
          <CardContent className="p-2.5 sm:p-3">
            {shownPlans.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">Tích ít nhất một kế hoạch ở trên để xem lịch.</p>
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

      {/* 3. Kế hoạch đang chạy */}
      <section aria-labelledby="hub-plans" className="space-y-2">
        <h2 id="hub-plans" className="flex items-center gap-2 text-base font-bold text-foreground">
          <Sprout className="h-5 w-5 text-primary" /> Kế hoạch đang chạy ({listPlans.length}{location !== ALL_LOCATIONS ? ` tại ${locationGroup?.label}` : ''})
        </h2>
        <ul className="grid gap-2 sm:grid-cols-2">
          {(showAllPlans ? listPlans : listPlans.slice(0, PLAN_LIST_PREVIEW)).map((p) => {
            const next = nextTodoStep(p.steps, today);
            return (
              <li key={p.id}>
                <Card className="h-full border-border">
                  <CardContent className="flex h-full flex-col gap-2 p-3">
                    <div className="flex min-w-0 items-start gap-2">
                      <span aria-hidden="true" className={cn('mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full', colors[p.id]?.swatch)} />
                      <div className="min-w-0">
                        <p className="break-words font-semibold text-foreground">{p.title}</p>
                        <p className="text-xs text-muted-foreground">
                          {plantEmoji(p.plant_name)} {p.plant_name || 'Chưa chọn cây'}
                          {p.location ? ` · ${p.location}` : ''}
                        </p>
                      </div>
                    </div>
                    <dl className="grid gap-0.5 text-xs">
                      <div>
                        <dt className="inline text-muted-foreground">Việc tiếp theo: </dt>
                        <dd className="inline break-words text-foreground">
                          {next
                            ? `${(STEP_TYPE_META[next.step_type] || STEP_TYPE_META.NOTE).icon} ${next.title} (${formatDateDdMm(next.scheduled_date as string).slice(0, 5)})`
                            : 'Chưa có'}
                        </dd>
                      </div>
                      <div>
                        <dt className="inline text-muted-foreground">Thu hoạch: </dt>
                        <dd className="inline text-foreground">{p.harvest_date ? formatDateDdMm(p.harvest_date) : 'Chưa đặt ngày'}</dd>
                      </div>
                      {p.last_safe_spray_date && (
                        <div>
                          <dt className="inline text-muted-foreground">⛔ Hạn cuối phun: </dt>
                          <dd className="inline text-foreground">{formatDateDdMm(p.last_safe_spray_date)}</dd>
                        </div>
                      )}
                    </dl>
                    <div className="mt-auto flex flex-wrap gap-1.5 pt-1">
                      <Button asChild size="sm" variant="outline" className="h-8 text-xs">
                        <Link to={`/chat?plan=${encodeURIComponent(p.id)}`}>Mở kế hoạch</Link>
                      </Button>
                      <Button asChild size="sm" variant="outline" className="h-8 text-xs">
                        <Link to={askUrl(p, next)}>
                          <MessageSquarePlus className="mr-1 h-3.5 w-3.5" /> Hỏi Lavi
                        </Link>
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
            {showAllPlans ? 'Thu gọn' : `Xem thêm (${listPlans.length - PLAN_LIST_PREVIEW})`}
          </Button>
        )}
      </section>
    </div>
  );
};
