import { toast } from 'sonner';
import { extractCarePlanError, updateCarePlan } from './carePlanApi';
import { notifyCarePlansChanged } from './carePlanEvents';
import type { CarePlan } from './types';

type PlanRef = Pick<CarePlan, 'id' | 'title' | 'row_version'>;

/** Lấy kế hoạch đã cất ra lại: lên lịch, thông báo và Lavi như trước. */
export async function restorePlan(plan: PlanRef): Promise<boolean> {
  try {
    await updateCarePlan(plan.id, { status: 'ACTIVE', row_version: plan.row_version });
    toast.success(`Đã lấy "${plan.title}" ra lại.`);
    return true;
  } catch (err) {
    toast.error(extractCarePlanError(err).detail);
    return false;
  } finally {
    notifyCarePlansChanged();
  }
}

/**
 * "Cất đi": cách duy nhất để một kế hoạch thôi hiện (thay cho Ẩn, Cất và Kết thúc vụ trước đây).
 * Lưu ở máy chủ nên máy nào cũng như nhau: rời khỏi lịch, thông báo và Lavi. Bấm nhầm thì có nút Hoàn tác.
 */
export async function archivePlan(plan: PlanRef): Promise<boolean> {
  try {
    const saved = await updateCarePlan(plan.id, { status: 'ARCHIVED', row_version: plan.row_version });
    toast.success(`Đã cất "${plan.title}". Xem lại ở cuối trang "Lịch & kế hoạch".`, {
      duration: 10_000,
      action: { label: 'Hoàn tác', onClick: () => void restorePlan(saved) },
    });
    return true;
  } catch (err) {
    toast.error(extractCarePlanError(err).detail);
    return false;
  } finally {
    notifyCarePlansChanged();
  }
}
