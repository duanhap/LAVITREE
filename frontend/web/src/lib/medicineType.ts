/**
 * UAT 21/12 (rà UX): thuốc gốc đồng (Nano Đồng, Giáp Đồng, đồng oxyclorua…) bị nhập là "Sinh học", hiện lá xanh,
 * bà con tưởng là thuốc lành. Dữ liệu sai thì giao diện vẫn không gọi chúng là sinh học.
 */
const COPPER = /(^|[^a-z])(dong|copper|cuprous|cupric|oxychloride|oxyclorua|hydroxide)([^a-z]|$)/;

function fold(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
}

export function isCopperProduct(name?: string | null, ingredient?: string | null): boolean {
  return COPPER.test(fold(`${name ?? ''} ${ingredient ?? ''}`));
}

/** Loại thuốc để hiện cho nông dân: "Sinh học" gốc đồng thì hiện "Gốc đồng". */
export function displayMedicineType(type?: string | null, name?: string | null, ingredient?: string | null): string {
  const t = (type ?? '').trim();
  if (t === 'Sinh học' && isCopperProduct(name, ingredient)) return 'Gốc đồng';
  return t;
}

/** Có hiện như thuốc sinh học (lá xanh) không. */
export function looksBiological(type?: string | null, name?: string | null, ingredient?: string | null): boolean {
  return displayMedicineType(type, name, ingredient) === 'Sinh học';
}
