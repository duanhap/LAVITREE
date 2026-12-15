/**
 * TASK-71: gộp ca khám ảnh và câu trả lời của Lavi đã gửi chuyên gia thành một danh sách, kèm số phản hồi mới.
 * Hàm thuần để test bằng node --test.
 */

export interface ConsultationHistoryRow {
  id: string;
  created_at: string;
  plant_name?: string | null;
  disease_name?: string | null;
  requires_expert?: boolean;
  expert_notes?: string | null;
  expert_reviewed_at?: string | null;
  original_image_url?: string | null;
}

export interface ConsultationApprovalRow {
  id: string;
  conversation_id: string;
  trace_id?: string | null;
  user_question: string;
  status: string;
  reviewer_notes?: string | null;
  revised_answer?: string | null;
  reviewed_at?: string | null;
  created_at: string;
}

export interface Consultation {
  key: string;
  kind: 'diagnosis' | 'chat';
  title: string;
  statusLabel: string;
  answered: boolean;
  isNew: boolean;
  /** Câu trả lời của chuyên gia (rút gọn khi hiện) */
  reply: string | null;
  imageUrl: string | null;
  /** Thời điểm có thay đổi gần nhất: lúc trả lời, chưa trả lời thì lúc gửi */
  activityAt: string;
  /** Mở đúng ca khám hoặc đúng câu trả lời trong khung chat */
  href: string;
}

const CHAT_STATUS: Record<string, string> = {
  PENDING: 'Chờ chuyên gia',
  APPROVED: 'Chuyên gia đồng ý',
  MODIFIED: 'Chuyên gia đã sửa',
  REJECTED: 'Không nên làm theo',
};

export function chatSeenKey(userId: string): string {
  return `lavitree_expert_chat_seen_${userId}`;
}

/** Dấu của một phản hồi: cùng phiếu nhưng được trả lời lúc khác thì tính là mới. */
export function chatReplyMark(row: Pick<ConsultationApprovalRow, 'id' | 'reviewed_at'>): string {
  return `${row.id}@${row.reviewed_at ?? ''}`;
}

export function isNewChatReply(row: ConsultationApprovalRow, seen: ReadonlySet<string>): boolean {
  return row.status !== 'PENDING' && Boolean(row.reviewed_at) && !seen.has(chatReplyMark(row));
}

export function chatAnswerHref(conversationId: string, traceId?: string | null): string {
  const q = new URLSearchParams({ conversation: conversationId });
  if (traceId) q.set('trace', traceId);
  return `/chat?${q.toString()}`;
}

function time(iso: string): number {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
}

/** Ca có phản hồi mới lên đầu, sau đó ca có thay đổi gần nhất. */
export function buildConsultations(
  history: ReadonlyArray<ConsultationHistoryRow>,
  approvals: ReadonlyArray<ConsultationApprovalRow>,
  /** Ca khám ảnh này có phản hồi mới không (mốc đã xem của trang Lịch sử khám) */
  isNewDiagnosis: (row: ConsultationHistoryRow) => boolean,
  chatSeen: ReadonlySet<string>
): Consultation[] {
  const diagnoses = history
    .filter((h) => h.requires_expert || h.expert_reviewed_at)
    .map<Consultation>((h) => ({
      key: `diagnosis:${h.id}`,
      kind: 'diagnosis',
      title: [h.plant_name, h.disease_name].filter(Boolean).join(' · ') || 'Ca khám ảnh',
      statusLabel: h.expert_reviewed_at ? 'Chuyên gia đã kết luận' : 'Chờ chuyên gia',
      answered: Boolean(h.expert_reviewed_at),
      isNew: isNewDiagnosis(h),
      reply: h.expert_notes?.trim() || null,
      imageUrl: h.original_image_url || null,
      activityAt: h.expert_reviewed_at || h.created_at,
      href: `/history/${encodeURIComponent(h.id)}`,
    }));
  const chats = approvals.map<Consultation>((a) => ({
    key: `chat:${a.id}`,
    kind: 'chat',
    title: a.user_question,
    statusLabel: CHAT_STATUS[a.status] ?? 'Chờ chuyên gia',
    answered: a.status !== 'PENDING',
    isNew: isNewChatReply(a, chatSeen),
    reply: a.revised_answer?.trim() || a.reviewer_notes?.trim() || null,
    imageUrl: null,
    activityAt: a.reviewed_at || a.created_at,
    href: chatAnswerHref(a.conversation_id, a.trace_id),
  }));
  return [...diagnoses, ...chats].sort(
    (x, y) => Number(y.isNew) - Number(x.isNew) || time(y.activityAt) - time(x.activityAt)
  );
}

/** Các khả năng khác lúc khám, lưu dạng JSON trong hồ sơ; dữ liệu hỏng thì coi như không có. */
export function parseTop3(json?: string | null): { class_code: string; disease_name: string; confidence: number }[] {
  if (!json) return [];
  try {
    const raw: unknown = JSON.parse(json);
    if (!Array.isArray(raw)) return [];
    return raw
      .map((t: Record<string, unknown>) => ({
        class_code: String(t?.class_code ?? t?.ClassCode ?? ''),
        disease_name: String(t?.disease_name ?? t?.DiseaseName ?? ''),
        confidence: Number(t?.confidence ?? t?.Confidence ?? 0),
      }))
      .filter((t) => t.class_code || t.disease_name);
  } catch {
    return [];
  }
}
