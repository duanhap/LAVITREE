/** TASK-68 đợt 2: phần thuần của form tạo / sửa kế hoạch, để kiểm thử. */

const norm = (s: string | null | undefined) => (s ?? '').normalize('NFC').trim().toLowerCase();

/** Chọn cây rồi thì chỉ hiện bệnh của cây đó; chưa chọn cây thì hiện hết. */
export function diseasesForPlant<D extends { plantName: string }>(diseases: D[], plantName: string | null | undefined): D[] {
  const p = norm(plantName);
  if (!p) return diseases;
  return diseases.filter((d) => norm(d.plantName) === p);
}

/** Đổi cây mà bệnh đang chọn không thuộc cây mới thì bỏ chọn (để trống, không tự chọn mục đầu). */
export function keepDiseaseForPlant<D extends { classCode: string; plantName: string }>(
  diseaseCode: string,
  diseases: D[],
  plantName: string | null | undefined
): string {
  if (!diseaseCode) return '';
  return diseasesForPlant(diseases, plantName).some((d) => d.classCode === diseaseCode) ? diseaseCode : '';
}

/** Cảnh báo khi ngày thu hoạch (yyyy-MM-dd) đã qua so với hôm nay. Không chặn lưu. */
export function harvestDateWarning(harvestDate: string | null | undefined, today: string): string | null {
  if (!harvestDate) return null;
  return harvestDate.slice(0, 10) < today ? 'Ngày thu hoạch này đã qua. Bạn xem lại giúp nhé, nếu đã hái xong thì có thể lưu trữ kế hoạch.' : null;
}

/** "2026-12-13" -> "13/12/2026" (không qua Date để khỏi lệch múi giờ). Sai định dạng thì trả về nguyên văn. */
export function isoDateToVn(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso || '';
}

const DOSE_RE = /\d+(?:[.,]\d+)?(?:\s*-\s*\d+(?:[.,]\d+)?)?\s*(?:g|gr|gam|kg|ml|l|lít|cc)\b/i;

/**
 * UAT2 P2: chọn thuốc thì ô "Liều pha tham khảo" chỉ lấy đoạn có liều ("Pha 50g cho bình 16L nước"),
 * không đổ cả đoạn mô tả dài. Không thấy liều thì để trống cho người dùng tự ghi.
 */
export function shortDosage(instruction: string | null | undefined, max = 80): string {
  const text = (instruction || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  const clauses = text.split(/[.;\n]|,\s(?=[^\d])/);
  const clause = clauses.find((c) => DOSE_RE.test(c));
  if (!clause) return '';
  const trimmed = clause.trim();
  if (trimmed.length <= max) return trimmed;
  const m = DOSE_RE.exec(trimmed)!;
  const start = Math.max(0, m.index - 20);
  return trimmed.slice(start, start + max).trim();
}
