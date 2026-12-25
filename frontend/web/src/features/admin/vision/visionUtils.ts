/**
 * Hàm thuần cho tab "Nhận diện ảnh" (TASK-44): định dạng tỷ lệ/độ tin cậy, cách hiện độ chính xác
 * theo chuyên gia (kể cả mẫu ít), trạng thái dịch vụ, lớp tăng/giảm mạnh và link sang Ca chuyên gia.
 * Không phụ thuộc React hay alias `@/` để test bằng `node --test`.
 */
import type { VisionClassShare, VisionConfusion, VisionDrift, VisionExpertAccuracy, VisionHealth } from './types';

function vn(value: number, digits: number): string {
  return value.toFixed(digits).replace('.', ',');
}

function missing(v: number | null | undefined): v is null | undefined {
  return v === null || v === undefined || Number.isNaN(v);
}

/** Tỷ lệ đã nhân 100: 12 → "12%", 9.09 → "9,1%", 0 → "0%", null → "—". */
export function formatRate(pct: number | null | undefined): string {
  if (missing(pct)) return '—';
  const rounded = Math.round(pct * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}%` : `${vn(rounded, 1)}%`;
}

/** Độ tin cậy 0–1: 0.9462 → "0,95"; null → "—". */
export function formatConfidence(value: number | null | undefined, digits = 2): string {
  if (missing(value)) return '—';
  return vn(value, digits);
}

/** Chênh lệch có dấu: -0.12 → "−0,12", 0.03 → "+0,03". */
export function formatSignedConfidence(value: number | null | undefined): string {
  if (missing(value)) return '—';
  if (Math.abs(value) < 0.005) return '0,00';
  return `${value < 0 ? '−' : '+'}${vn(Math.abs(value), 2)}`;
}

/** Điểm phần trăm có dấu: 6.25 → "+6,3 đ%", -4 → "−4 đ%". */
export function formatDeltaPoints(value: number | null | undefined): string {
  if (missing(value)) return '—';
  const r = Math.round(Math.abs(value) * 10) / 10;
  const num = Number.isInteger(r) ? String(r) : vn(r, 1);
  return `${value < 0 ? '−' : '+'}${num} đ%`;
}

/** Nhãn cửa sổ độ chính xác: 720 → "30 ngày", 2160 → "90 ngày" (mặc định 30 ngày khi thiếu số). */
export function expertWindowLabel(acc: { window_hours?: number | null } | null | undefined): string {
  const h = acc?.window_hours && acc.window_hours > 0 ? acc.window_hours : 720;
  return h % 24 === 0 ? `${h / 24} ngày` : `${h} giờ`;
}

export const EXPERT_EMPTY_TEXT =
  'Cần chuyên gia đánh dấu Đúng/Sai trong mục Ca chuyên gia để có số này';

export interface AccuracyView {
  /** "80%" hoặc "—". */
  value: string;
  /** "40 ca đã duyệt" / "chưa có ca nào". */
  sub: string;
  /** true khi có ca nhưng dưới ngưỡng tin cậy (backend `low_sample`). */
  lowSample: boolean;
  /** Câu cảnh báo/ghi chú cho người xem; null khi không cần. */
  note: string | null;
  tone: 'good' | 'bad' | 'default';
  empty: boolean;
}

/**
 * Cách hiện độ chính xác theo chuyên gia. `accuracy_pct = correct / (correct + incorrect)`,
 * ca "chưa kết luận" không vào mẫu số. Dưới `min_sample` ca thì vẫn hiện số nhưng kèm cảnh báo mẫu ít,
 * và không tô màu tốt/xấu để khỏi gây hiểu nhầm.
 */
export function accuracyView(acc: VisionExpertAccuracy | null | undefined, goodAtPct = 70): AccuracyView {
  if (!acc || acc.reviewed === 0) {
    return { value: '—', sub: 'chưa có ca nào', lowSample: false, note: EXPERT_EMPTY_TEXT, tone: 'default', empty: true };
  }
  const decided = acc.correct + acc.incorrect;
  const value = formatRate(acc.accuracy_pct);
  const sub = `${acc.reviewed} ca đã duyệt${acc.inconclusive > 0 ? ` · ${acc.inconclusive} chưa kết luận` : ''}`;
  if (acc.low_sample) {
    return {
      value,
      sub,
      lowSample: true,
      note: `Mẫu ít (${acc.reviewed} < ${acc.min_sample} ca): con số chưa đáng tin`,
      tone: 'default',
      empty: false,
    };
  }
  if (decided === 0 || missing(acc.accuracy_pct)) {
    return { value: '—', sub, lowSample: false, note: 'Các ca đã duyệt đều "chưa kết luận được"', tone: 'default', empty: false };
  }
  return { value, sub, lowSample: false, note: null, tone: acc.accuracy_pct >= goodAtPct ? 'good' : 'bad', empty: false };
}

export type ServiceState = 'ok' | 'not_loaded' | 'down' | 'unknown';

export interface HealthView {
  state: ServiceState;
  label: string;
  modelVersion: string;
  oodThreshold: string;
  numClasses: string;
}

/** Thẻ trạng thái dịch vụ: model đã nạp (xanh) / chưa nạp, không trả lời (đỏ); ngưỡng OOD `null` → "Đang tắt". */
export function healthView(h: VisionHealth | null | undefined): HealthView {
  if (!h) return { state: 'unknown', label: 'Chưa rõ', modelVersion: '—', oodThreshold: '—', numClasses: '—' };
  const state: ServiceState = !h.reachable ? 'down' : h.model_loaded ? 'ok' : 'not_loaded';
  const label = state === 'ok' ? 'Model đã nạp' : state === 'down' ? 'ai-service không trả lời' : 'Model chưa nạp';
  return {
    state,
    label,
    modelVersion: h.model_version ?? '—',
    oodThreshold: !h.reachable ? '—' : missing(h.ood_threshold) ? 'Đang tắt' : vn(h.ood_threshold, 2),
    numClasses: missing(h.num_classes) ? '—' : String(h.num_classes),
  };
}

export type ShiftTone = 'up' | 'down' | 'new' | 'flat';

/** Lớp "đổi mạnh" khi tỷ lệ kỳ này lệch baseline ≥ `thresholdPoints` điểm %, hoặc lớp mới (baseline 0) chiếm ≥ ngưỡng. */
export function classShiftTone(c: Pick<VisionClassShare, 'pct' | 'baseline_pct' | 'baseline_count'>, thresholdPoints = 5): ShiftTone {
  if (missing(c.baseline_pct) || c.baseline_count === 0) return c.pct >= thresholdPoints ? 'new' : 'flat';
  const delta = c.pct - c.baseline_pct;
  if (delta >= thresholdPoints) return 'up';
  if (delta <= -thresholdPoints) return 'down';
  return 'flat';
}

export interface DriftView {
  ready: boolean;
  headline: string;
  tone: 'bad' | 'default';
}

/** Dòng tóm tắt drift; không đủ dữ liệu (delta null) thì nói rõ cần bao nhiêu lượt. */
export function driftView(d: VisionDrift | null | undefined, alertDrop = 0.1): DriftView {
  if (!d || missing(d.delta) || missing(d.week_median_confidence) || missing(d.baseline_median_confidence)) {
    const need = d?.min_samples ?? 20;
    return { ready: false, headline: `Chưa đủ dữ liệu để so sánh (cần ≥ ${need} lượt mỗi tuần)`, tone: 'default' };
  }
  return {
    ready: true,
    headline: `7 ngày qua ${formatConfidence(d.week_median_confidence)} so với ${formatConfidence(d.baseline_median_confidence)} (4 tuần trước), ${formatSignedConfidence(d.delta)}`,
    tone: -d.delta > alertDrop ? 'bad' : 'default',
  };
}

/** Link mở Ca chuyên gia lọc đúng cặp (model đoán → chuyên gia kết luận). */
export function confusionLink(c: Pick<VisionConfusion, 'predicted_class_code' | 'expert_disease_id'>): string {
  const q = new URLSearchParams({ predicted_class: c.predicted_class_code, expert_disease_id: String(c.expert_disease_id) });
  return `/admin/escalations?${q.toString()}`;
}

/** Tên lớp gọn cho trục: ưu tiên tên tiếng Việt (bỏ phần tiếng Anh trong ngoặc), rồi mã lớp. */
export function shortClassName(name: string | null | undefined, classCode: string): string {
  const base = (name ?? '').replace(/\s*\([^)]*\)\s*$/, '').trim();
  if (base) return base;
  const parts = classCode.split('___');
  return parts.length === 2 ? `${parts[0].replace(/_/g, ' ')}: ${parts[1].replace(/_/g, ' ')}` : classCode;
}

/** Bỏ dấu tiếng Việt và viết thường để tìm kiếm: "Bệnh Đốm lá" → "benh dom la". */
export function normalizeVi(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

export interface DiseaseLike {
  id: number;
  classCode: string;
  plantName: string;
  commonNameVi: string;
}

/**
 * Tìm bệnh cho ô "bệnh đúng" của hộp thẩm định: khớp mọi từ (không dấu) trên tên tiếng Việt, tên cây
 * và mã lớp; bỏ bệnh mà model đã đoán (`excludeClassCode`) vì "Model sai" thì bệnh đúng phải khác.
 */
export function searchDiseases<T extends DiseaseLike>(list: ReadonlyArray<T>, query: string, excludeClassCode?: string, limit = 50): T[] {
  const words = normalizeVi(query).split(/\s+/).filter(Boolean);
  const out: T[] = [];
  for (const d of list) {
    if (excludeClassCode && d.classCode === excludeClassCode) continue;
    const hay = normalizeVi(`${d.commonNameVi} ${d.plantName} ${d.classCode.replace(/_/g, ' ')}`);
    if (words.every((w) => hay.includes(w))) out.push(d);
    if (out.length >= limit) break;
  }
  return out;
}

/** Bệnh tự nhập thật ra đã có trong danh mục: cùng tên bệnh và cùng cây (bỏ dấu, bỏ chữ "bệnh" đầu và phần trong ngoặc). */
export function catalogMatch<T extends DiseaseLike>(list: ReadonlyArray<T>, other: { plant: string; disease: string }, excludeClassCode?: string): T | null {
  const plain = (s: string) => normalizeVi(s).replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  const name = (s: string) => plain(s).replace(/^benh /, '');
  const plant = plain(other.plant);
  const disease = name(other.disease);
  if (!plant || !disease) return null;
  return (
    list.find((d) => {
      if (d.classCode === excludeClassCode || plain(d.plantName) !== plant) return false;
      const known = name(d.commonNameVi);
      return known === disease || known === `${disease} ${plant}` || known === `${disease} tren ${plant}`;
    }) ?? null
  );
}

/**
 * Nhãn lớp trên trục: tên ngắn; tên nào trùng (ví dụ "Cây khỏe mạnh" của nhiều cây) thì thêm tên cây
 * (bỏ phần tiếng Anh trong ngoặc) để phân biệt.
 */
export function classLabels(items: ReadonlyArray<{ name: string; plant?: string | null }>): string[] {
  const count = new Map<string, number>();
  for (const i of items) count.set(i.name, (count.get(i.name) ?? 0) + 1);
  return items.map((i) => {
    if ((count.get(i.name) ?? 0) < 2 || !i.plant) return i.name;
    return `${i.name} · ${i.plant.replace(/\s*\([^)]*\)\s*$/, '').trim()}`;
  });
}

/** Cắt chuỗi cho nhãn trục: quá `max` ký tự thì giữ `max - 1` ký tự và thêm "…". */
export function truncateLabel(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, Math.max(1, max - 1)).trimEnd()}…` : text;
}
