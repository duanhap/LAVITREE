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

function matchOne<T extends MentionProduct>(text: string, products: readonly T[]): T[] {
  const m = usableMention(text);
  if (!m) return [];
  const byName = products.filter((p) => norm(p.name).includes(m));
  if (byName.length) return byName;
  return products.filter((p) => p.activeIngredient && norm(p.activeIngredient).includes(m));
}

/**
 * Cụm ghép nhiều tên ("Metalaxyl + Mancozeb (ví dụ: Ridomil Gold 68WG)", "Kasugamycin / Streptomycin") thì dò từng tên.
 * Câu dài hay câu hỏi in đậm không phải danh sách tên thuốc nên bỏ qua.
 */
function mentionParts(text: string): string[] {
  if (text.length > 90 || /[?:：]$/.test(text.trim())) return [];
  const parts = text.split(/[/+,()]|ví dụ:?|như:?/i).map((s) => s.trim()).filter(Boolean);
  return parts.length > 1 ? parts : [];
}

export function matchProducts<T extends MentionProduct>(text: string, products: readonly T[], max = 2): T[] {
  if (products.length === 0) return [];
  const whole = matchOne(text, products);
  if (whole.length) return whole.slice(0, max);
  // Tên thương mại nêu đích danh đứng trước sản phẩm chỉ trùng hoạt chất
  const parts = mentionParts(text);
  const named = parts.flatMap((part) => {
    const m = usableMention(part);
    return m ? products.filter((p) => norm(p.name).includes(m)) : [];
  });
  return [...new Set([...named, ...parts.flatMap((part) => matchOne(part, products))])].slice(0, max);
}
