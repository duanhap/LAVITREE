/**
 * UAT Gemini 14/12 (P1-6): khối cảnh báo do hệ thống viết (⛔ tồn dư thuốc / chất cấm) phải hiện thành một
 * khung cảnh báo rõ ràng. Nhận ra khối bằng dấu ⛔ ở đầu dòng (dấu hệ thống tự chèn), không dựa vào cách
 * mô hình định dạng chữ. Từ dòng đó đến hết câu trả lời là phần cảnh báo.
 */
const MARKER_LINE = /^[ \t>*_]*⛔/m;

export interface SafetySplit {
  body: string;
  warning: string | null;
}

export function splitSafetyBlock(content: string | null | undefined): SafetySplit {
  const text = content ?? '';
  const m = MARKER_LINE.exec(text);
  if (!m) return { body: text, warning: null };
  const warning = text
    .slice(m.index)
    .replace(/^[ \t>*_]*⛔[ \t]*/, '')
    .replace(/\*\*/g, '')
    .trim();
  return { body: text.slice(0, m.index).trim(), warning: warning || null };
}
