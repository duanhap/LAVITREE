/**
 * Làm bài sổ tay dễ đọc hơn (bác Tư, UAT 20/12): không in câu hỏi thường gặp hai lần, nhảy thẳng tới cách chữa,
 * giải nghĩa chữ khó. File thuần để chạy được bằng node --test.
 */

const H2 = /^##\s+(?!#)(.*)$/;

/** Bỏ mục "Câu hỏi thường gặp" trong thân bài (từ tiêu đề đó tới tiêu đề ## kế tiếp): trang đã có khung riêng. */
export function stripFaqSection(markdown: string): string {
  let skipping = false;
  return markdown
    .split('\n')
    .filter((line) => {
      const heading = H2.exec(line.trim());
      if (heading) skipping = /câu hỏi thường gặp|\bFAQ\b/i.test(heading[1]);
      return !skipping;
    })
    .join('\n')
    .trim();
}

/** Tiêu đề của mục nói cách chữa; "phòng ngừa" đơn thuần không tính. */
export function isTreatmentHeading(text: string): boolean {
  return /xử lý|điều trị|chữa|phòng trừ|quản lý|khắc phục/i.test(text);
}

const GLOSSARY: { pattern: RegExp; term: string; meaning: string }[] = [
  { pattern: /\bIPM\b/, term: 'IPM', meaning: 'làm nhiều cách cùng lúc (giữ vườn sạch, chế phẩm sinh học trước), thuốc hóa học dùng sau cùng' },
  { pattern: /\bPHI\b|cách ly/i, term: 'PHI (thời gian cách ly)', meaning: 'số ngày phải chờ sau khi phun thuốc mới được hái' },
  { pattern: /đối kháng/i, term: 'Nấm đối kháng', meaning: 'nấm có lợi, dùng để lấn át nấm gây bệnh, ví dụ Trichoderma' },
  { pattern: /lưu dẫn|nội hấp/i, term: 'Thuốc lưu dẫn (nội hấp)', meaning: 'thuốc ngấm vào trong cây, không chỉ bám ngoài lá' },
  { pattern: /hoạt chất/i, term: 'Hoạt chất', meaning: 'chất chính trong thuốc có tác dụng trị bệnh' },
  { pattern: /tàn dư/i, term: 'Tàn dư cây', meaning: 'lá, thân, gốc còn sót lại sau vụ' },
];

/** Các chữ khó có thật trong bài kèm nghĩa dễ hiểu. */
export function glossaryFor(text: string): { term: string; meaning: string }[] {
  return GLOSSARY.filter((g) => g.pattern.test(text)).map(({ term, meaning }) => ({ term, meaning }));
}
