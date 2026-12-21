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

export function buildGroups(plan: NotifyItem[], expertUnread: number, orders: NotifyItem[]): NotifyGroup[] {
  const groups: NotifyGroup[] = [];
  if (plan.length) groups.push({ name: 'Kế hoạch', items: plan });
  if (expertUnread > 0)
    groups.push({
      name: 'Chuyên gia',
      items: [{ key: 'expert', text: `Chuyên gia có tin mới ở ${expertUnread} ca`, sub: 'Câu trả lời hoặc kết luận', to: '/consultations', urgent: true }],
    });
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
