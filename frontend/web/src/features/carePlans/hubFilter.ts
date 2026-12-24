/**
 * TASK-70 (bổ sung): bộ lọc trang Tài khoản. Cấp 1 chọn địa điểm ("Tất cả" hoặc một tỉnh/thành như lưu trên kế hoạch),
 * kế hoạch không cần nữa thì "Cất đi" (lưu ở máy chủ). Phần thuần, không React, để kiểm thử.
 */

export const ALL_LOCATIONS = '__all__';
/** Kế hoạch chưa ghi địa điểm gom vào một nhóm riêng. */
export const NO_LOCATION = '__none__';
export const NO_LOCATION_LABEL = 'Chưa có địa điểm';

export interface HubPlanLike {
  id: string;
  location: string | null;
}

export interface LocationGroup {
  /** Khóa chuẩn hóa (chữ thường, bỏ khoảng trắng hai đầu), hoặc NO_LOCATION. */
  key: string;
  /** Tên hiện cho người dùng: cách viết của kế hoạch đầu tiên ở nơi đó. */
  label: string;
  planIds: string[];
}

export const locationKey = (location: string | null | undefined): string => {
  const t = (location ?? '').trim().toLowerCase();
  return t ? t : NO_LOCATION;
};

/** Gom kế hoạch theo địa điểm, giữ thứ tự xuất hiện; nhóm "Chưa có địa điểm" luôn ở cuối. */
export function groupLocations(plans: HubPlanLike[]): LocationGroup[] {
  const map = new Map<string, LocationGroup>();
  for (const p of plans) {
    const key = locationKey(p.location);
    const g = map.get(key);
    if (g) g.planIds.push(p.id);
    else map.set(key, { key, label: key === NO_LOCATION ? NO_LOCATION_LABEL : (p.location as string).trim(), planIds: [p.id] });
  }
  const list = Array.from(map.values());
  return [...list.filter((g) => g.key !== NO_LOCATION), ...list.filter((g) => g.key === NO_LOCATION)];
}

/** Địa điểm đã lưu không còn (xóa hết kế hoạch ở đó) thì về "Tất cả". */
export function resolveLocation(saved: string | null | undefined, groups: LocationGroup[]): string {
  if (!saved || saved === ALL_LOCATIONS) return ALL_LOCATIONS;
  return groups.some((g) => g.key === saved) ? saved : ALL_LOCATIONS;
}

/** Kế hoạch ở địa điểm đang chọn (cho danh sách "Kế hoạch đang chạy"). */
export function plansAtLocation<P extends HubPlanLike>(plans: P[], location: string): P[] {
  return location === ALL_LOCATIONS ? plans : plans.filter((p) => locationKey(p.location) === location);
}

/** Lavi soạn thẻ mới thay thẻ cũ: thêm thẻ mới, bỏ các thẻ cũ máy chủ đã bỏ (24/12: thẻ cũ nằm lại, bấm nút nào cũng báo lỗi). */
export function withNewProposal<Q extends { id: string }>(proposals: Q[], item: Q, supersededIds: readonly string[] = []): Q[] {
  const gone = new Set(supersededIds);
  const rest = proposals.filter((p) => !gone.has(p.id));
  return rest.some((p) => p.id === item.id) ? rest : [item, ...rest];
}

/** Đề xuất của kế hoạch đã cất thì không hiện; đề xuất tạo kế hoạch mới (chưa gắn kế hoạch nào) luôn hiện. */
export function openProposals<Q extends { care_plan_id: string | null }>(proposals: Q[], activePlans: Array<{ id: string }>): Q[] {
  const active = new Set(activePlans.map((p) => p.id));
  return proposals.filter((p) => !p.care_plan_id || active.has(p.care_plan_id));
}

/**
 * Cách hiện mưa trên lịch:
 * - 'row': các kế hoạch đang thấy cùng một địa điểm → hàng % sáng/chiều như cũ.
 * - 'chip': nhiều địa điểm → không hiện một nơi như thể cho mọi vườn; mỗi việc phun tự gắn mưa theo địa điểm của nó.
 * - 'none': chưa kế hoạch nào có địa điểm.
 */
export type RainDisplay = 'row' | 'chip' | 'none';

export function rainDisplay(plans: HubPlanLike[]): RainDisplay {
  const keys = new Set(plans.map((p) => locationKey(p.location)).filter((k) => k !== NO_LOCATION));
  if (keys.size === 0) return 'none';
  return keys.size === 1 ? 'row' : 'chip';
}

// ---- Ghi nhớ lựa chọn theo từng người dùng ----

export interface HubFilterState {
  location: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const hubFilterKey = (userId: string) => `lavitree:account-hub-filter:${userId}`;

/** Đọc lựa chọn đã lưu; hỏng / không có thì "Tất cả". */
export function loadHubFilter(storage: StorageLike | null | undefined, userId: string | null | undefined): HubFilterState {
  const empty: HubFilterState = { location: ALL_LOCATIONS };
  if (!storage || !userId) return empty;
  try {
    const raw = JSON.parse(storage.getItem(hubFilterKey(userId)) || 'null');
    if (!raw || typeof raw !== 'object') return empty;
    return { location: typeof raw.location === 'string' ? raw.location : ALL_LOCATIONS };
  } catch {
    return empty;
  }
}

export function saveHubFilter(storage: StorageLike | null | undefined, userId: string | null | undefined, state: HubFilterState): void {
  if (!storage || !userId) return;
  try {
    storage.setItem(hubFilterKey(userId), JSON.stringify(state));
  } catch {
    // Bộ nhớ đầy / bị chặn: bỏ qua, lần sau về mặc định
  }
}

/** Hạn cuối phun còn trong 7 ngày tới (kể cả hôm nay, hoặc đã qua) thì tô đỏ. Ngày dạng yyyy-MM-dd. */
export function sprayDeadlineSoon(lastSafeSprayDate: string | null | undefined, today: string, days = 7): boolean {
  if (!lastSafeSprayDate) return false;
  const d = Date.parse(`${lastSafeSprayDate.slice(0, 10)}T00:00:00Z`);
  const t = Date.parse(`${today}T00:00:00Z`);
  if (Number.isNaN(d) || Number.isNaN(t)) return false;
  return (d - t) / 86_400_000 <= days;
}
