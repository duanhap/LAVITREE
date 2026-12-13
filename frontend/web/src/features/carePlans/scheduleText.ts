import type { CareTimeOfDay, ScheduleWarning } from './types';

/** TASK-49: chữ hiển thị cho mã lý do / cảnh báo của bộ lập lịch (mã do Core tính, FE chỉ dịch). */

export const TIME_OF_DAY_LABEL: Record<CareTimeOfDay, string> = {
  SANG_SOM: 'Sáng sớm',
  CHIEU_MAT: 'Chiều mát',
};

export function formatDateDdMm(isoDate: string | null | undefined): string {
  if (!isoDate) return '';
  // Chấp nhận cả ngày giờ ISO (forecast_until): chỉ lấy phần ngày
  const parts = isoDate.slice(0, 10).split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

/** Ngày hôm nay theo giờ máy người dùng, dạng YYYY-MM-DD. */
export function todayIso(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

const MOVED_LABEL: Record<string, string> = {
  MOVED_RAIN: 'Dời vì dự báo mưa',
  MOVED_BUSY: 'Dời vì ngày bận',
  MOVED_CONFLICT: 'Dời vì trùng lịch phun',
};

const REASON_LABEL: Record<string, string> = {
  LATE_INTERVAL: 'Trễ hơn khoảng cách khuyến cáo',
  NO_ROTATION: 'Chưa luân phiên được nhóm thuốc',
  SAME_DAY_SPRAY: 'Cùng ngày với lần phun',
  SIMULATED_WEATHER: 'Thời tiết mô phỏng, chưa xét mưa',
};

/** "MOVED_RAIN:2026-12-14→2026-12-15" → "Dời vì dự báo mưa (14/12 → 15/12)". */
export function describeScheduleReason(reason: string): string {
  const [code, range] = reason.split(':', 2);
  if (MOVED_LABEL[code]) {
    if (!range) return MOVED_LABEL[code];
    const [from, to] = range.split('→');
    const short = (d?: string) => formatDateDdMm(d).slice(0, 5);
    return `${MOVED_LABEL[code]} (${short(from)} → ${short(to)})`;
  }
  return REASON_LABEL[code] || code;
}

export function describeScheduleWarning(w: ScheduleWarning): string {
  const name = w.product_name ? `"${w.product_name}"` : 'Sản phẩm';
  switch (w.code) {
    case 'MISSING_RULE':
      return `${name} chưa có liều đã duyệt về khoảng cách / số lần nên chưa xếp lịch. Dùng theo nhãn và hỏi kỹ sư.`;
    case 'NOT_ALLOWED':
      return `${name} không còn được phép sử dụng nên bị loại khỏi lịch.`;
    case 'PHI_UNKNOWN':
      return `${name} chưa rõ thời gian cách ly (PHI) nên không xếp lịch phun.`;
    case 'MISSING_HARVEST_DATE':
      return 'Kế hoạch chưa có ngày thu hoạch nên chưa xếp lịch phun thuốc.';
    case 'DROPPED_PHI':
      return `Bỏ lần phun ${name}${w.detail ? ` ngày ${formatDateDdMm(w.detail)}` : ''} vì phạm thời gian cách ly trước thu hoạch.`;
    case 'NO_ROTATION':
      return `${name}: chưa luân phiên được nhóm thuốc khác, dễ gây kháng thuốc.`;
    case 'NO_LIMIT_CAP':
      return `${name}: chưa có ngày thu hoạch nên lịch bón dừng sau 120 ngày hoặc 12 lần.`;
    case 'NO_SLOT_FOUND':
      return `${name}: không tìm được ngày phù hợp${w.detail ? ` từ ${formatDateDdMm(w.detail)}` : ''} (ngày bận / mưa / trùng lịch quá nhiều).`;
    case 'LIMIT_REACHED':
      return `${name} đã có đủ ${w.detail ?? 'số'} lần dùng tối đa trong vụ của kế hoạch này nên không xếp thêm. Chọn thuốc khác nhóm hoặc hỏi kỹ sư.`;
    case 'TRUNCATED':
      return `Kế hoạch đã gần đủ 40 bước, bỏ bớt ${w.detail ?? 'một số'} bước cuối.`;
    case 'SIMULATED_WEATHER':
      return 'Thời tiết đang là dữ liệu mô phỏng nên lịch chưa xét dự báo mưa.';
    default:
      return `${name}: ${w.code}`;
  }
}
