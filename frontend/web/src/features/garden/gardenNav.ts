/**
 * TASK-75: phần tính toán của menu "Vườn của tôi". File thuần, không import alias, để test bằng node --test.
 */
export type GardenView = 'today' | 'plans';

const GARDEN_PREFIXES = ['/garden', '/history', '/consultations'];

/** Các trang nằm trong menu "Vườn của tôi" (menu trên cùng cũng sáng mục này). */
export function isGardenPath(pathname: string): boolean {
  return GARDEN_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

interface StepLike {
  id: string;
  status: string;
  scheduled_date: string | null;
  step_order?: number;
}
/** Trễ quá chừng này ngày thì nhiều khả năng là làm rồi mà quên đánh dấu, không phải việc gấp. */
export const STALE_AFTER_DAYS = 7;

/** Chia việc quá hạn theo mức ưu tiên: mới trễ (gần nhất đứng trước) và trễ lâu (xếp cuối). */
export function splitOverdue<T extends { scheduledDate: string }>(items: ReadonlyArray<T>, today: string): { recent: T[]; stale: T[] } {
  const daysLate = (d: string) => Math.round((Date.parse(today) - Date.parse(d.slice(0, 10))) / 86_400_000);
  const sorted = [...items].sort((a, b) => b.scheduledDate.localeCompare(a.scheduledDate));
  return {
    recent: sorted.filter((i) => daysLate(i.scheduledDate) <= STALE_AFTER_DAYS),
    stale: sorted.filter((i) => daysLate(i.scheduledDate) > STALE_AFTER_DAYS),
  };
}

/** Số đỏ: mỗi việc mới trễ tính 1, cả nhóm trễ lâu chỉ tính 1 để không lấn át việc gấp. */
export function overdueNoticeCount(items: ReadonlyArray<{ scheduledDate: string }>, today: string): number {
  const { recent, stale } = splitOverdue(items, today);
  return recent.length + (stale.length > 0 ? 1 : 0);
}

/** Kế hoạch còn đang chạy nhưng ngày hái đã qua, trễ nhất đứng trước: cần sửa ngày hái hoặc kết thúc vụ. */
export function pastHarvestPlans<P extends { harvest_date: string | null }>(plans: ReadonlyArray<P>, today: string): P[] {
  return plans
    .filter((p) => p.harvest_date && p.harvest_date.slice(0, 10) < today)
    .sort((a, b) => (a.harvest_date as string).localeCompare(b.harvest_date as string));
}

interface PlanLike<S> {
  id: string;
  steps: S[];
}

const addDays = (iso: string, days: number): string => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** Việc có ngày đúng hôm nay, gồm cả việc đã làm xong để người dùng bấm lại được; việc chưa làm đứng trước. */
export function stepsOfToday<S extends StepLike, P extends PlanLike<S>>(
  plans: ReadonlyArray<P>,
  today: string
): Array<{ plan: P; step: S }> {
  return plans
    .flatMap((plan) =>
      plan.steps
        .filter((s) => s.status !== 'SKIPPED' && s.scheduled_date?.slice(0, 10) === today)
        .map((step) => ({ plan, step }))
    )
    .sort((a, b) => Number(a.step.status === 'DONE') - Number(b.step.status === 'DONE'));
}

/** Việc chưa làm từ ngày mai tới hết `days` ngày nữa, gần nhất đứng trước. */
export function upcomingSteps<S extends StepLike, P extends PlanLike<S>>(
  plans: ReadonlyArray<P>,
  today: string,
  days = 7
): Array<{ plan: P; step: S; date: string }> {
  const last = addDays(today, days);
  return plans
    .flatMap((plan) =>
      plan.steps
        .filter((s) => s.status === 'TODO' && s.scheduled_date)
        .map((step) => ({ plan, step, date: (step.scheduled_date as string).slice(0, 10) }))
    )
    .filter((x) => x.date > today && x.date <= last)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.step.step_order ?? 0) - (b.step.step_order ?? 0));
}
