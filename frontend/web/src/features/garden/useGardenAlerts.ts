import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { calendarRange } from '@/features/carePlans/calendar';
import { fetchCareCalendar, fetchCarePlanProposals, fetchRainRecheck } from '@/features/carePlans/carePlanApi';
import { CARE_PLANS_CHANGED_EVENT } from '@/features/carePlans/carePlanEvents';
import { openProposals } from '@/features/carePlans/hubFilter';
import { isRainRecheck, noSafeDateWarnings, pendingRainMoves } from '@/features/carePlans/rainRecheck';
import { todayIso } from '@/features/carePlans/scheduleText';
import { findOverdueSteps } from '@/features/diagnose/recoveryHelpers';
import { overdueNoticeCount, pastHarvestPlans } from './gardenNav';

/**
 * TASK-75: số việc chờ xem của vườn (quá hạn, dời vì mưa, đề xuất của Lavi), dùng cho số đỏ ở menu.
 * Dùng chung khóa react-query với CarePlanHub nên không tải lịch hai lần.
 */
export function useGardenAlerts(enabled: boolean): number {
  const queryClient = useQueryClient();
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
  const plans = calendar.data?.plans ?? [];
  return (
    overdueNoticeCount(findOverdueSteps(plans, today), today) +
    pastHarvestPlans(plans, today).length +
    openProposals(proposals.data ?? [], plans).filter((p) => !isRainRecheck(p)).length +
    pendingRainMoves(rain.data).length +
    noSafeDateWarnings(rain.data).length
  );
}
