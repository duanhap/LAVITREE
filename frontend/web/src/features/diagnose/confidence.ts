import { singleClassOf } from './plants.ts';

/**
 * "Độ tin cậy" là xác suất softmax cao nhất của mô hình (chưa hiệu chỉnh nhiệt độ).
 * UAT 22/12: mô hình tự tin quá mức (ảnh ngoài vườn: báo trung bình 90,8% mà đúng 75,2% trên tập val),
 * nên không ghi số lẻ như "99,99%" khiến người dùng tưởng chắc tuyệt đối. Ghi 1 số lẻ, cắt chứ không làm tròn;
 * từ 99% trở lên ghi "Trên 99%", dưới 0,1% ghi "Dưới 0,1%". Nhận cả dạng 0–1 lẫn 0–100 như formatPercent.
 */
export function formatConfidence(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return 'Không rõ';
  const pct = value <= 1 ? value * 100 : value;
  // Bù sai số dấu phẩy động để 0,57 không thành 56,9
  const truncated = Math.floor(Math.max(0, pct) * 10 + 1e-6) / 10;
  if (truncated >= 99) return 'Trên 99%';
  if (truncated < 0.1) return 'Dưới 0,1%';
  return truncated.toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%';
}

/** Ngưỡng "chưa chắc" của ai-service (ood_filter.UNCERTAINTY_THRESHOLD). */
const UNCERTAINTY_THRESHOLD = 0.9;

/**
 * % cao mà vẫn "chưa chắc" chỉ xảy ra khi máy thấy ảnh giống cây khác với cây người dùng chọn (Core hạ xuống).
 * % đó chỉ so các bệnh trong một cây nên không nói lên máy chắc hay không: không được khoe ra.
 */
export function isPlantDoubt(value: number | null | undefined, uncertain: boolean | null | undefined): boolean {
  return !!uncertain && value != null && (value <= 1 ? value : value / 100) >= UNCERTAINTY_THRESHOLD;
}

/** UAT 21/12 (rà UX): máy chưa chắc thì không ghi tên bệnh to như kết luận. */
export function resultTitle(name: string | null | undefined, uncertain: boolean, classCode?: string | null): string {
  // Máy chỉ học lá khỏe của cây này: nói "trông giống", phần chưa biết bệnh nằm ở ghi chú bên dưới
  if (singleClassOf(classCode) === 'healthy') return 'Trông giống lá khỏe';
  const n = (name ?? '').trim();
  if (!uncertain) return n;
  return n ? `Chưa chắc: có thể là ${n.charAt(0).toLowerCase()}${n.slice(1)}` : 'Chưa chắc là bệnh gì';
}
