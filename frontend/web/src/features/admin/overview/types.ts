/** Kiểu dữ liệu GET /api/v1/admin/stats/overview (TASK-42). Định nghĩa số liệu: AdminStatsService (Core). */

export type OrderStatus = 'PENDING' | 'CONFIRMED' | 'SHIPPING' | 'COMPLETED' | 'CANCELLED';

export interface OverviewKpis {
  revenue: number;
  revenuePrev: number;
  pendingRevenue: number;
  orders: number;
  ordersPrev: number;
  completedOrders: number;
  cancelledOrders: number;
  cancelledOrdersPrev: number;
  aov: number | null;
  aovPrev: number | null;
  cancelRatePct: number | null;
  cancelRatePctPrev: number | null;
  newFarmers: number;
  newFarmersPrev: number;
  activeFarmers: number;
  activeFarmersPrev: number;
  diagnoses: number;
  diagnosesPrev: number;
  expertRequiredPct: number | null;
  pendingEscalations: number;
  expertMedianHours: number | null;
  pendingKnowledgeSources: number;
}

export interface AdminOverviewStats {
  range: { from: string; to: string; prevFrom: string; prevTo: string; days: number; timezone: string };
  kpis: OverviewKpis;
  dailyRevenue: Array<{ date: string; codRevenue: number; vietqrRevenue: number; orders: number }>;
  orderFunnel: Array<{ status: OrderStatus; count: number }>;
  topProducts: Array<{
    productId: number;
    name: string;
    quantity: number;
    revenue: number;
    stockQuantity: number;
    lowStock: boolean;
  }>;
  dailyDiagnoses: Array<{ date: string; count: number; uncertain: number; requiresExpert: number }>;
  topDiseases: Array<{ diseaseId: number; name: string; plantName?: string | null; count: number }>;
  inventory: {
    lowStockThreshold: number;
    lowStockCount: number;
    lowStockItems: Array<{ productId: number; name: string; stockQuantity: number }>;
  };
}

/** Lựa chọn kỳ, lưu trong query string (?range=30d hoặc ?range=custom&from=...&to=...). */
export type RangePreset = '7d' | '30d' | '90d';
export type RangeSelection = { kind: 'preset'; preset: RangePreset } | { kind: 'custom'; from: string; to: string };

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  PENDING: 'Chờ xác nhận',
  CONFIRMED: 'Đã xác nhận',
  SHIPPING: 'Đang giao',
  COMPLETED: 'Hoàn thành',
  CANCELLED: 'Đã hủy',
};

/** Kỳ đang xem (YYYY-MM-DD, giờ VN) — mang sang trang Đơn hàng để danh sách khớp số trên bảng điều khiển. */
export type StatsPeriodRef = { from: string; to: string };

/** Link tới trang Đơn hàng, lọc theo trạng thái và kỳ (nếu có). */
export function adminOrdersHref(status?: OrderStatus, period?: StatsPeriodRef | null): string {
  const q = new URLSearchParams();
  if (status) q.set('status', status);
  if (period) {
    q.set('from', period.from);
    q.set('to', period.to);
  }
  const qs = q.toString();
  return qs ? `/admin/orders?${qs}` : '/admin/orders';
}
