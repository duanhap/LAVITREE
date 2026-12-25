/**
 * Thuốc chuyên gia gắn vào lời dặn: một dòng chữ kèm link trang thuốc, không lưu thêm gì vào danh mục hay liều đã duyệt.
 * Để là chữ thường nên app điện thoại, Lavi và lịch sử vẫn đọc được; web thì hiện thành thẻ bấm được.
 */
export interface MedicineRef {
  id: number;
  name: string;
  phi_days?: number | null;
}

const LINE = /^[ \t]*Thuốc tham khảo: (.+?) \(https?:\/\/[^\s()]+\/store\/(\d+)\)[ \t]*$/gm;

export function medicineLine(m: MedicineRef, origin: string): string {
  const phi = m.phi_days == null ? 'chưa rõ số ngày cách ly' : `cách ly ${m.phi_days} ngày`;
  return `Thuốc tham khảo: ${m.name.replace(/\s+/g, ' ').trim()}, ${phi} (${origin}/store/${m.id})`;
}

/** Gắn hoặc gỡ một thuốc ở cuối lời dặn; không gắn trùng. */
export function toggleMedicine(text: string, m: MedicineRef, origin: string): string {
  const { note, medicines } = splitMedicines(text);
  if (medicines.some((x) => x.id === m.id)) {
    const kept = text.split('\n').filter((l) => splitMedicines(l).medicines[0]?.id !== m.id);
    return kept.join('\n').trimEnd();
  }
  const gap = !text.trim() ? '' : note && medicines.length === 0 ? '\n\n' : '\n';
  return `${text.trimEnd()}${gap}${medicineLine(m, origin)}`;
}

/** Tách lời dặn và các thuốc đã gắn. Chỉ lấy mã thuốc, không dùng địa chỉ trong chữ, nên không mở được trang lạ. */
export function splitMedicines(text: string): { note: string; medicines: { id: number; label: string }[] } {
  const medicines: { id: number; label: string }[] = [];
  const note = text.replace(LINE, (_all, label: string, id: string) => {
    if (!medicines.some((m) => m.id === Number(id))) medicines.push({ id: Number(id), label });
    return '';
  });
  return { note: medicines.length ? note.replace(/\n{3,}/g, '\n\n').trim() : text, medicines };
}

/** Bỏ địa chỉ web ở những chỗ chỉ hiện chữ rút gọn (trích dẫn, dòng thời gian). */
export function hideMedicineUrls(text: string): string {
  return text.replace(LINE, 'Thuốc tham khảo: $1');
}
