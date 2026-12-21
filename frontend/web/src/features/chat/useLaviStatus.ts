import { useQuery } from '@tanstack/react-query';
import { laviStatusFromHealth, type LaviStatus } from './laviStatus';

/** Hỏi /api/v1/agent/health mỗi phút; lỗi mạng hay 5xx thì coi là Lavi đang tạm nghỉ. */
export function useLaviStatus(): LaviStatus {
  const { data } = useQuery({
    queryKey: ['lavi-health'],
    queryFn: async (): Promise<LaviStatus> => {
      try {
        const res = await fetch('/api/v1/agent/health', { cache: 'no-store' });
        const body = res.ok ? await res.json().catch(() => null) : null;
        return laviStatusFromHealth(res.ok, body);
      } catch {
        return 'offline';
      }
    },
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  return data ?? 'checking';
}
