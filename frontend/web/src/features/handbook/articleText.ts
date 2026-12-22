/**
 * Làm bài sổ tay dễ đọc hơn (bác Tư, UAT 20/12): không in câu hỏi thường gặp hai lần, nhảy thẳng tới cách chữa,
 * giải nghĩa chữ khó. File thuần để chạy được bằng node --test.
 */

import type { HandbookReference } from './types';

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

export interface ArticleSource {
  organization: string;
  sourceTitle: string;
  sourceUrl: string;
}

/**
 * Tách mục "Nguồn tham khảo" admin viết trong thân bài, để gom chung vào danh sách nguồn cuối trang.
 * Mỗi dòng có dạng: - Cơ quan, "Tên bài", ngày. https://...
 * Có dòng nào không đọc được link thì để nguyên cả mục trong bài, tránh làm mất nguồn.
 */
export function splitSourceSection(markdown: string): { body: string; sources: ArticleSource[] } {
  const keep: string[] = [];
  const items: string[] = [];
  let inside = false;
  for (const line of markdown.split('\n')) {
    const heading = H2.exec(line.trim());
    if (heading) inside = /^(\d+[.)]\s*)?nguồn (tài liệu )?tham khảo\s*$/i.test(heading[1].trim());
    if (!inside) keep.push(line);
    else if (!heading && line.trim()) items.push(line.trim());
  }

  const sources: ArticleSource[] = [];
  for (const item of items) {
    const url = /https?:\/\/\S+$/.exec(item)?.[0];
    if (!url || !/^[-*]\s/.test(item)) return { body: markdown, sources: [] };
    const text = item.slice(1, item.length - url.length).trim().replace(/\.$/, '');
    // Tên cơ quan có thể chứa dấu phẩy: ưu tiên cắt ngay trước tên bài trong ngoặc kép
    const quoted = text.indexOf(', "');
    const comma = quoted > 0 ? quoted : text.indexOf(', ');
    sources.push({
      organization: comma > 0 ? text.slice(0, comma) : text,
      sourceTitle: comma > 0 ? text.slice(comma + 2).replace(/"/g, '') : text,
      sourceUrl: url,
    });
  }
  return { body: keep.join('\n').trim(), sources };
}

/** Nối nguồn trong bài vào sau nguồn của đoạn trích (giữ số cũ vì trong bài có dẫn [số]); trùng link thì chỉ hiện một lần. */
export function mergeArticleSources(references: HandbookReference[], sources: ArticleSource[]): HandbookReference[] {
  const urlKey = (url: string) => url.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase();
  const seen = new Set(references.map((r) => urlKey(r.sourceUrl)));
  const merged = [...references];
  for (const source of sources) {
    const key = urlKey(source.sourceUrl);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push({ ...source, index: merged.length + 1, key: `bai-${key}` });
  }
  return merged;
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
