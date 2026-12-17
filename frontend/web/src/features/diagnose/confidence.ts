/**
 * UAT2-5: số "độ tin cậy" là xác suất softmax cao nhất của mô hình (chưa hiệu chỉnh nhiệt độ),
 * nên lá rõ bệnh thường ra 0,9996 trở lên và hiện "100,0%" như thể máy chắc tuyệt đối.
 * Không đổi con số, chỉ không làm tròn lên 100: từ trên 99% thì ghi "Trên 99%".
 * Nhận cả dạng 0–1 lẫn 0–100 như formatPercent.
 */
export function formatConfidence(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return 'Không rõ';
  const pct = value <= 1 ? value * 100 : value;
  if (pct > 99) return 'Trên 99%';
  return (
    new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Math.max(0, pct)) + '%'
  );
}
