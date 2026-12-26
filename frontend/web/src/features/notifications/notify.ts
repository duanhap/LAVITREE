import { hideMedicineUrls } from '../expert/medicineLinks.ts';
/** Chuông thông báo trên menu (UAT 21/12): gom việc vườn, tin chuyên gia và đơn hàng vào một chỗ. */

export interface NotifyStep {
  id: string;
  title: string;
  status: string;
  scheduled_date: string | null;
}
export interface NotifyPlan {
  id: string;
  title: string;
  harvest_date?: string | null;
  steps?: NotifyStep[];
}
/** Đề xuất của Lavi đang chờ người dùng duyệt (giống mục "Cần bạn xem" ở Vườn của tôi). */
export interface NotifyProposal {
  id: string;
  care_plan_id: string | null;
  care_plan_title?: string | null;
  summary: string;
}
export interface NotifyOrder {
  order_id: string;
  order_status: string;
}

export interface NotifyItem {
  key: string;
  text: string;
  sub?: string;
  to: string;
  urgent?: boolean;
}
export interface NotifyGroup {
  name: 'Kế hoạch' | 'Chuyên gia' | 'Đơn hàng';
  items: NotifyItem[];
}

/** Trạng thái đơn mà người dùng đã thấy, lưu trong trình duyệt: {mã đơn: trạng thái}. */
export type SeenOrders = Record<string, string>;

function ddmm(iso: string): string {
  const [, m, d] = iso.split('-');
  return `${d}/${m}`;
}

/** Việc chưa làm có ngày trước hoặc bằng hôm nay. Quá hạn đứng trước. */
export function planItems(plans: ReadonlyArray<NotifyPlan>, today: string, max = 6): NotifyItem[] {
  const rows: { item: NotifyItem; date: string }[] = [];
  for (const p of plans) {
    for (const s of p.steps ?? []) {
      if (s.status !== 'TODO' || !s.scheduled_date || s.scheduled_date > today) continue;
      const overdue = s.scheduled_date < today;
      rows.push({
        date: s.scheduled_date,
        item: {
          key: `step-${s.id}`,
          text: s.title || 'Việc cần làm',
          sub: `${p.title} · ${overdue ? `quá hạn ${ddmm(s.scheduled_date)}` : 'hôm nay'}`,
          to: `/garden/plans/${p.id}`,
          urgent: overdue,
        },
      });
    }
  }
  rows.sort((a, b) => a.date.localeCompare(b.date));
  return rows.slice(0, max).map((r) => r.item);
}

/**
 * Việc vườn cần người dùng xem, khớp với "Cần bạn xem" ở Vườn của tôi:
 * kế hoạch đã qua ngày hái và đề xuất của Lavi chờ duyệt (đề xuất dời vì mưa đã lọc ở nơi gọi).
 */
export function gardenNoticeItems(plans: ReadonlyArray<NotifyPlan>, proposals: ReadonlyArray<NotifyProposal>, today: string): NotifyItem[] {
  const harvest = plans
    .filter((p) => p.harvest_date && p.harvest_date.slice(0, 10) < today)
    .map((p) => ({
      key: `harvest-${p.id}`,
      text: `${p.title}: đã qua ngày hái ${ddmm((p.harvest_date as string).slice(0, 10))}`,
      sub: 'Sửa ngày hái hoặc kết thúc kế hoạch',
      to: `/garden/plans/${p.id}`,
      urgent: true,
    }));
  const props = proposals.map((x) => ({
    key: `proposal-${x.id}`,
    text: `Lavi đề xuất cho "${x.care_plan_title || 'kế hoạch mới'}"`,
    sub: 'Chờ bạn áp dụng hoặc bỏ qua',
    to: '/garden#can-xem',
  }));
  return [...harvest, ...props];
}

/** Đơn đổi trạng thái so với lần trước người dùng xem. Đơn lần đầu thấy thì không báo (đơn do chính họ vừa đặt). */
export function orderChanges(orders: ReadonlyArray<NotifyOrder>, seen: SeenOrders | null, label: (s: string) => string): NotifyItem[] {
  if (!seen) return [];
  return orders
    .filter((o) => seen[o.order_id] !== undefined && seen[o.order_id] !== o.order_status)
    .map((o) => ({
      key: `order-${o.order_id}`,
      text: `Đơn #${o.order_id.slice(0, 8).toUpperCase()}: ${label(o.order_status)}`,
      sub: `Trước đó: ${label(seen[o.order_id])}`,
      to: '/orders',
    }));
}

export function seenFrom(orders: ReadonlyArray<NotifyOrder>): SeenOrders {
  return Object.fromEntries(orders.map((o) => [o.order_id, o.order_status]));
}

/** Giữ nguyên bản ghi cũ khi nội dung không đổi. Trả object mới mỗi lần thì trang Đơn hàng vẽ lại mãi, bấm sang trang khác bị kẹt (UAT 26/12). */
export function keepSeen(prev: SeenOrders | null, next: SeenOrders): SeenOrders {
  if (!prev) return next;
  const keys = Object.keys(next);
  return keys.length === Object.keys(prev).length && keys.every((k) => prev[k] === next[k]) ? prev : next;
}

/** Phần của một ca chuyên gia mà chuông cần (khớp ThreadListItem). */
export interface NotifyThread {
  id: string;
  title: string;
  status: string;
  unread: number;
  diagnosis_id?: string | null;
  last_message?: { kind: string; sender_role?: string; body?: string } | null;
}

/** Một dòng ngắn cho chuông: bỏ địa chỉ web của thẻ thuốc, gộp xuống dòng. */
function shortText(body: string | undefined, max = 90): string {
  const line = hideMedicineUrls(body ?? '').replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max).trimEnd()}…` : line;
}

/** Mỗi ca có tin mới một dòng: có kết luận cho ca khám ảnh thì vào thẳng hồ sơ ca khám, còn lại vào đúng đoạn chat. */
export function expertItems(threads: ReadonlyArray<NotifyThread>, expertUnread: number, max = 5): NotifyItem[] {
  const rows = threads
    .filter((t) => t.unread > 0)
    .slice(0, max)
    .map((t): NotifyItem => {
      const concluded = Boolean(t.diagnosis_id) && t.status === 'CLOSED' && t.last_message?.kind === 'CONCLUSION';
      // Tên ca có thể là câu hỏi của nông dân: chỉ ghi "Chuyên gia nhắn" trước đúng lời chuyên gia (UAT 26/12)
      const said = t.last_message?.sender_role === 'EXPERT' ? shortText(t.last_message.body) : '';
      return {
        key: `expert-${t.id}`,
        text: concluded ? `Chuyên gia đã trả lời ca ${t.title}` : said ? `Chuyên gia nhắn: ${said}` : `Chuyên gia có tin mới: ${t.title}`,
        sub: concluded ? 'Bấm để xem kết luận trong hồ sơ khám' : said ? `Về ca: ${t.title}` : 'Bấm để đọc và trả lời',
        to: concluded ? `/history/${encodeURIComponent(t.diagnosis_id as string)}` : `/consultations?thread=${encodeURIComponent(t.id)}`,
        urgent: true,
      };
    });
  const left = expertUnread - rows.length;
  if (left > 0)
    rows.push({
      key: 'expert',
      text: rows.length ? `Còn ${left} ca khác có tin mới` : `Chuyên gia có tin mới ở ${left} ca`,
      sub: 'Câu trả lời hoặc kết luận',
      to: '/consultations',
      urgent: true,
    });
  return rows;
}

export function buildGroups(plan: NotifyItem[], expertUnread: number, orders: NotifyItem[], threads: ReadonlyArray<NotifyThread> = []): NotifyGroup[] {
  const groups: NotifyGroup[] = [];
  if (plan.length) groups.push({ name: 'Kế hoạch', items: plan });
  if (expertUnread > 0)
    groups.push({ name: 'Chuyên gia', items: expertItems(threads, expertUnread) });
  if (orders.length) groups.push({ name: 'Đơn hàng', items: orders });
  return groups;
}

/**
 * Số trên chuông (UAT 21/12): chỉ đếm việc người dùng CHƯA thấy. Mở chuông là đã thấy, số về 0;
 * danh sách vẫn giữ mọi việc còn tồn. Tin chuyên gia vẫn đếm theo số ca chưa đọc (đọc trong chat là hết).
 */
export function unseenCount(groups: ReadonlyArray<NotifyGroup>, expertUnread: number, seen: ReadonlySet<string>): number {
  return groups.reduce(
    (n, g) => n + (g.name === 'Chuyên gia' ? expertUnread : g.items.filter((it) => !seen.has(it.key)).length),
    0
  );
}

export function totalCount(groups: ReadonlyArray<NotifyGroup>, expertUnread: number): number {
  return groups.reduce((n, g) => n + (g.name === 'Chuyên gia' ? expertUnread : g.items.length), 0);
}
