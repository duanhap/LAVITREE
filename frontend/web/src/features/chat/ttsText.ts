/**
 * UAT2 P1-2: chuẩn bị văn bản gửi API giọng đọc và câu báo khi không đọc được.
 * Máy chủ nhận tối đa 3000 ký tự (và tự làm sạch thêm), nên web cắt trước ở cuối câu.
 */

export const TTS_MAX_CHARS = 2900;

export function prepareSpeechText(markdown: string, max = TTS_MAX_CHARS): string {
  const text = markdown
    .replace(/!\[.*?\]\(.*?\)/g, '')
    .replace(/\[(.*?)\]\(.*?\)/g, '$1')
    .replace(/[#*`_~>|]/g, ' ')
    .replace(/(^|\n)\s*[-•+]\s+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return (end > max / 2 ? cut.slice(0, end + 1) : cut.slice(0, cut.lastIndexOf(' '))).trim();
}

/** Câu báo cho người dùng theo mã lỗi của API giọng đọc (sau đó web đọc bằng giọng của máy). */
export function ttsFailureMessage(status: number | null): string {
  if (status === 429) return 'Bạn bấm nghe hơi nhiều. Lavi đọc tạm bằng giọng của máy, ít phút nữa nghe lại giọng AI nhé.';
  if (status === 503) return 'Chưa đọc được câu này bằng giọng AI, Lavi đọc tạm bằng giọng của máy.';
  return 'Chưa kết nối được giọng đọc AI, Lavi đọc tạm bằng giọng của máy.';
}
