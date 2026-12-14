const DAY_MS = 24 * 3600 * 1000;
const VN_OFFSET_MS = 7 * 3600 * 1000;

/** Ngày (giờ Việt Nam) sau hôm nay `days` ngày, dạng yyyy-mm-dd cho ô chọn ngày. */
export function isoDateAfter(days: number, nowMs: number = Date.now()): string {
  return new Date(nowMs + VN_OFFSET_MS + days * DAY_MS).toISOString().slice(0, 10);
}

/** Số ngày từ hôm nay (giờ Việt Nam) tới ngày đã chọn; ngày trống, sai hoặc đã qua -> null (chưa rõ). */
export function daysUntil(isoDate: string, nowMs: number = Date.now()): number | null {
  const target = Date.parse(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(target)) return null;
  const days = Math.round((target - Date.parse(`${isoDateAfter(0, nowMs)}T00:00:00Z`)) / DAY_MS);
  return days >= 0 && days <= 3650 ? days : null;
}

/** P2 (UAT Gemini 14/12): nút chọn nhanh ngày thu hoạch cạnh ô ngày, khỏi phải bấm lịch kiểu mm/dd/yyyy. */
export const HARVEST_QUICK_PICKS: ReadonlyArray<{ label: string; days: number }> = [
  { label: '1 tuần', days: 7 },
  { label: '2 tuần', days: 14 },
  { label: '1 tháng', days: 30 },
  { label: '2 tháng', days: 60 },
  { label: '3 tháng', days: 90 },
];

/** Ngày sau hôm nay `days` ngày, viết kiểu Việt Nam dd/mm/yyyy. */
export function vnDateAfter(days: number, nowMs: number = Date.now()): string {
  const [y, m, d] = isoDateAfter(days, nowMs).split('-');
  return `${d}/${m}/${y}`;
}
