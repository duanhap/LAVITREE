/** TASK-71 phần 2: trao đổi hai chiều trên một ca. Kiểu dữ liệu và hàm thuần (test bằng node --test). */

export type ThreadStatus = 'WAITING' | 'DISCUSSING' | 'CLOSED';
export type ThreadRole = 'FARMER' | 'EXPERT';

export interface ThreadMessage {
  id: number;
  sender_role: ThreadRole;
  sender_name: string;
  kind: 'TEXT' | 'CONCLUSION' | 'REOPENED';
  body: string;
  image_url?: string | null;
  client_id?: string | null;
  created_at: string;
}

export interface ThreadPage {
  id: string;
  kind: 'diagnosis' | 'chat';
  status: ThreadStatus;
  my_role: ThreadRole;
  has_more: boolean;
  my_last_read_at?: string | null;
  /** Chỉ chuyên gia nhận: ai đang xử lý ca (null = chưa ai nhận). */
  assigned_expert_id?: string | null;
  assigned_expert_name?: string | null;
  assigned_at?: string | null;
  messages: ThreadMessage[];
}

export interface ThreadListItem {
  id: string;
  kind: 'diagnosis' | 'chat';
  status: ThreadStatus;
  unread: number;
  last_activity_at: string;
  farmer_name?: string | null;
  farmer_phone?: string | null;
  assigned_expert_id?: string | null;
  assigned_expert_name?: string | null;
  diagnosis_id?: string | null;
  approval_id?: string | null;
  title: string;
  image_url?: string | null;
  conversation_id?: string | null;
  trace_id?: string | null;
  conversation_exists: boolean;
  last_message?: { sender_role: ThreadRole; kind: string; body: string; has_image: boolean } | null;
}

export interface ThreadList {
  total: number;
  page: number;
  page_size: number;
  unread_threads: number;
  /** Ca còn mở do mình giữ / chưa ai nhận (chỉ ở hàng chờ chuyên gia). */
  mine_open?: number | null;
  unassigned_open?: number | null;
  status_counts: { waiting: number; discussing: number; closed: number };
  items: ThreadListItem[];
}

export const THREAD_STATUS_LABEL: Record<ThreadStatus, string> = {
  WAITING: 'Chờ xử lý',
  DISCUSSING: 'Đang trao đổi',
  CLOSED: 'Đã chốt',
};

/** Gộp tin theo mã, cũ trước mới sau; tin tải lại thay tin đang có. */
export function mergeMessages(
  current: ReadonlyArray<ThreadMessage>,
  incoming: ReadonlyArray<ThreadMessage>
): ThreadMessage[] {
  const byId = new Map<number, ThreadMessage>();
  for (const m of current) byId.set(m.id, m);
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

/** Tin của phía bên kia mà mình chưa đọc. */
export function unreadFromOther(
  messages: ReadonlyArray<ThreadMessage>,
  myRole: ThreadRole,
  lastReadAt?: string | null
): number {
  const read = lastReadAt ? Date.parse(lastReadAt) : Number.NEGATIVE_INFINITY;
  return messages.filter(
    (m) => m.sender_role !== myRole && m.kind !== 'REOPENED' && Date.parse(m.created_at) > read
  ).length;
}

/** Mở đúng ca khám, hoặc đúng câu trả lời trong chat. null khi nông dân đã xóa cuộc trò chuyện: mở ngay tại trang. */
export function threadHref(item: ThreadListItem): string | null {
  if (item.kind === 'diagnosis') return item.diagnosis_id ? `/history/${encodeURIComponent(item.diagnosis_id)}` : null;
  if (!item.conversation_exists || !item.conversation_id) return null;
  const q = new URLSearchParams({ conversation: item.conversation_id });
  if (item.trace_id) q.set('trace', item.trace_id);
  return `/chat?${q.toString()}`;
}

export function lastMessageText(item: ThreadListItem, myRole: ThreadRole): string {
  const last = item.last_message;
  if (!last) return 'Chưa có trả lời';
  const who = last.sender_role === myRole ? 'Bạn' : last.sender_role === 'EXPERT' ? 'Chuyên gia' : 'Nông dân';
  return `${who}: ${last.body || (last.has_image ? 'đã gửi một ảnh' : '')}`;
}

/** TASK-74 (Mục 8): Tài khoản hệ thống hiển thị là "Chuyên gia Lavitree", không bịa tên kỹ sư. */
export function formatExpertSenderName(
  senderRole: ThreadRole,
  senderName: string,
  myRole: ThreadRole
): string {
  if (senderRole === myRole) return 'Bạn';
  const trimmed = (senderName || '').trim();
  if (
    senderRole === 'EXPERT' &&
    (!trimmed || trimmed === 'Hệ thống Quản trị LAVITREE')
  ) {
    return 'Chuyên gia Lavitree';
  }
  return trimmed || 'Chuyên gia Lavitree';
}

/** TASK-74 (Mục 4): Link mở đúng đoạn chat ngay trong /consultations. */
export function consultationThreadHref(threadId: string): string {
  return `/consultations?thread=${encodeURIComponent(threadId)}`;
}

/** TASK-74 (Mục 7): Đổi câu chờ khi chuyên gia đã nhắn trong ca. */
export function expertWaitBannerText(hasExpertReply: boolean): string {
  return hasExpertReply
    ? 'Chuyên gia đang trao đổi với bạn'
    : 'Ca bệnh đã được chuyển tới Bác sĩ Cây trồng. Đang chờ chuyên gia thẩm định và phản hồi...';
}

/**
 * TASK-74 (Mục 2): Tên gọn kiểu ứng dụng nhắn tin cho danh sách & đầu đoạn chat.
 * - Màn admin (EXPERT): dòng đậm là tên nông dân ("Nông dân" nếu trống); dòng phụ là bệnh hoặc "Hỏi Lavi: ...".
 * - Màn nông dân (FARMER): dòng đậm là tên cây/bệnh hoặc "Hỏi về câu trả lời của Lavi"; dòng phụ là câu hỏi.
 */
export function formatThreadLabels(
  item: Pick<ThreadListItem, 'kind' | 'title' | 'farmer_name'>,
  role: ThreadRole
): { primary: string; secondary: string | null } {
  const title = (item.title || '').trim();
  if (role === 'EXPERT') {
    const farmer = (item.farmer_name || '').trim() || 'Nông dân';
    const secondary = item.kind === 'chat' ? (title ? `Hỏi Lavi: ${title}` : 'Hỏi Lavi') : title || 'Ca khám ảnh';
    return { primary: farmer, secondary };
  }

  if (item.kind === 'chat') {
    return {
      primary: 'Hỏi về câu trả lời của Lavi',
      secondary: title || null,
    };
  }

  return {
    primary: title || 'Ca khám ảnh',
    secondary: null,
  };
}

/** TASK-74 (Mục 2): Tin trong ngày chỉ ghi giờ (HH:mm); ngày khác ghi dd/MM HH:mm. */
export function formatThreadTime(dateInput: string | null | undefined, now: Date = new Date()): string {
  if (!dateInput) return '—';
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '—';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) return `${hh}:${mm}`;
  const dd = String(d.getDate()).padStart(2, '0');
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mo} ${hh}:${mm}`;
}

/** Trang /consultations báo đang mở một đoạn chat, để khung ngoài ẩn menu dưới và thanh tab trên điện thoại. */
export const CONSULTATION_THREAD_ACTIVE_EVENT = 'lavitree:consultation-thread-active';

export type AssignmentState = 'none' | 'mine' | 'other';

/** Ai đang xử lý ca, nhìn từ phía người đang xem. */
export function assignmentView(
  assignedId: string | null | undefined,
  assignedName: string | null | undefined,
  meId: string | null | undefined
): { state: AssignmentState; label: string } {
  if (!assignedId) return { state: 'none', label: 'Chưa ai nhận' };
  if (meId && assignedId.toLowerCase() === meId.toLowerCase()) return { state: 'mine', label: 'Bạn đang xử lý' };
  return { state: 'other', label: `Đang xử lý: ${assignedName || 'chuyên gia khác'}` };
}
