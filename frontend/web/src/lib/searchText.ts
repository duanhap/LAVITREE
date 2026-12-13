/**
 * Tìm kiếm tiếng Việt không phân biệt dấu (TASK-68 K), dùng chung cho Sổ tay và Cửa hàng.
 * - "moc suong" khớp "Bệnh mốc sương", "sinh hoc" khớp "Sinh học", "đ" coi như "d".
 * - Gõ nhiều từ thì mỗi từ chỉ cần có mặt, không cần đúng thứ tự ("lá vàng" khớp "xoăn vàng lá").
 * - Hiểu vài tên gọi dân gian của cùng một bệnh ("sương mai" = "mốc sương").
 */

/** Chữ thường, bỏ dấu, đ -> d, gộp khoảng trắng. */
export function normalizeVi(text: string | null | undefined): string {
  if (!text) return '';
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Các tên gọi khác nhau của cùng một thứ (đã bỏ dấu). Thêm nhóm mới ở đây. */
const SYNONYM_GROUPS: string[][] = [
  ['moc suong', 'suong mai'],
];

/** Các biến thể của câu tìm sau khi thay tên gọi khác. */
function expandQuery(normalizedQuery: string): string[] {
  const variants = new Set([normalizedQuery]);
  for (const group of SYNONYM_GROUPS) {
    for (const term of group) {
      if (!` ${normalizedQuery} `.includes(` ${term} `)) continue;
      for (const other of group) {
        if (other !== term) variants.add(` ${normalizedQuery} `.replace(` ${term} `, ` ${other} `).trim());
      }
    }
  }
  return [...variants];
}

/** true nếu câu tìm khớp một trong các trường. Câu tìm rỗng thì luôn khớp. */
export function matchesSearch(query: string | null | undefined, fields: Array<string | null | undefined>): boolean {
  const q = normalizeVi(query);
  if (!q) return true;
  const haystack = ` ${fields.map(normalizeVi).filter(Boolean).join(' | ')} `;
  return expandQuery(q).some((variant) => variant.split(' ').every((word) => haystack.includes(word)));
}
