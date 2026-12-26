/** Dòng liều và cách làm dưới mỗi việc, dùng chung cho mọi chỗ liệt kê việc của kế hoạch. */

/** "Liều pha: 50 g / bình 16 lít". Chữ đã tự nói về liều ("Liều chung, xem lại nhãn: …", "Cửa hàng chưa có liều…") thì giữ nguyên. */
export function doseLine(stepType: string | null | undefined, dosage: string | null | undefined): string {
  const text = (dosage ?? '').trim();
  if (!text) return '';
  if (/^(liều|cửa hàng chưa có liều|theo nhãn|chuyên gia)/i.test(text)) return text;
  return `${stepType === 'FERTILIZE' ? 'Liều bón' : 'Liều pha'}: ${text}`;
}

/** Ghi chú nói cách làm; bỏ câu "Dời từ 25/12/2026 vì …." hệ thống tự thêm ở đầu. */
export function howLine(notes: string | null | undefined): string {
  return (notes ?? '').replace(/^\s*Dời từ \d{2}\/\d{2}\/\d{4} (?:vì|cho|để) [^.]+\.\s*/, '').trim();
}
