/**
 * TASK-69: thẻ "dời vì mưa" do Core tạo lúc 6 giờ sáng (trace_id bắt đầu bằng "rain-recheck:").
 * File thuần, không import alias, để test bằng node --test.
 */

export const RAIN_RECHECK_TRACE_PREFIX = 'rain-recheck:';

const ddmm = (iso: string | null) => {
  if (!iso) return '?';
  const [, m, d] = iso.split('-');
  return `${d}/${m}`;
};

const day = (v: string | null | undefined) => (v ? v.slice(0, 10) : null);

export function isRainRecheck(p: { trace_id?: string | null }): boolean {
  return Boolean(p.trace_id && p.trace_id.startsWith(RAIN_RECHECK_TRACE_PREFIX));
}

/** "Dời vì dự báo mưa (15/12 → 17/12)" */
export function describeRainMove(m: { from_date: string | null; to_date: string }): string {
  return `Dời vì dự báo mưa (${ddmm(day(m.from_date))} → ${ddmm(day(m.to_date))})`;
}

/** Thẻ dời vì mưa đang chờ, trên mọi kế hoạch của người dùng (Core tự lọc thẻ đã cũ). */
export interface RainRecheckPending {
  proposal_id: string;
  plan_id: string;
  plan_title: string;
  step_id: string;
  step_title: string;
  time_of_day: string | null;
  from_date: string;
  to_date: string;
  summary: string;
  expires_at: string;
}

export function pendingRainMoves(run: RainRecheckRun | null | undefined): RainRecheckPending[] {
  return [...(run?.pending ?? [])].sort((a, b) => a.from_date.localeCompare(b.from_date));
}

/** Kết quả GET /care-plans/rain-recheck (chỉ tính, không ghi). */
export interface RainRecheckItem {
  plan_id: string;
  plan_title: string;
  step_id: string;
  step_title: string;
  scheduled_date: string;
  time_of_day: string;
  outcome: string;
  new_date: string | null;
  proposal_id: string | null;
}

export interface RainRecheckRun {
  checked_steps: number;
  created: number;
  kept: number;
  expired: number;
  items: RainRecheckItem[];
  pending?: RainRecheckPending[];
}

/** Bước bị mưa mà không có ngày khô hợp lệ: chỉ cảnh báo. */
export function noSafeDateWarnings(run: RainRecheckRun | null | undefined): RainRecheckItem[] {
  return (run?.items ?? []).filter((i) => i.outcome === 'NO_SAFE_DATE');
}

export function describeNoSafeDate(item: RainRecheckItem): string {
  const part = item.time_of_day === 'CHIEU_MAT' ? 'chiều' : 'sáng';
  return `"${item.step_title}" ngày ${ddmm(day(item.scheduled_date))}: dự báo mưa buổi ${part}, chưa có ngày khô phù hợp để dời. Cân nhắc thuốc chống rửa trôi hoặc chờ dự báo mới.`;
}
