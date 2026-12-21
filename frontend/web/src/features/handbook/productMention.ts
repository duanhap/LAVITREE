/**
 * Tên thuốc trong bài Sổ tay (chữ nghiêng/đậm, vd. *Daconil 75WP*, **Mancozeb**) → sản phẩm đã gán cho bệnh đó.
 * Khớp tên thương mại trước, không có thì khớp hoạt chất. File thuần để chạy được bằng node --test.
 */
export interface MentionProduct {
  id: number;
  name: string;
  activeIngredient?: string | null;
}

const norm = (s: string) =>
  s.toLowerCase().replace(/[®™]/g, '').replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();

/** Nhãn mục ("Nguyên tắc sử dụng:"), tên quá ngắn hay quá dài thì không phải tên thuốc. */
function usableMention(text: string): string | null {
  const t = norm(text);
  if (t.length < 4 || t.length > 40 || /[:：]$/.test(t)) return null;
  return t;
}

export function matchProducts<T extends MentionProduct>(text: string, products: readonly T[], max = 2): T[] {
  const m = usableMention(text);
  if (!m || products.length === 0) return [];
  const byName = products.filter((p) => norm(p.name).includes(m));
  if (byName.length) return byName.slice(0, max);
  const byIngredient = products.filter((p) => p.activeIngredient && norm(p.activeIngredient).includes(m));
  return byIngredient.slice(0, max);
}
