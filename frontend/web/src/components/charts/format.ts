/**
 * Hàm định dạng dùng chung cho biểu đồ và thẻ số liệu (TASK-42, TASK-43 dùng lại).
 * Thuần TypeScript, không phụ thuộc React, để test bằng `node --test`.
 */

const numberFmt = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });
const oneDecimalFmt = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });

const isMissing = (v: number | null | undefined): v is null | undefined =>
  v == null || Number.isNaN(v) || !Number.isFinite(v);

/** Tiền đầy đủ: 12500000 -> "12.500.000 đ". Thiếu số -> "—" (không giả là 0). */
export function formatMoney(value: number | null | undefined): string {
  if (isMissing(value)) return '—';
  return `${numberFmt.format(Math.round(value))} đ`;
}

/** Tiền rút gọn cho trục: 12500000 -> "12,5 tr", 1200000000 -> "1,2 tỷ", 850000 -> "850 k". */
export function formatCompactMoney(value: number | null | undefined): string {
  if (isMissing(value)) return '—';
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_000_000_000) return `${sign}${oneDecimalFmt.format(abs / 1_000_000_000)} tỷ`;
  if (abs >= 1_000_000) return `${sign}${oneDecimalFmt.format(abs / 1_000_000)} tr`;
  if (abs >= 1_000) return `${sign}${oneDecimalFmt.format(abs / 1_000)} k`;
  return `${sign}${numberFmt.format(abs)}`;
}

const usdFmt = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Chi phí USD ước tính (TASK-43): từ $0,01 trở lên tối đa 2 chữ số thập phân ("$0.10", "$12.35", "$1,234.50");
 * dưới $0,01 giữ 4 chữ số để không thành "$0.00" ("$0.0042"). Viết kiểu USD (dấu chấm thập phân).
 * Thiếu số → "—" (không giả là 0).
 */
export function formatUsd(value: number | null | undefined): string {
  if (isMissing(value)) return '—';
  if (value === 0) return '$0';
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  if (abs < 0.01) return `${sign}$${abs.toFixed(4)}`;
  return `${sign}$${usdFmt.format(abs)}`;
}

/**
 * Nhãn trục USD: các mốc chi phí theo khung rất nhỏ (vài phần trăm cent) nên cần thêm chữ số để không
 * trùng nhãn ("$0.01" hai lần). Dưới $1: tối đa 3 chữ số (dưới $0,01 thì 4), bỏ số 0 thừa: 0.014 → "$0.014",
 * 0.0035 → "$0.0035", 0.01 → "$0.01". Từ $1 trở lên dùng `formatUsd`.
 */
export function formatUsdAxis(value: number | null | undefined): string {
  if (isMissing(value)) return '—';
  if (value === 0) return '$0';
  const abs = Math.abs(value);
  if (abs >= 1) return formatUsd(value);
  const sign = value < 0 ? '-' : '';
  const digits = abs < 0.01 ? 4 : 3;
  return `${sign}$${String(Number(abs.toFixed(digits)))}`;
}

/** Số nguyên kiểu Việt Nam: 12345 -> "12.345". */
export function formatCount(value: number | null | undefined): string {
  if (isMissing(value)) return '—';
  return numberFmt.format(value);
}

/** Phần trăm đã nhân 100 sẵn: 12.5 -> "12,5%". null -> "—". */
export function formatPct(value: number | null | undefined, decimals = 1): string {
  if (isMissing(value)) return '—';
  return (
    new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 0, maximumFractionDigits: decimals }).format(value) + '%'
  );
}

/**
 * % thay đổi so với kỳ trước. Kỳ trước bằng 0 hoặc không có số thì trả null (hiện "—"),
 * không trả +∞% hay +100%.
 */
export function percentChange(
  current: number | null | undefined,
  previous: number | null | undefined
): number | null {
  if (isMissing(current) || isMissing(previous) || previous === 0) return null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

/** "+12,5%", "−3%", "0%", hoặc "—" khi không so được. */
export function formatChange(pct: number | null | undefined): string {
  if (isMissing(pct)) return '—';
  const rounded = Math.round(pct * 10) / 10;
  if (rounded === 0) return '0%';
  const body = oneDecimalFmt.format(Math.abs(rounded));
  return `${rounded > 0 ? '+' : '−'}${body}%`;
}

export type ChangeTone = 'good' | 'bad' | 'neutral';

/**
 * Màu của mũi tên so sánh. Với chỉ số "càng thấp càng tốt" (tỷ lệ hủy) thì tăng là xấu.
 */
export function changeTone(pct: number | null | undefined, higherIsBetter = true): ChangeTone {
  if (isMissing(pct)) return 'neutral';
  const rounded = Math.round(pct * 10) / 10;
  if (rounded === 0) return 'neutral';
  const up = rounded > 0;
  return up === higherIsBetter ? 'good' : 'bad';
}

/** "2026-12-10" -> "10/12". Đọc thẳng chuỗi, không qua Date để khỏi lệch múi giờ trình duyệt. */
export function formatDayShort(isoDate: string): string {
  const [, m, d] = isoDate.split('-');
  return m && d ? `${d}/${m}` : isoDate;
}

/** "2026-12-10" -> "10/12/2026". */
export function formatDayFull(isoDate: string): string {
  const [y, m, d] = isoDate.split('-');
  return y && m && d ? `${d}/${m}/${y}` : isoDate;
}

/** Giờ dạng "5,2 giờ" hoặc "45 phút" khi dưới 1 giờ. */
export function formatHours(hours: number | null | undefined): string {
  if (isMissing(hours)) return '—';
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} phút`;
  return `${oneDecimalFmt.format(hours)} giờ`;
}
