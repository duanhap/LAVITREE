/**
 * Phun và kiểm tra lại xong mà cây vẫn bệnh: trước đây trang chỉ ghi "đã xong", người dùng không biết làm gì tiếp.
 * File thuần, không import alias, để test bằng node --test.
 */
interface StepLike {
  step_type: string;
  status: string;
}

interface PlanLike {
  id: string;
  title: string;
  status: string;
  disease_code: string | null;
  harvest_date: string | null;
  steps: ReadonlyArray<StepLike>;
}

/**
 * Hỏi "cây đỡ chưa" khi đã kiểm tra lại (hoặc đã phun mà không còn việc kiểm tra nào), chưa hái, và trong kế hoạch
 * không còn lần phun hay kiểm tra nào sắp tới. Lavi thêm lần phun mới thì câu hỏi tự ẩn tới lần kiểm tra sau.
 */
export function asksIfRecovered(plan: PlanLike, today: string): boolean {
  if (plan.status !== 'ACTIVE' || !plan.disease_code || plan.disease_code.endsWith('healthy')) return false;
  if (plan.harvest_date && plan.harvest_date.slice(0, 10) < today) return false;
  const has = (type: string, status: string) => plan.steps.some((s) => s.step_type === type && s.status === status);
  if (has('HARVEST', 'DONE') || has('SPRAY', 'TODO') || has('RECHECK', 'TODO')) return false;
  return has('RECHECK', 'DONE') || has('SPRAY', 'DONE');
}

/** Mở Lavi, gắn sẵn kế hoạch và câu nhờ sửa. Người dùng bấm Gửi, xem thẻ rồi mới áp dụng. */
export function stillSickUrl(plan: PlanLike): string {
  const sprayed = plan.steps.some((s) => s.step_type === 'SPRAY' && s.status === 'DONE');
  const message = `Tôi đã ${sprayed ? 'phun thuốc và ' : ''}kiểm tra lại, cây vẫn bệnh. Sửa kế hoạch giúp tôi.`;
  return `/chat?plan=${encodeURIComponent(plan.id)}&message=${encodeURIComponent(message)}`;
}
