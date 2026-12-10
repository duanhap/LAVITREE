import { useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import type { ObservabilitySummary } from '@/features/admin/observability/types';
import type { AlertsResponse, SloResponse, TimeseriesResponse } from './types';

/** Tự làm mới mỗi 60 giây khi tab đang mở; React Query mặc định dừng khi tab trình duyệt bị ẩn. */
export const MONITORING_REFRESH_MS = 60_000;

const liveOptions = {
  refetchInterval: MONITORING_REFRESH_MS,
  refetchIntervalInBackground: false,
  refetchOnWindowFocus: true,
  staleTime: 30_000,
  retry: 1,
} as const;

export function useObservabilitySummary(hours: number, enabled = true) {
  return useQuery({
    queryKey: ['agent-observability', 'summary', hours],
    queryFn: async () =>
      (await apiClient.get<ObservabilitySummary>('/agent/observability/summary', { params: { hours } })).data,
    enabled,
    ...liveOptions,
  });
}

export function useMonitoringTimeseries(hours: number, enabled = true) {
  return useQuery({
    queryKey: ['agent-observability', 'timeseries', hours],
    queryFn: async () =>
      (
        await apiClient.get<TimeseriesResponse>('/agent/observability/timeseries', {
          params: { hours, bucket: 'auto' },
        })
      ).data,
    enabled,
    ...liveOptions,
  });
}

export function useMonitoringSlo(enabled = true) {
  return useQuery({
    queryKey: ['agent-observability', 'slo'],
    queryFn: async () => (await apiClient.get<SloResponse>('/agent/observability/slo')).data,
    enabled,
    ...liveOptions,
  });
}

export function useMonitoringAlerts(enabled = true) {
  return useQuery({
    queryKey: ['agent-observability', 'alerts'],
    queryFn: async () => (await apiClient.get<AlertsResponse>('/agent/observability/alerts')).data,
    enabled,
    ...liveOptions,
  });
}

/**
 * Poll nhẹ danh sách cảnh báo cho chỗ báo hiệu ngoài tab Giám sát (chấm ở sidebar admin).
 * Dùng chung cache với `useMonitoringAlerts`; lỗi thì im lặng (không retry, không báo).
 */
export function useAgentAlertsLight() {
  return useQuery({
    queryKey: ['agent-observability', 'alerts'],
    queryFn: async () => (await apiClient.get<AlertsResponse>('/agent/observability/alerts')).data,
    staleTime: 60_000,
    refetchInterval: 120_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
    retry: false,
  });
}
