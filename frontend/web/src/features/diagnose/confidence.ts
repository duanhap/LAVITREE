/**
 * "Độ tin cậy" là xác suất softmax cao nhất của mô hình (chưa hiệu chỉnh nhiệt độ).
 * Ghi đúng số mô hình đưa ra, hai chữ số thập phân, cắt chứ không làm tròn: 0,9965 là "99,65%", không bao giờ ghi 100%.
 * Nhận cả dạng 0–1 lẫn 0–100 như formatPercent.
 */
export function formatConfidence(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return 'Không rõ';
  const pct = value <= 1 ? value * 100 : value;
  // Bù sai số dấu phẩy động để 0,57 không thành 56,99
  const truncated = Math.floor(Math.max(0, pct) * 100 + 1e-6) / 100;
  if (truncated >= 100) return 'Trên 99,99%';
  return truncated.toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%';
}

/** UAT 21/12 (rà UX): máy chưa chắc thì không ghi tên bệnh to như kết luận. */
export function resultTitle(name: string | null | undefined, uncertain: boolean): string {
  const n = (name ?? '').trim();
  if (!uncertain) return n;
  return n ? `Chưa chắc: có thể là ${n.charAt(0).toLowerCase()}${n.slice(1)}` : 'Chưa chắc là bệnh gì';
}
