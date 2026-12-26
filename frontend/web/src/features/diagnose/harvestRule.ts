/**
 * B3 (TASK-68): trang kết quả khám dùng cùng luật thời gian cách ly với Lavi
 * (agent-service guardrails.pre_filter_medicines) và Core (HarvestPhiRule):
 * - Vật tư canh tác và chế phẩm sinh học có thời gian cách ly 0 ngày: luôn dùng được.
 * - Thuốc khác: chỉ dùng được khi đã biết số ngày tới lúc hái VÀ số ngày đó lớn hơn thời gian cách ly.
 *   Bằng nhau là không dùng được. Chưa biết ngày hái: chưa nên dùng.
 * - Thiếu thời gian cách ly ở thuốc: coi như không an toàn (999 ngày).
 * File thuần (không import runtime) để chạy được bằng node --test.
 */

export type HarvestStatus = 'always' | 'usable' | 'blocked' | 'needs_date';

export const FARMING_SUPPLY_TYPE = 'Vật tư canh tác';
const UNKNOWN_PHI_DAYS = 999;

export interface MedicineLike {
  medicine_type?: string | null;
  phi_days?: number | null;
}

export interface HarvestBucket {
  key: string;
  label: string;
  /** Cận dưới của khoảng (bảo thủ): "1–2 tuần" là 7 ngày. null = chưa biết. */
  days: number | null;
}

export const HARVEST_BUCKETS: HarvestBucket[] = [
  { key: 'lt1w', label: 'Dưới 1 tuần', days: 0 },
  { key: '1-2w', label: '1–2 tuần', days: 7 },
  { key: '2-4w', label: '2–4 tuần', days: 14 },
  { key: 'gt1m', label: 'Hơn 1 tháng', days: 30 },
  { key: 'unknown', label: 'Chưa biết', days: null },
];

export function bucketDays(key: string): number | null {
  const found = HARVEST_BUCKETS.find(b => b.key === key);
  return found ? found.days : null;
}

/** Số ngày từ hôm nay tới ngày hái (yyyy-mm-dd). Ngày đã qua: 0 (đang hái). Ngày sai định dạng: null. */
export function daysUntilIso(dateIso: string, todayIso: string): number | null {
  const parse = (s: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((s || '').trim());
    return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : NaN;
  };
  const target = parse(dateIso);
  const today = parse(todayIso);
  if (Number.isNaN(target) || Number.isNaN(today)) return null;
  return Math.max(0, Math.round((target - today) / 86400000));
}

/** Câu trả lời "bao lâu nữa hái" của một lần khám. days = null nghĩa là người dùng chưa biết. */
export interface HarvestChoice {
  source: 'plan' | 'bucket' | 'date';
  days: number | null;
  label: string;
  planId?: string;
  bucketKey?: string;
  date?: string;
  /** Ngày trả lời (yyyy-mm-dd): mở lại hồ sơ hôm khác thì trừ đi số ngày đã qua. */
  answeredOn?: string;
}

/**
 * Câu trả lời đã lưu, tính lại cho hôm nay. Khoảng ngày trừ dần theo ngày đã qua (vẫn lấy cận dưới cho an toàn);
 * đã quá khoảng hoặc quá ngày hái thì null để hỏi lại. Theo kế hoạch: trang đọc lại ngày hái từ kế hoạch.
 */
export function harvestChoiceToday(saved: HarvestChoice | null, todayIso: string): HarvestChoice | null {
  if (!saved || saved.days === null) return saved;
  if (saved.source === 'date' && saved.date) {
    return saved.date < todayIso ? null : { ...saved, days: daysUntilIso(saved.date, todayIso) };
  }
  const passed = saved.answeredOn ? daysUntilIso(todayIso, saved.answeredOn) ?? 0 : 0;
  if (passed === 0) return saved;
  // "Dưới 1 tuần" lưu là 0 ngày: còn đúng trong 7 ngày
  if (passed >= (saved.days || 7)) return null;
  return { ...saved, days: Math.max(0, saved.days - passed) };
}

function normType(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

/** Số ngày cách ly dùng để so (thiếu thì 999). */
export function effectivePhiDays(item: MedicineLike): number {
  const v = item.phi_days;
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : UNKNOWN_PHI_DAYS;
}

export function classifyMedicine(item: MedicineLike, harvestDays: number | null | undefined): HarvestStatus {
  const type = normType(item.medicine_type);
  if (type === normType(FARMING_SUPPLY_TYPE)) return 'always';
  const phi = effectivePhiDays(item);
  if (type === 'sinh học' && phi === 0) return 'always';
  if (harvestDays === null || harvestDays === undefined) return 'needs_date';
  return harvestDays > phi ? 'usable' : 'blocked';
}

/**
 * Bước phác đồ ghi thời gian cách ly bằng chữ ("7-14 ngày", "Không"). Lấy số lớn nhất (bảo thủ).
 * Không ghi hoặc ghi "không" thì 0 (bước canh tác / sinh học).
 */
export function parseIsolationDays(text: string | null | undefined): number {
  const t = (text ?? '').trim().toLowerCase();
  if (!t || t.includes('không')) return 0;
  const nums = (t.match(/\d+/g) ?? []).map(Number);
  return nums.length ? Math.max(...nums) : UNKNOWN_PHI_DAYS;
}

/**
 * UAT 22/12: bệnh chưa gán thuốc nên bước hóa học ghi "Theo nhãn thuốc" (không có số). Trước đây coi là 999 ngày nên còn
 * 109 ngày mới hái vẫn bị gạch. Số ngày tùy thuốc người dùng chọn: đã biết ngày hái thì hiện bước kèm lời dặn xem nhãn,
 * chỉ chặn khi đang hái (0 ngày).
 */
export function isFollowLabel(isolationDays: string | null | undefined): boolean {
  return (isolationDays ?? '').toLowerCase().includes('nhãn');
}

export function classifyStep(isolationDays: string | null | undefined, harvestDays: number | null | undefined): HarvestStatus {
  if (isFollowLabel(isolationDays) && !/\d/.test(isolationDays ?? '')) {
    if (harvestDays === null || harvestDays === undefined) return 'needs_date';
    return harvestDays > 0 ? 'usable' : 'blocked';
  }
  const phi = parseIsolationDays(isolationDays);
  if (phi === 0) return 'always';
  if (harvestDays === null || harvestDays === undefined) return 'needs_date';
  return harvestDays > phi ? 'usable' : 'blocked';
}

export interface SplitResult<T> {
  always: T[];
  usable: T[];
  blocked: T[];
  needsDate: T[];
}

export function splitByHarvest<T>(items: T[], statusOf: (item: T) => HarvestStatus): SplitResult<T> {
  const out: SplitResult<T> = { always: [], usable: [], blocked: [], needsDate: [] };
  for (const item of items) {
    const s = statusOf(item);
    if (s === 'always') out.always.push(item);
    else if (s === 'usable') out.usable.push(item);
    else if (s === 'blocked') out.blocked.push(item);
    else out.needsDate.push(item);
  }
  return out;
}

/** N trong "chỉ dùng nếu còn hơn N ngày mới hái": thời gian cách ly nhỏ nhất trong nhóm (999 nếu không rõ). */
export function smallestPhi(values: number[]): number | null {
  return values.length ? Math.min(...values) : null;
}

/**
 * UAT 21/12 (rà UX): tiêu đề cũ lấy số ngày NHỎ NHẤT ("chỉ dùng nếu còn hơn 3 ngày mới hái") trong khi hầu hết thuốc
 * phải chờ 7 ngày: bà con phun lúc còn 4 ngày là sai. Các thuốc chờ khác nhau thì nói khoảng và bảo xem từng thuốc.
 */
export function phiHeadline(values: number[], subject: string, verb: string): string {
  const known = values.filter((v) => Number.isFinite(v) && v >= 0 && v < UNKNOWN_PHI_DAYS);
  if (!known.length) return `${subject}: chỉ ${verb} khi biết ngày hái`;
  const lo = Math.min(...known);
  const hi = Math.max(...known);
  const unknownNote = known.length < values.length ? '; thuốc chưa rõ số ngày thì hỏi chuyên gia trước' : '';
  if (lo === hi) return `${subject}: chỉ ${verb} nếu còn hơn ${hi} ngày mới hái${unknownNote}`;
  return `${subject}: mỗi thuốc phải chờ từ ${lo} đến ${hi} ngày sau khi phun mới được hái, xem số ngày ở từng thuốc${unknownNote}`;
}

function foldVi(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Kế hoạch có cùng loại cây với kết quả khám ("Cà chua" khớp "cà chua"; "Bí đỏ / Bí ngô" khớp một trong các tên). */
export function samePlant(planPlant: string | null | undefined, resultPlant: string | null | undefined): boolean {
  const target = foldVi(resultPlant);
  if (!target) return false;
  return (planPlant ?? '')
    .split(/[/,()]/)
    .map(foldVi)
    .some(name => name.length > 0 && (name === target || target.split(/[/,()]/).map(s => s.trim()).includes(name)));
}
