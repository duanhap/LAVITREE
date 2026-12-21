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
  return harvestDate.slice(0, 10) < today ? 'Ngày thu hoạch này đã qua. Bạn xem lại giúp nhé, nếu đã hái xong thì bấm "Kết thúc vụ" ở trang kế hoạch.' : null;
}

/**
 * Câu hỏi lại khi lưu một ngày đã qua (UAT bác Năm: ngày hái đã qua, phun "năm ngoái" mà vẫn gật).
 * Chỉ hỏi khi ngày vừa được nhập hoặc vừa đổi, để sửa chỗ khác của kế hoạch cũ không bị hỏi mãi.
 */
export function pastDateQuestion(
  kind: 'harvest' | 'step',
  date: string | null | undefined,
  previous: string | null | undefined,
  today: string
): string | null {
  const d = (date || '').slice(0, 10);
  if (!d || d >= today || d === (previous || '').slice(0, 10)) return null;
  return kind === 'harvest'
    ? `Ngày hái ${isoDateToVn(d)} đã qua. Nếu vụ này đã hái xong thì không cần kế hoạch chăm nữa. Bạn vẫn muốn lưu với ngày này?`
    : `Ngày ${isoDateToVn(d)} đã qua. Bạn đang ghi lại việc đã làm rồi phải không? Bấm OK để lưu, hoặc Hủy để chọn ngày khác.`;
}

/** Bước phun mà ngày hái đã qua: không bảo "phun trễ nhất là..." (một ngày cũng đã qua) mà mời sửa ngày hái hoặc kết thúc vụ. */
export function harvestPassedNote(harvestDate: string | null | undefined, today: string): string | null {
  const d = (harvestDate || '').slice(0, 10);
  return d && d < today
    ? `Ngày hái của kế hoạch (${isoDateToVn(d)}) đã qua nên chưa tính được hạn phun. Hãy sửa ngày hái cho vụ mới, hoặc bấm "Kết thúc vụ" nếu đã hái xong.`
    : null;
}

/** "2026-12-13" -> "13/12/2026" (không qua Date để khỏi lệch múi giờ). Sai định dạng thì trả về nguyên văn. */
export function isoDateToVn(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso || '';
}
