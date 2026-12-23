/**
 * Mức khớp giữa tên thuốc / hoạt chất nhắc trong bài báo và một sản phẩm trong kho (hộp "Gắn sản phẩm").
 * Chỉ so chữ, không phải độ phù hợp với bệnh, nên hiện bằng chữ chứ không hiện phần trăm.
 */
export type LinkMatchLevel = 'ingredient' | 'name' | 'partial' | 'none';

export const LINK_MATCH_LABEL: Record<Exclude<LinkMatchLevel, 'none'>, string> = {
  ingredient: 'Đúng hoạt chất',
  name: 'Đúng tên thuốc',
  partial: 'Gần giống',
};

const RANK: Record<LinkMatchLevel, number> = { ingredient: 3, name: 2, partial: 1, none: 0 };

/** Chữ chung chung có trong tên hầu hết sản phẩm: trùng những chữ này không nói lên điều gì. */
const GENERIC = new Set([
  'thuốc', 'trừ', 'bệnh', 'sâu', 'nấm', 'phòng', 'hoạt', 'chất', 'nhóm', 'gốc', 'chứa', 'các', 'loại', 'dạng', 'sinh', 'học',
  'phân', 'bón', 'hoặc', 'như', 'với', 'chế', 'phẩm', 'sản', 'diệt', 'trị', 'hữu',
]);

const norm = (s: string | null | undefined) => (s || '').normalize('NFC').trim().toLowerCase();

/** Bỏ chữ chung chung, số và quy cách ("80WP", "68WG"). */
const keyWords = (mention: string) =>
  mention.split(/[^\p{L}\p{N}-]+/u).filter((w) => w.length >= 3 && !GENERIC.has(w) && !/\d/.test(w));

export function linkMatchLevel(mention: string | null | undefined, product: { name?: string | null; active_ingredient?: string | null }): LinkMatchLevel {
  const words = keyWords(norm(mention));
  if (words.length === 0) return 'none';
  const ingredient = norm(product.active_ingredient);
  const name = norm(product.name);
  if (words.every((w) => ingredient.includes(w))) return 'ingredient';
  // "Amistar 250SC" và "Amistar Top 325SC" là hai thuốc khác nhau: bài có ghi số hàm lượng thì số cũng phải có trong tên
  const sameNumbers = (norm(mention).match(/\d+/g) || []).every((n) => name.includes(n));
  if (sameNumbers && words.every((w) => name.includes(w))) return 'name';
  return words.some((w) => ingredient.includes(w) || name.includes(w)) ? 'partial' : 'none';
}

/** Khớp chữ trước, cùng mức thì sản phẩm đã gắn bệnh này đứng trước, rồi theo tên. */
export function compareLinkMatch(
  a: { level: LinkMatchLevel; treatsDisease: boolean; name: string },
  b: { level: LinkMatchLevel; treatsDisease: boolean; name: string }
): number {
  return RANK[b.level] - RANK[a.level] || Number(b.treatsDisease) - Number(a.treatsDisease) || a.name.localeCompare(b.name, 'vi');
}

/** Chỉ tự chọn sẵn khi đúng hoạt chất hoặc đúng tên. */
export const isSureMatch = (level: LinkMatchLevel): boolean => level === 'ingredient' || level === 'name';
