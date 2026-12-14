/**
 * TASK-70: báo cho các nơi đang hiện kế hoạch (khung chat, trang Tài khoản) tải lại khi một nơi khác vừa đổi
 * kế hoạch hoặc đề xuất. Trang Tài khoản dùng react-query; khung chat dùng useCarePlans (state riêng),
 * nên cần thêm sự kiện này để không phải tải lại trang.
 */
export const CARE_PLANS_CHANGED_EVENT = 'lavitree:care-plans-changed';

export function notifyCarePlansChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CARE_PLANS_CHANGED_EVENT));
}
