/**
 * UAT2-24: nguồn tham khảo của trường, viện nước ngoài để nguyên tên tiếng Anh.
 * Không dịch tên riêng, chỉ gắn nhãn "Tài liệu nước ngoài" để người đọc biết vì sao có chữ tiếng Anh.
 */
const FOREIGN_ORG = /\b(University|Extension|Department|Institute|Program|College|Service|Center|Centre|Society)\b/i;

export function isForeignSource(organization?: string | null): boolean {
  return !!organization && FOREIGN_ORG.test(organization);
}
