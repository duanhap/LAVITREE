import { hideMedicineUrls } from './medicineLinks.ts';
/** TASK-71 phần 2: trao đổi hai chiều trên một ca. Kiểu dữ liệu và hàm thuần (test bằng node --test). */

import type { ExpertContext } from './types';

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
  thread_id?: string;
  /** Tin được trả lời (trích dẫn), luôn cùng một ca. */
  reply_to_id?: number | null;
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
  /** Tin được trích dẫn nhưng nằm ngoài phần đã tải */
  quoted?: ThreadMessage[];
}

export interface ThreadListItem {
  id: string;
  kind: 'diagnosis' | 'chat';
  status: ThreadStatus;
  unread: number;
  last_activity_at: string;
  farmer_id?: string | null;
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

/** Tin của phía bên kia mà mình chưa đọc. */
export function unreadOf(page: Pick<ThreadPage, 'messages' | 'my_role' | 'my_last_read_at'>): ThreadMessage[] {
  return page.messages.filter(
    (m) => m.sender_role !== page.my_role && m.kind !== 'REOPENED' && (!page.my_last_read_at || m.created_at > page.my_last_read_at)
  );
}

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

/** TASK-74 (Mục 8): Tài khoản hệ thống hiển thị là "Chuyên gia Lavitree", không bịa tên kỹ sư. */
export function formatExpertSenderName(
  senderRole: ThreadRole,
  senderName: string,
  myRole: ThreadRole,
  /** Phía chuyên gia có nhiều người cùng xem một ca: khác tên mình thì ghi tên người đã gửi, không ghi "Bạn". */
  myName?: string | null
): string {
  const someoneElse = senderRole === 'EXPERT' && !!myName?.trim() && !!senderName?.trim() && senderName.trim() !== myName.trim();
  if (senderRole === myRole && !someoneElse) return 'Bạn';
  const trimmed = (senderName || '').trim();
  if (
    senderRole === 'EXPERT' &&
    (!trimmed || trimmed === 'Hệ thống Quản trị LAVITREE')
  ) {
    return 'Chuyên gia Lavitree';
  }
  return trimmed || 'Chuyên gia Lavitree';
}

/** TASK-74 (Mục 7): Đổi câu chờ khi chuyên gia đã nhắn trong ca. */
export function expertWaitBannerText(hasExpertReply: boolean): string {
  return hasExpertReply
    ? 'Chuyên gia đang trao đổi với bạn'
    : 'Ca bệnh đã được chuyển tới chuyên gia. Đang chờ chuyên gia phản hồi...';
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

/** Một lần hỏi chuyên gia, hiện thành một thẻ trong đoạn chat gộp. */
export interface TimelineCase {
  id: string;
  /** general: ca "Hỏi chung", không gắn lần khám hay câu trả lời nào của Lavi */
  kind: 'diagnosis' | 'chat' | 'general';
  status: ThreadStatus;
  unread: number;
  opened_at: string;
  last_activity_at: string;
  my_last_read_at?: string | null;
  assigned_expert_id?: string | null;
  assigned_expert_name?: string | null;
  diagnosis_id?: string | null;
  approval_id?: string | null;
  plant_name?: string | null;
  disease_name?: string | null;
  /** Bệnh máy đoán lúc đầu; disease_name có thể đã đổi theo chuyên gia */
  first_guess?: string | null;
  image_url?: string | null;
  confidence?: number | null;
  is_uncertain?: boolean | null;
  notes?: string | null;
  question?: string | null;
  lavi_answer?: string | null;
  harvest_days_left?: number | null;
  location?: string | null;
  approval_status?: string | null;
  conversation_id?: string | null;
  conversation_exists?: boolean;
  trace_id?: string | null;
  context?: ExpertContext | null;
}

/** Một vấn đề trong khối của một nông dân ở hàng chờ. */
export interface FarmerCase {
  id: string;
  kind: 'diagnosis' | 'chat' | 'general';
  status: ThreadStatus;
  unread: number;
  last_activity_at: string;
  assigned_expert_id?: string | null;
  assigned_expert_name?: string | null;
  title: string;
  image_url?: string | null;
}

export interface FarmerGroup {
  farmer_id: string;
  farmer_name?: string | null;
  farmer_phone?: string | null;
  cases: FarmerCase[];
}

/** pending/done lọc theo nông dân (còn ca chưa chốt / chốt hết); các giá trị khác lọc theo ca. */
export type QueueView = 'open' | 'mine' | 'closed' | 'all' | 'pending' | 'done';

export interface FarmerQueue {
  total: number;
  page: number;
  page_size: number;
  counts: { open: number; mine: number; closed: number; farmers_pending?: number };
  items: FarmerGroup[];
}

export interface TimelinePage {
  my_role: ThreadRole;
  farmer_name?: string | null;
  farmer_phone?: string | null;
  has_more: boolean;
  cases: TimelineCase[];
  messages: ThreadMessage[];
  /** Tin được trích dẫn nhưng nằm ở trang cũ hơn. */
  quoted: ThreadMessage[];
}

export type TimelineItem =
  | { type: 'case'; key: string; at: string; item: TimelineCase }
  /** showCase: tin này khác ca với dòng ngay trên, phải ghi rõ đang nói về ca nào. */
  | { type: 'message'; key: string; at: string; item: ThreadMessage; showCase: boolean };

/** Trộn thẻ ca và tin nhắn của mọi ca theo giờ. Thẻ cũ hơn phần đã tải thì chờ bấm "Xem tin cũ hơn". */
export function buildTimeline(
  cases: ReadonlyArray<TimelineCase>,
  messages: ReadonlyArray<ThreadMessage>,
  hasMore: boolean
): TimelineItem[] {
  const oldest = messages.length ? Math.min(...messages.map((m) => Date.parse(m.created_at))) : Number.NEGATIVE_INFINITY;
  const rows: { at: number; order: number; id: number; value: TimelineItem }[] = [];
  for (const c of cases) {
    // Ca "Hỏi chung" không có gì để xem trên thẻ: chỉ hiện tin nhắn
    if (c.kind === 'general') continue;
    const at = Date.parse(c.opened_at);
    if (hasMore && at < oldest) continue;
    rows.push({ at, order: 0, id: 0, value: { type: 'case', key: `c-${c.id}`, at: c.opened_at, item: c } });
  }
  for (const m of messages) {
    rows.push({ at: Date.parse(m.created_at), order: 1, id: m.id, value: { type: 'message', key: `m-${m.id}`, at: m.created_at, item: m, showCase: false } });
  }
  rows.sort((a, b) => a.at - b.at || a.order - b.order || a.id - b.id);
  let lastCase: string | undefined;
  return rows.map(({ value }) => {
    const id = value.type === 'case' ? value.item.id : value.item.thread_id;
    const next = value.type === 'message' ? { ...value, showCase: id !== lastCase } : value;
    lastCase = id;
    return next;
  });
}

/** Tên ngắn của một ca, dùng ở thẻ, ở dòng "Về ca" và ô nhập. */
export const GENERAL_TITLE = 'Hỏi chung với chuyên gia';

export function caseTitle(c: TimelineCase): string {
  if (c.kind === 'general') return GENERAL_TITLE;
  if (c.kind === 'diagnosis') return [c.plant_name, c.disease_name].filter(Boolean).join(' · ') || 'Ca khám lá';
  return (c.question ?? '').trim() || 'Câu trả lời của Lavi';
}

/** Các điều cần biết ngay về ca. Chỉ lấy dữ liệu có thật; thiếu thì bỏ, không ghi "chưa rõ". */
export function caseFacts(c: TimelineCase): string[] {
  const ctx = c.context;
  const plan = ctx?.care_plan;
  const facts: (string | null | undefined)[] = [];
  if (c.kind === 'chat') {
    facts.push(ctx?.plant_name ?? ctx?.image_case?.plant_name ?? plan?.plant_name);
    if (ctx?.image_case) facts.push(`Lavi đoán: ${ctx.image_case.disease_name}`);
  }
  facts.push(c.location ?? plan?.location);
  if (c.harvest_days_left != null) facts.push(`Còn ${c.harvest_days_left} ngày tới hái`);
  if (plan?.title) facts.push(`Kế hoạch: ${plan.title}`);
  return [...new Set(facts.map((f) => (f ?? '').trim()).filter(Boolean))];
}

/**
 * Ca nhận tin khi người dùng chưa chọn (UAT 21/12): chỉ nối vào ca đang mở và vừa có hoạt động mới nhất;
 * ca đã chốt không bao giờ tự nhận tin, để câu hỏi thường không mở lại ca khám cũ.
 * Không có thì trả null: tin vào ca "Hỏi chung" (tạo khi gửi tin đầu).
 */
export function defaultCase(cases: ReadonlyArray<TimelineCase>): TimelineCase | null {
  const recent = [...cases].sort((a, b) => Date.parse(b.last_activity_at) - Date.parse(a.last_activity_at));
  const latest = recent[0];
  if (latest && latest.status !== 'CLOSED') return latest;
  return recent.find((c) => c.kind === 'general' && c.status !== 'CLOSED') ?? null;
}

export function quoteText(m: ThreadMessage): string {
  const text = hideMedicineUrls(m.body).replace(/\s+/g, ' ').trim();
  return text || (m.image_url ? 'Ảnh' : '');
}

/** Mở hồ sơ đầy đủ của ca; null khi cuộc trò chuyện với Lavi đã bị xóa. */
export function caseHref(c: TimelineCase): string | null {
  if (c.kind === 'diagnosis') return c.diagnosis_id ? `/history/${encodeURIComponent(c.diagnosis_id)}` : null;
  if (!c.conversation_exists || !c.conversation_id) return null;
  const q = new URLSearchParams({ conversation: c.conversation_id });
  if (c.trace_id) q.set('trace', c.trace_id);
  return `/chat?${q.toString()}`;
}
