import type { Top3Item } from './types';

/** Hai bệnh đứng đầu là cùng một bệnh trên hai cây và cộng lại từ mức này: máy rõ vết bệnh, chỉ chưa rõ cây. */
const SAME_DISEASE_MIN = 0.85;

/**
 * Ảnh thật 25/12, chưa chọn cây: "đốm vòng cà chua 58%, đốm vòng khoai tây 42%" bị ghi là chưa chắc.
 * Trả hai mã cây để hỏi người dùng; không tự đổi kết quả.
 */
export function plantsToAsk(top3: readonly Top3Item[] | null | undefined, plantHint?: string | null): [string, string] | null {
  if (plantHint || !top3 || top3.length < 2) return null;
  const [a, b] = top3;
  const [plantA, diseaseA] = a.class_code.split('___');
  const [plantB, diseaseB] = b.class_code.split('___');
  if (!diseaseA || diseaseA !== diseaseB || plantA === plantB || diseaseA === 'healthy') return null;
  return a.confidence + b.confidence >= SAME_DISEASE_MIN ? [plantA, plantB] : null;
}
