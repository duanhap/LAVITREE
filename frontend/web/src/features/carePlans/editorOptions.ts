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
