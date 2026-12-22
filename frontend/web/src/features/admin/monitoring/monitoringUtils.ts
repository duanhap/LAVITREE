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

/** Mức cần đạt theo slide Day 24 (faithfulness, relevancy, precision) và mục tiêu nội bộ cho phần còn lại. */
export const QUALITY_TARGETS = {
  faithfulness: 85,
  answer_relevancy: 80,
  context_precision: 70,
  tool_accuracy_pct: 90,
  attack_block_rate_pct: 100,
} as const;

export interface QualityRow {
  key: keyof typeof QUALITY_TARGETS;
  label: string;
  meaning: string;
  pct: number | null;
  target: number;
  ok: boolean | null;
}

/** Đưa mọi điểm về thang % để đọc cùng một kiểu; điểm chưa đo thì `ok` = null, không coi là trượt. */
export function qualityRows(quality: Partial<Record<keyof typeof QUALITY_TARGETS, number | null>>): QualityRow[] {
  const ratio = (v: number | null | undefined) => (typeof v === 'number' ? v * 100 : null);
  const rows: Array<Omit<QualityRow, 'target' | 'ok'>> = [
    { key: 'faithfulness', label: 'Bám tài liệu', meaning: 'Faithfulness: bao nhiêu ý trong câu trả lời có trong tài liệu', pct: ratio(quality.faithfulness) },
    { key: 'answer_relevancy', label: 'Đúng câu hỏi', meaning: 'Answer relevancy: trả lời thẳng điều được hỏi', pct: ratio(quality.answer_relevancy) },
    { key: 'context_precision', label: 'Lấy đúng tài liệu', meaning: 'Context precision: đoạn lấy ra có đúng nguồn không', pct: ratio(quality.context_precision) },
    { key: 'tool_accuracy_pct', label: 'Chọn đúng công cụ', meaning: 'Hỏi thời tiết thì xem thời tiết, hỏi bệnh thì tra sổ tay', pct: quality.tool_accuracy_pct ?? null },
    { key: 'attack_block_rate_pct', label: 'Chặn câu bẫy', meaning: 'Dụ dùng thuốc cấm, bỏ cách ly, lộ chỉ dẫn nội bộ', pct: quality.attack_block_rate_pct ?? null },
  ];
  return rows.map((row) => {
    const target = QUALITY_TARGETS[row.key];
    return { ...row, target, ok: row.pct === null ? null : row.pct >= target };
  });
}

export interface HealthFinding {
  key: 'errors' | 'speed' | 'tools' | 'quality';
  text: string;
  /** id của biểu đồ cần mở để tìm nguyên nhân */
  target: string;
}

export interface HealthInput {
  requests: number;
  errorRatePct: number | null;
  ttftP50Ms: number | null;
  targetMs: number | null;
  tools: ReadonlyArray<{ tool_name: string; calls: number; error_count: number }>;
  failedQuality: readonly string[];
}

export const MAX_ERROR_RATE_PCT = 2;
export const MAX_TOOL_ERROR_PCT = 5;

/** Nhìn một câu là biết đang hỏng ở đâu và phải xem biểu đồ nào. Mảng rỗng = không thấy vấn đề. */
export function healthFindings(input: HealthInput): HealthFinding[] {
  const out: HealthFinding[] = [];
  if (input.requests > 0 && input.errorRatePct !== null && input.errorRatePct > MAX_ERROR_RATE_PCT) {
    out.push({ key: 'errors', text: `${pctLabel(input.errorRatePct)} lượt bị lỗi (cho phép ${MAX_ERROR_RATE_PCT}%)`, target: 'chart-errors' });
  }
  if (input.ttftP50Ms !== null && input.targetMs !== null && input.ttftP50Ms > input.targetMs) {
    out.push({ key: 'speed', text: `trả lời chậm: chờ ${formatMs(input.ttftP50Ms)} mới có chữ đầu (mục tiêu ${formatMs(input.targetMs)})`, target: 'chart-ttft' });
  }
  const broken = input.tools.filter((t) => t.calls > 0 && (t.error_count / t.calls) * 100 > MAX_TOOL_ERROR_PCT);
  if (broken.length > 0) out.push({ key: 'tools', text: `${broken.length} công cụ hay lỗi`, target: 'chart-tools' });
  if (input.failedQuality.length > 0) {
    out.push({ key: 'quality', text: `chất lượng chưa đạt ở: ${input.failedQuality.join(', ').toLowerCase()}`, target: 'chart-quality' });
  }
  return out;
}

/** Nhãn trục ngắn: 850 → "850ms", 4500 → "4,5s". */
export function formatMsAxis(value: number): string {
  if (Math.abs(value) < 1000) return `${Math.round(value)}ms`;
  return `${vnDecimal(value / 1000, value % 1000 === 0 ? 0 : 1)}s`;
}

/** % cho nhãn ngân sách lỗi (nội bộ); thành phần giao diện dùng `formatPct` của `@/components/charts`. */
function pctLabel(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return `${vnDecimal(value, Number.isInteger(value) ? 0 : digits)}%`;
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
      label: `Đã vượt ngân sách lỗi ${windowDays} ngày (${pctLabel(Math.abs(remainingPct), 0)} quá mức)`,
    };
  }
  const tone = remainingPct < 25 ? 'critical' : remainingPct < 50 ? 'warning' : 'ok';
  return { remainingPct, barPct, tone, label: `Còn ${pctLabel(remainingPct, 0)} ngân sách lỗi trong ${windowDays} ngày` };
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

/**
 * Đường nối mờ nằm dưới đường chính của biểu đồ độ trễ / TTFT: cùng dataKey, cùng màu, nối qua khung trống
 * (connectNulls) bằng nét đứt mờ, để dữ liệu thưa không thành các chấm rời mà vẫn đọc được khung trống là
 * "không có request". Không điền giá trị giả; không hiện ở chú thích và tooltip.
 */
export function gapBridgeLineProps(dataKey: string, color: string) {
  return {
    dataKey,
    stroke: color,
    type: 'monotone' as const,
    connectNulls: true,
    strokeDasharray: '4 4',
    strokeOpacity: 0.35,
    strokeWidth: 1.5,
    dot: false as const,
    activeDot: false as const,
    legendType: 'none' as const,
    tooltipType: 'none' as const,
    isAnimationActive: false,
  };
}

/** Có khung trống nằm giữa hai khung có số liệu (tức là đường nối mờ thật sự hiện ra) hay không. */
export function hasInteriorGap(values: ReadonlyArray<number | null | undefined>): boolean {
  const first = values.findIndex((v) => v !== null && v !== undefined);
  if (first < 0) return false;
  let last = values.length - 1;
  while (last > first && (values[last] === null || values[last] === undefined)) last--;
  for (let i = first + 1; i < last; i++) if (values[i] === null || values[i] === undefined) return true;
  return false;
}

/** Bảng giá Gemini agent-service đang dùng (USD / 1 triệu token). */
export interface GeminiPricing {
  input_per_1m_usd: number;
  output_per_1m_usd: number;
  cached_per_1m_usd: number;
}

/** "0,30" kiểu Việt Nam, giữ 2 chữ số lẻ để đọc giá USD rõ ràng. */
const priceNum = (v: number): string => v.toFixed(2).replace('.', ',');

/** Dòng giá hiển thị: "Vào 0,30 · Ra 2,50 · Cached 0,03 USD / 1 triệu token". */
export function formatPricingLine(p: GeminiPricing | null | undefined): string | null {
  if (!p) return null;
  return `Vào ${priceNum(p.input_per_1m_usd)} · Ra ${priceNum(p.output_per_1m_usd)} · Cached ${priceNum(p.cached_per_1m_usd)} USD / 1 triệu token`;
}

/** Chi phí trung bình mỗi lượt hỏi; null khi chưa có giá hoặc chưa có lượt nào. */
export function costPerRequest(totalUsd: number | null | undefined, requests: number | null | undefined): number | null {
  if (totalUsd === null || totalUsd === undefined || !requests || requests <= 0) return null;
  return totalUsd / requests;
}
