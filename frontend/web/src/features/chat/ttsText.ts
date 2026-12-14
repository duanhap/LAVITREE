/**
 * UAT2 P1-2: chuẩn bị văn bản gửi API giọng đọc và câu báo khi không đọc được.
 * Máy chủ nhận tối đa 3000 ký tự (và tự làm sạch thêm, cắt thành đoạn để đọc song song), nên web cắt trước ở cuối câu.
 */

export const TTS_MAX_CHARS = 2900;

export function prepareSpeechText(markdown: string, max = TTS_MAX_CHARS): string {
  // Giữ xuống dòng: máy chủ biến mỗi dòng thành một câu để giọng đọc ngắt nghỉ và cắt đoạn đúng chỗ
  const text = markdown
    .replace(/!\[.*?\]\(.*?\)/g, '')
    .replace(/\[(.*?)\]\(.*?\)/g, '$1')
    .replace(/[#*`_~>|]/g, ' ')
    .replace(/(^|\n)\s*[-•+]\s+/g, '$1')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n\s*/g, '\n')
    .trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '), cut.lastIndexOf('.\n'));
  return (end > max / 2 ? cut.slice(0, end + 1) : cut.slice(0, cut.lastIndexOf(' '))).trim();
}

/**
 * fix/tts-long: không còn đọc tạm bằng giọng của trình duyệt (người dùng không muốn nghe giọng đó). Lỗi thì chỉ
 * báo một dòng nhỏ cạnh nút, bấm lại là thử lại.
 */
export function ttsFailureMessage(status: number | null): string {
  if (status === 429) return 'Bạn bấm nghe hơi nhiều, đợi ít phút rồi thử lại nhé.';
  return 'Chưa đọc được bằng giọng AI, thử lại sau.';
}

export const TTS_PLAYBACK_ERROR = 'Không phát được âm thanh, bạn bấm thử lại nhé.';
/** Chờ tối đa (máy chủ tự dừng ở ~25 giây và trả 503) */
export const TTS_CLIENT_TIMEOUT_MS = 40_000;
