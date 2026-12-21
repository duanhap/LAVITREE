import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { calendarRange } from '@/features/carePlans/calendar';
import { fetchCareCalendar, fetchCarePlanProposals, fetchRainRecheck } from '@/features/carePlans/carePlanApi';
import { CARE_PLANS_CHANGED_EVENT } from '@/features/carePlans/carePlanEvents';
import { HUB_FILTER_EVENT, hiddenPlanIds } from '@/features/carePlans/hubFilter';
import { isRainRecheck, noSafeDateWarnings, pendingRainMoves } from '@/features/carePlans/rainRecheck';
import { todayIso } from '@/features/carePlans/scheduleText';
import { findOverdueSteps } from '@/features/diagnose/recoveryHelpers';
import { overdueNoticeCount, pastHarvestPlans } from './gardenNav';

/**
 * TASK-75: số việc chờ xem của vườn (quá hạn, dời vì mưa, đề xuất của Lavi), dùng cho số đỏ ở menu.
 * Dùng chung khóa react-query với CarePlanHub nên không tải lịch hai lần.
 * UAT 22/12: bỏ qua kế hoạch đã bấm ẩn (con mắt), giống thẻ "Cần bạn xem"; trước đây menu báo 5 mà thẻ báo 0.
 */
export function useGardenAlerts(enabled: boolean, userId: string | null): number {
  const queryClient = useQueryClient();
  const [hidden, setHidden] = useState(() => hiddenPlanIds(safeLocalStorage(), userId));
  useEffect(() => {
    const reload = () => setHidden(hiddenPlanIds(safeLocalStorage(), userId));
    reload();
    window.addEventListener(HUB_FILTER_EVENT, reload);
    window.addEventListener('storage', reload);
    return () => {
      window.removeEventListener(HUB_FILTER_EVENT, reload);
      window.removeEventListener('storage', reload);
    };
  }, [userId]);
  const today = todayIso();
  const range = calendarRange(today);
  const calendar = useQuery({
    queryKey: ['carePlans', 'calendar', range.from, range.to],
    queryFn: () => fetchCareCalendar(range.from, range.to),
    staleTime: 0,
    enabled,
  });
  const proposals = useQuery({
    queryKey: ['carePlans', 'proposals', 'PENDING'],
    queryFn: () => fetchCarePlanProposals('PENDING'),
    staleTime: 0,
    enabled,
  });
  const rain = useQuery({
    queryKey: ['carePlans', 'rain-recheck'],
    queryFn: fetchRainRecheck,
    staleTime: 0,
    enabled,
  });

  useEffect(() => {
    if (!enabled) return;
    const reload = () => void queryClient.invalidateQueries({ queryKey: ['carePlans'] });
    window.addEventListener(CARE_PLANS_CHANGED_EVENT, reload);
    return () => window.removeEventListener(CARE_PLANS_CHANGED_EVENT, reload);
  }, [enabled, queryClient]);

  if (!enabled) return 0;
  const plans = (calendar.data?.plans ?? []).filter((p) => !hidden.has(p.id));
  return (
    overdueNoticeCount(findOverdueSteps(plans, today), today) +
    pastHarvestPlans(plans, today).length +
    (proposals.data ?? []).filter((p) => !isRainRecheck(p) && !(p.care_plan_id && hidden.has(p.care_plan_id))).length +
    pendingRainMoves(rain.data).filter((m) => !hidden.has(m.plan_id)).length +
    noSafeDateWarnings(rain.data).filter((w) => !hidden.has(w.plan_id)).length
  );
}

function safeLocalStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
