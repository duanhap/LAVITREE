import { useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';

/** GET /api/v1/admin/stats/todo: số việc đang chờ, không theo kỳ thống kê. Chuyên gia nhận null ở số về đơn hàng và kho. */
export interface AdminTodoCounts {
  pendingOrders: number | null;
  lowStockCount: number | null;
  lowStockThreshold: number;
  pendingKnowledgeSources: number;
  handbookNeedsReview: number;
  /** null với quản trị viên: ghi liều là việc của chuyên gia. */
  productsNeedingDose: number | null;
  pendingProductSuggestions: number;
  productRequests: number | null;
  pendingEscalations: number;
}

/** Tải lại mỗi phút khi tab đang mở. Lỗi thì menu chỉ không hiện số, không báo lỗi. */
export function useAdminTodo() {
  return useQuery({
    queryKey: ['admin', 'stats', 'todo'],
    queryFn: async () => (await apiClient.get<AdminTodoCounts>('/admin/stats/todo')).data,
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    retry: 1,
  });
}
