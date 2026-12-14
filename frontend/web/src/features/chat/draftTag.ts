/** Nhãn nội bộ agent-service gắn ở đầu câu trả lời (HITL). Giao diện hiện banner thay cho nhãn. */
export const DRAFT_TAG = '[DRAFT_RECOMMENDATION]';

/**
 * Bỏ phần đầu nhãn còn dở ở cuối chuỗi (vd "[DRAFT_RECO") khi nhãn bị cắt qua nhiều token.
 * Gọi trước khi nối thêm chữ vào nội dung bị ngắt, nếu không mẩu nhãn sẽ nằm giữa câu.
 */
export function stripPartialDraftTag(content: string): string {
  for (let length = DRAFT_TAG.length - 1; length > 0; length -= 1) {
    if (content.endsWith(DRAFT_TAG.slice(0, length))) return content.slice(0, -length);
  }
  return content;
}

/** Nội dung hiện cho nông dân: không còn nhãn, kể cả khi đang stream hoặc bị ngắt. */
export function stripDraftTag(content: string): string {
  return stripPartialDraftTag(friendlyOfflineHeader(content.replace(/\[DRAFT_RECOMMENDATION\]\s*/g, '')));
}

/**
 * TASK-68 đợt 2: tin nhắn cũ đã lưu còn nhãn kỹ thuật "[CHẾ ĐỘ NGOẠI TUYẾN - …]" và câu "đang hoạt động ở chế độ ngoại tuyến".
 * agent-service đã đổi ở gốc; đây chỉ đổi lúc hiện cho tin cũ trong lịch sử.
 */
export const OFFLINE_FRIENDLY_LINE = 'Lavi đang bận, bạn thử hỏi lại sau ít phút nhé.';

export function friendlyOfflineHeader(content: string): string {
  return content
    .replace(/\[CHẾ ĐỘ NGOẠI TUYẾN[^\]\n]*\]\s*\n?/g, `${OFFLINE_FRIENDLY_LINE}\n`)
    .replace(/Hệ thống hiện đang hoạt động ở chế độ ngoại tuyến[^\n]*\n?/g, '');
}
