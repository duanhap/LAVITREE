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
  // Tên cũ trong Sổ tay (đổi ngày 20/12/2026), người dùng cũ vẫn gõ
  ['dom muc tieu', 'dom mat chim'],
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

/** Chữ đệm hay gõ kèm khi tìm bệnh ("khoai tay bi thoi la"), không giúp tìm ra bài. */
const FILLER_WORDS = new Set(['bi', 'benh', 'cay', 'cho', 'cua', 'tren', 'va', 'la', 'o', 'thi', 'nao', 'gi', 'sao', 'tri', 'chua']);

/** Chữ ai cũng gõ kèm khi tìm ("thuốc trị nấm"). Bỏ qua, vì tên thuốc như "Ridomil Gold" không có chữ "thuốc". */
const GENERIC_WORDS = new Set(['thuoc', 'tri', 'tru', 'benh', 'cho', 'mua']);

/** Hai chữ chỉ khác nhau một ký tự (gõ sai, thiếu, thừa). Chữ ngắn dưới 5 ký tự không xét vì dễ nhầm sang chữ khác. */
function isTypo(a: string, b: string): boolean {
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < Math.min(a.length, b.length) - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  return Math.max(a.length, b.length) - i - j <= 1;
}

/**
 * Điểm khớp gần đúng (0 tới 1): tỉ lệ chữ có nghĩa của câu tìm có mặt trong các trường, so nguyên chữ.
 * Dùng khi không có kết quả khớp hết. Gõ sai một ký tự trong tên ("antracon") vẫn tính 0,8. Chữ trong tên (trường đầu tiên và thứ hai) tính nặng hơn phần mô tả.
 */
export function nearScore(query: string, nameFields: Array<string | null | undefined>, otherFields: Array<string | null | undefined> = []): number {
  const names = ` ${nameFields.map(normalizeVi).join(' ')} `;
  const nameWords = names.trim().split(' ');
  const others = ` ${otherFields.map(normalizeVi).join(' ')} `;
  const score = (variant: string) => {
    const words = variant.split(' ').filter((w) => w && !FILLER_WORDS.has(w) && !GENERIC_WORDS.has(w));
    if (words.length === 0) return 0;
    const sum = words.reduce((acc, w) => acc + (names.includes(` ${w} `) ? 1 : nameWords.some((n) => isTypo(w, n)) ? 0.8 : others.includes(` ${w} `) ? 0.6 : 0), 0);
    return sum / words.length;
  };
  return Math.max(...expandQuery(normalizeVi(query)).map(score));
}

/** true nếu câu tìm khớp một trong các trường. Câu tìm rỗng thì luôn khớp. */
export function matchesSearch(query: string | null | undefined, fields: Array<string | null | undefined>): boolean {
  const q = normalizeVi(query);
  if (!q) return true;
  const haystack = ` ${fields.map(normalizeVi).filter(Boolean).join(' | ')} `;
  return expandQuery(q).some((variant) => {
    const words = variant.split(' ');
    const specific = words.filter((w) => !GENERIC_WORDS.has(w));
    return (specific.length > 0 ? specific : words).every((word) => haystack.includes(word));
  });
}
