import { useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';

/** GET /api/v1/admin/stats/todo: số việc đang chờ, không theo kỳ thống kê. */
export interface AdminTodoCounts {
  pendingOrders: number;
  lowStockCount: number;
  lowStockThreshold: number;
  pendingKnowledgeSources: number;
  handbookNeedsReview: number;
  pendingDoseRules: number;
  pendingProductSuggestions: number;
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
