/**
 * Hàm thuần cho tab "Giám sát" (TASK-43): chọn bucket, định dạng ms/s, % ngân sách lỗi, nhãn trục giờ VN.
 * Không phụ thuộc React để test bằng `node --test`.
 */

export type BucketSizeName = '5m' | '15m' | '1h' | '6h' | '1d';

export const WINDOW_PRESETS: ReadonlyArray<{ hours: number; label: string; short: string }> = [
  { hours: 1, label: '1 giờ qua', short: '1h' },
  { hours: 6, label: '6 giờ qua', short: '6h' },
  { hours: 24, label: '24 giờ qua', short: '24h' },
  { hours: 168, label: '7 ngày qua', short: '7 ngày' },
  { hours: 720, label: '30 ngày qua', short: '30 ngày' },
];

export const DEFAULT_WINDOW_HOURS = 24;

/** Giống backend: ≤ 6h → 5m; ≤ 48h → 1h; ≤ 7 ngày → 6h; còn lại → 1d. */
export function resolveAutoBucket(hours: number): BucketSizeName {
  if (hours <= 6) return '5m';
  if (hours <= 48) return '1h';
  if (hours <= 24 * 7) return '6h';
  return '1d';
}

/** Chuẩn hoá giá trị `hours` đọc từ URL về một preset hợp lệ. */
export function normalizeWindowHours(raw: string | null | undefined): number {
  const n = Number(raw);
  return WINDOW_PRESETS.some((p) => p.hours === n) ? n : DEFAULT_WINDOW_HOURS;
}

function vnDecimal(value: number, digits: number): string {
  return value.toFixed(digits).replace('.', ',');
}

/** 850 → "850 ms"; 4500 → "4,5 s"; 12345 → "12,3 s"; null → "—". */
export function formatMs(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  if (Math.abs(value) < 1000) return `${Math.round(value)} ms`;
  const seconds = value / 1000;
  return `${vnDecimal(seconds, seconds >= 100 ? 0 : 1)} s`;
}

/** Nhãn trục ngắn: 850 → "850ms", 4500 → "4,5s". */
export function formatMsAxis(value: number): string {
  if (Math.abs(value) < 1000) return `${Math.round(value)}ms`;
  return `${vnDecimal(value / 1000, value % 1000 === 0 ? 0 : 1)}s`;
}

export function formatPct(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return `${vnDecimal(value, Number.isInteger(value) ? 0 : digits)}%`;
}

export function formatUsd(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  if (value === 0) return '$0';
  if (value < 0.01) return `$${value.toFixed(4)}`;
  if (value < 1) return `$${value.toFixed(3)}`;
  return `$${value.toFixed(2)}`;
}

export function formatCompact(value: number): string {
  if (Math.abs(value) >= 1_000_000) return `${vnDecimal(value / 1_000_000, 1)}M`;
  if (Math.abs(value) >= 1_000) return `${vnDecimal(value / 1_000, 1)}k`;
  return String(Math.round(value));
}

export interface BudgetView {
  /** Phần trăm còn lại thật (có thể âm khi đã tiêu quá ngân sách); null khi chưa có request. */
  remainingPct: number | null;
  /** Độ rộng thanh tiến độ, kẹp trong 0..100. */
  barPct: number;
  tone: 'ok' | 'warning' | 'critical' | 'none';
  label: string;
}

/** "còn X% ngân sách lỗi trong N ngày" từ phản hồi `/observability/slo`. */
export function computeBudgetView(remainingPct: number | null | undefined, windowDays: number): BudgetView {
  if (remainingPct === null || remainingPct === undefined || Number.isNaN(remainingPct)) {
    return { remainingPct: null, barPct: 0, tone: 'none', label: `Chưa có request trong ${windowDays} ngày` };
  }
  const barPct = Math.max(0, Math.min(100, remainingPct));
  if (remainingPct < 0) {
    return {
      remainingPct,
      barPct: 0,
      tone: 'critical',
      label: `Đã vượt ngân sách lỗi ${windowDays} ngày (${formatPct(Math.abs(remainingPct), 0)} quá mức)`,
    };
  }
  const tone = remainingPct < 25 ? 'critical' : remainingPct < 50 ? 'warning' : 'ok';
  return { remainingPct, barPct, tone, label: `Còn ${formatPct(remainingPct, 0)} ngân sách lỗi trong ${windowDays} ngày` };
}

/**
 * Nhãn trục từ `bucket_start` ISO có offset +07:00 (đã là giờ VN): cắt chuỗi, không phụ thuộc múi giờ trình duyệt.
 * Bucket < 1 ngày → "HH:mm" (6h kèm ngày), 1 ngày → "dd/MM".
 */
export function formatBucketTick(iso: string, bucket: BucketSizeName | string): string {
  const hhmm = iso.slice(11, 16);
  const ddmm = `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  if (bucket === '1d') return ddmm;
  if (bucket === '6h') return `${ddmm} ${hhmm}`;
  return hhmm;
}

/** Nhãn đầy đủ cho tooltip: "14:00–15:00 10/12". */
export function formatBucketRange(iso: string, bucketSeconds: number): string {
  const hh = Number(iso.slice(11, 13));
  const mm = Number(iso.slice(14, 16));
  const endMin = (hh * 60 + mm + bucketSeconds / 60) % (24 * 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  const end = `${pad(Math.floor(endMin / 60))}:${pad(endMin % 60)}`;
  const ddmm = `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  if (bucketSeconds >= 86400) return `Ngày ${ddmm}`;
  return `${iso.slice(11, 16)}–${end} ${ddmm}`;
}

/** Giờ VN "hh:mm" cho dòng "cập nhật hh:mm", không phụ thuộc múi giờ máy. */
export function formatClockVn(epochMs: number): string {
  return new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Ho_Chi_Minh',
  }).format(new Date(epochMs));
}

/** Khung giờ của một khung đi sâu, hiển thị trong bộ lọc trang danh sách. */
export function formatEpochRangeVn(fromEpoch: number, toEpoch: number): string {
  const fmt = new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    hour12: false,
    timeZone: 'Asia/Ho_Chi_Minh',
  });
  return `${fmt.format(new Date(fromEpoch * 1000))} → ${fmt.format(new Date(toEpoch * 1000))}`;
}

/** Query string để chuyển sang tab danh sách trace, lọc đúng khung giờ của bucket. */
export function buildDrilldownSearch(fromEpoch: number, toEpoch: number, filter?: string): string {
  const params = new URLSearchParams();
  params.set('tab', 'traces');
  params.set('from_epoch', String(Math.floor(fromEpoch)));
  params.set('to_epoch', String(Math.ceil(toEpoch)));
  if (filter && filter !== 'all') params.set('filter', filter);
  return params.toString();
}

export function burnRateTone(value: number | null | undefined, threshold: number): 'ok' | 'warning' | 'critical' {
  if (value === null || value === undefined) return 'ok';
  if (value > threshold) return 'critical';
  if (value > 1) return 'warning';
  return 'ok';
}

const VN_OFFSET_SECONDS = 7 * 3600;

/** epoch giây → "dd/MM/yyyy HH:mm" theo giờ VN (24 giờ), không phụ thuộc múi giờ / locale trình duyệt. */
export function formatVnDateTimeInput(epoch: number | null | undefined): string {
  if (epoch === null || epoch === undefined || !Number.isFinite(epoch)) return '';
  const d = new Date((Math.floor(epoch) + VN_OFFSET_SECONDS) * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/**
 * "dd/MM/yyyy HH:mm" (giờ VN, 24 giờ) → epoch giây; sai định dạng hoặc ngày không tồn tại → null.
 * Chấp nhận 1 chữ số cho ngày/tháng/giờ.
 */
export function parseVnDateTimeInput(value: string): number | null {
  const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})\s*$/.exec(value);
  if (!m) return null;
  const [day, month, year, hour, minute] = m.slice(1).map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  const utcMs = Date.UTC(year, month - 1, day, hour, minute);
  const check = new Date(utcMs);
  if (check.getUTCDate() !== day || check.getUTCMonth() !== month - 1) return null;
  return utcMs / 1000 - VN_OFFSET_SECONDS;
}
