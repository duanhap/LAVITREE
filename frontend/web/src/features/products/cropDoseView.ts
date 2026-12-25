/**
 * Khung liều theo cây trong Kho thuốc (UAT 21/12): trước đây không rõ đang dùng liều chung hay liều riêng,
 * câu "Chưa có liều riêng" lặp hai lần. Ở đây gom về một tình trạng, một câu giải thích và vài ô số.
 */
export type CropDoseState = 'verified' | 'pending' | 'no-numbers' | 'general-only' | 'none';

interface Range { min: number | null; max: number | null }
export interface DoseFacts {
  dose_amount?: number | null;
  dose_unit?: string | null;
  water_liters?: number | null;
  dose_per_area?: (Range & { unit: string | null }) | null;
  spray_volume_per_ha?: Range | null;
  interval_days?: Range | null;
  max_applications_per_season?: number | null;
  time_of_day?: string[] | null;
}

export function cropDoseState(own: { is_verified?: boolean; hasNumbers: boolean } | null, hasGeneral: boolean): CropDoseState {
  if (own) return !own.hasNumbers ? 'no-numbers' : own.is_verified ? 'verified' : 'pending';
  return hasGeneral ? 'general-only' : 'none';
}

/** Chữ ngắn cho danh sách Quản lý liều. */
export const doseStateLabel = (state: 'ok' | 'review' | 'missing'): string =>
  ({ ok: 'đã có liều', review: 'cần xem lại', missing: 'chưa có liều' })[state];

/** `readOnly`: quản trị viên chỉ xem nên không nhắc bấm nút nào. */
export function cropDoseHeadline(state: CropDoseState, plant: string, readOnly = false): { title: string; hint: string } {
  if (readOnly && state !== 'verified') {
    return {
      title: state === 'pending' ? `Liều riêng cho Cây ${plant} · cần xem lại` : `Chưa có liều cho Cây ${plant}`,
      hint: 'Chuyên gia sẽ ghi liều cho cây này.',
    };
  }
  switch (state) {
    case 'verified':
      return { title: `Liều riêng cho Cây ${plant}`, hint: 'Lavi nêu liều này và dùng để xếp lịch phun.' };
    case 'pending':
      return { title: `Liều riêng cho Cây ${plant} · cần xem lại`, hint: 'Liều cũ nên Lavi chưa dùng. Bấm "Sửa", so với nhãn rồi Lưu là dùng được.' };
    case 'no-numbers':
      return { title: `Liều cho Cây ${plant} chưa có số`, hint: 'Bấm "Điền số" và nhập lượng thuốc, đơn vị, lượng nước theo nhãn.' };
    case 'general-only':
      return {
        title: `Chưa có liều cho Cây ${plant}`,
        hint: 'Sản phẩm có liều chung (bên dưới). Bấm "Dùng liều chung" để áp cho cây này, xem lại rồi Lưu.',
      };
    default:
      return { title: `Chưa có liều cho Cây ${plant}`, hint: 'Bấm "Nhập liều" để thêm liều theo nhãn.' };
  }
}

const range = (r: Range | null | undefined) =>
  !r || (r.min == null && r.max == null) ? null : r.min != null && r.max != null && r.min !== r.max ? `${r.min}–${r.max}` : String(r.min ?? r.max);

/** Các số chính, mỗi số một ô ngắn. Thiếu thì bỏ, không ghi "chưa rõ". */
export function doseChips(p: DoseFacts | null | undefined): string[] {
  if (!p) return [];
  const out: string[] = [];
  if (p.dose_amount != null) out.push(`${p.dose_amount} ${p.dose_unit ?? ''}${p.water_liters ? ` / bình ${p.water_liters} L` : ''}`.trim());
  const area = range(p.dose_per_area);
  if (area) out.push(`${area} ${p.dose_per_area?.unit ?? ''}`.trim());
  const spray = range(p.spray_volume_per_ha);
  if (spray) out.push(`nước ${spray} L/ha`);
  const every = range(p.interval_days);
  if (every) out.push(`cách ${every} ngày`);
  if (p.max_applications_per_season) out.push(`tối đa ${p.max_applications_per_season} lần/vụ`);
  if (p.time_of_day?.length) out.push(p.time_of_day.join(', '));
  return out;
}
