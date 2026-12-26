/** Số nhập ở kho: giữ nguyên chữ đã gõ và báo lỗi, không tự đổi "-5000" thành 5000 (UAT 26/12). */

export const NUMBER_LIMITS = {
  price: { label: 'Giá bán', max: 1_000_000_000 },
  stock_quantity: { label: 'Tồn kho', max: 1_000_000 },
  phi_days: { label: 'Số ngày cách ly (PHI)', max: 365 },
} as const;

export type ProductNumberField = keyof typeof NUMBER_LIMITS;

/** '' khi bỏ trống, NaN khi không đọc được. Hiểu "50.000" và "50 000" là năm mươi nghìn. */
export function parseWholeNumber(text: string): number | '' {
  const t = text.trim();
  if (!t) return '';
  if (/^\d+$/.test(t)) return Number(t);
  if (/^\d{1,3}([. ]\d{3})+$/.test(t)) return Number(t.replace(/[. ]/g, ''));
  return NaN;
}

export function productNumberError(field: ProductNumberField, value: number | ''): string | null {
  if (value === '') return null;
  const { label, max } = NUMBER_LIMITS[field];
  return Number.isInteger(value) && value >= 0 && value <= max ? null : `${label} phải là số nguyên từ 0 đến ${max.toLocaleString('vi-VN')}.`;
}

/** Câu lỗi đầu tiên trong ba ô số, hoặc null. */
export function firstNumberError(data: Partial<Record<ProductNumberField, number | ''>>): string | null {
  for (const field of Object.keys(NUMBER_LIMITS) as ProductNumberField[]) {
    const error = productNumberError(field, data[field] ?? '');
    if (error) return error;
  }
  return null;
}
