import { useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { MONITORING_REFRESH_MS } from '@/features/admin/monitoring/hooks';
import type { VisionAlertsResponse, VisionStats } from './types';

const liveOptions = {
  refetchInterval: MONITORING_REFRESH_MS,
  refetchIntervalInBackground: false,
  refetchOnWindowFocus: true,
  staleTime: 30_000,
  retry: 1,
} as const;

export const VISION_QUERY_KEY = 'vision-observability';

export function useVisionStats(hours: number, enabled = true) {
  return useQuery({
    queryKey: [VISION_QUERY_KEY, 'stats', hours],
    queryFn: async () =>
      (await apiClient.get<VisionStats>('/admin/stats/vision', { params: { hours, bucket: 'auto' } })).data,
    enabled,
    ...liveOptions,
  });
}

export function useVisionAlerts(enabled = true) {
  return useQuery({
    queryKey: [VISION_QUERY_KEY, 'alerts'],
    queryFn: async () => (await apiClient.get<VisionAlertsResponse>('/admin/stats/vision/alerts')).data,
    enabled,
    ...liveOptions,
  });
}

/** Poll nhẹ cảnh báo vision cho chấm báo ở sidebar; dùng chung cache với `useVisionAlerts`, lỗi thì im lặng. */
export function useVisionAlertsLight() {
  return useQuery({
    queryKey: [VISION_QUERY_KEY, 'alerts'],
    queryFn: async () => (await apiClient.get<VisionAlertsResponse>('/admin/stats/vision/alerts')).data,
    staleTime: 60_000,
    refetchInterval: 120_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
    retry: false,
  });
}
