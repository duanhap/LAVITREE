export const stripMd = (s: string): string =>
  s.replace(/^(?:#{1,6}|[•\-*+])\s+/, '').replace(/\*\*/g, '').trim();

// Dòng mở đầu bằng "Biện pháp canh tác", "Lưu ý khi phun"...: có thể là tiêu đề tiểu mục hoặc câu văn.
// Không dùng \b ở cuối: trong JS \b chỉ hiểu chữ ASCII nên bỏ sót "vật lý", "xử lý".
export const startsWithSubMeasure = (b: string): boolean => {
  const trimmed = b.trim();
  if (trimmed.includes('\n')) return false;
  const plain = stripMd(trimmed);
  return (
    /^(?:###\s*)?(?:[-•*+–—]\s*)?(?:(?:\d+(?:\.\d+)*|[a-zđ])[.)/]\s*)?(?:biện pháp|kỹ thuật|phương pháp)\s+(?:canh tác|sinh học|hóa học|vật lý|cơ giới|thủ công|chăm sóc|bảo vệ|sử dụng|giống|xử lý)(?![\p{L}\p{N}_])/iu.test(plain) ||
    /^(?:###\s*)?(?:[-•*+–—]\s*)?(?:lưu ý|hướng dẫn|nguyên tắc)\s+(?:khi\s+phun|khi\s+dùng|sử dụng|canh tác)(?![\p{L}\p{N}_])/iu.test(plain)
  );
};

/**
 * Tiêu đề tiểu mục (Biện pháp canh tác:, Biện pháp sinh học:...) được gom chung vào khối
 * "Biện pháp phòng trừ / điều trị", tránh bị cắt vụn thành từng đoạn lẻ.
 * Câu hoàn chỉnh KHÔNG phải tiêu đề: coi là tiêu đề sẽ bị thêm "### " và ":", trái yêu cầu giữ
 * nguyên từng ký tự (TASK-A03). Giữ cùng quy tắc với IsSubMeasureHeading của Core.
 */
export const isSubMeasureHeading = (b: string): boolean => {
  if (!startsWithSubMeasure(b)) return false;
  const plain = stripMd(b.trim()).replace(/^(?:\d+(?:\.\d+)*|[a-zđ])[.)/]\s*/i, '');
  return (
    plain.length <= 140 &&
    !/[.!?;,…]["'”’»)\]]*$/.test(plain) && // kết thúc như một câu
    !/[.!?…]\s+\p{Lu}/u.test(plain) && // có hơn một câu
    !/:\s*\S/.test(plain) // "Nhãn: nội dung" trên cùng một dòng
  );
};

export const formatSubItemMarkdown = (b: string): string => {
  const trimmed = b.trim();
  if (trimmed.includes('\n')) return trimmed;
  if (/^•\s+/.test(trimmed)) return trimmed.replace(/^•\s+/, '- ');
  if (/^[-*+]\s+/.test(trimmed) || /^\d+[.)]\s+/.test(trimmed) || /^--?>\s+/.test(trimmed)) return trimmed;
  if (isSubMeasureHeading(trimmed)) {
    const cleanMeasure = trimmed.replace(/^#{1,6}\s+/, '').replace(/\*\*/g, '').replace(/^[-•*+–—]\s*/, '').trim();
    return `### ${cleanMeasure.endsWith(':') ? cleanMeasure : `${cleanMeasure}:`}`;
  }
  if (trimmed.length <= 265 && !startsWithSubMeasure(trimmed) && !trimmed.includes('**') && !/^#{1,6}\s+/.test(trimmed)) {
    const colonMatch = trimmed.match(/^([^:.\n!?*]{2,60}):\s+(\S[\s\S]*)$/);
    if (colonMatch) {
      return `- **${colonMatch[1].trim()}:** ${colonMatch[2].trim()}`;
    }
  }
  return trimmed;
};
