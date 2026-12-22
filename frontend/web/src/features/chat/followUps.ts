/** Câu hỏi gợi ý dưới câu trả lời của Lavi: phần chọn và lọc, tách riêng để kiểm thử được. */

const MAX_QUESTIONS = 4;

/** Dữ liệu từ máy chủ hoặc bản lưu cũ: chỉ giữ chuỗi có chữ, bỏ trùng, tối đa 4 câu. */
export function cleanFollowUps(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const texts = value.filter((q): q is string => typeof q === 'string').map(q => q.trim()).filter(Boolean);
  return [...new Set(texts)].slice(0, MAX_QUESTIONS);
}

/** Lavi đang hỏi trước khi soạn kế hoạch (khớp PLAN_QUESTION_HEAD ở agent) thì các nút là câu trả lời, không phải câu hỏi. */
export function followUpLabel(content: string | null | undefined): string {
  return (content ?? '').includes('Lavi hỏi trước rồi mới soạn kế hoạch') ? 'Bấm để trả lời nhanh' : 'Gợi ý câu hỏi';
}

export type FollowUpMode = 'hidden' | 'open' | 'collapsed';

interface FollowUpMessage {
  role: string;
  isStreaming?: boolean;
  receivedFinal?: boolean;
  follow_up_questions?: unknown;
}

/** Câu trả lời mới nhất hiện đủ; câu cũ chỉ có nút mở; đang trả lời dở, báo lỗi hoặc thiếu dữ liệu thì không hiện. */
export function followUpMode(message: FollowUpMessage, isLatest: boolean): FollowUpMode {
  if (message.role !== 'assistant' || message.isStreaming || message.receivedFinal === false) return 'hidden';
  if (cleanFollowUps(message.follow_up_questions).length === 0) return 'hidden';
  return isLatest ? 'open' : 'collapsed';
}

/** Gửi câu được bấm qua đúng đường gửi tin thường; đang bận thì bỏ qua (bấm đúp, phím Enter giữ lâu). */
export function sendFollowUp(question: string, busy: boolean, send: (question: string) => void): boolean {
  if (busy || !question.trim()) return false;
  send(question);
  return true;
}
