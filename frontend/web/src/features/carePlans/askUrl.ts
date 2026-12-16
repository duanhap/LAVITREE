import { formatDateDdMm } from './scheduleText';
import type { CarePlan, CarePlanStep } from './types';

/** Mở khung chat Lavi với câu hỏi soạn sẵn về kế hoạch hoặc một bước. */
export function askLaviUrl(plan: CarePlan, step?: CarePlanStep | null): string {
  const message = step
    ? `Kế hoạch "${plan.title}": việc "${step.title}"${step.scheduled_date ? ` ngày ${formatDateDdMm(step.scheduled_date).slice(0, 5)}` : ''} mình cần chuẩn bị gì?`
    : `Kế hoạch "${plan.title}": tuần này mình nên làm gì?`;
  return `/chat?plan=${encodeURIComponent(plan.id)}&message=${encodeURIComponent(message)}`;
}
