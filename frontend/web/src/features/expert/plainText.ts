/** Câu trả lời của Lavi là Markdown: hiện gọn dạng chữ thường trong hồ sơ gửi chuyên gia. */
export function plainText(markdown: string): string {
  return markdown
    .replace(/\[DRAFT_RECOMMENDATION\]\s*/g, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/(^|\s)_([^_\n]+)_(?=\s|$)/g, '$1$2')
    .replace(/^\s*[*-]\s+/gm, '• ')
    .replace(/(^|[^*])\*([^*\s][^*\n]*)\*(?!\*)/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
