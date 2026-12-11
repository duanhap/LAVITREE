import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import apiClient, { getErrorMessage } from '@/lib/api-client';
import type { ObservabilitySummary } from '@/features/admin/observability/types';
import type { AdminOverviewStats, RangePreset, RangeSelection } from './types';

const PRESETS: RangePreset[] = ['7d', '30d', '90d'];
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Đọc / ghi kỳ đang xem vào query string, để F5 vẫn giữ lựa chọn. */
export function useRangeParam() {
  const [params, setParams] = useSearchParams();

  const selection: RangeSelection = useMemo(() => {
    const range = params.get('range');
    const from = params.get('from') ?? '';
    const to = params.get('to') ?? '';
    if (range === 'custom' && ISO_DATE.test(from) && ISO_DATE.test(to)) {
      return { kind: 'custom', from, to };
    }
    if (range && (PRESETS as string[]).includes(range)) {
      return { kind: 'preset', preset: range as RangePreset };
    }
    return { kind: 'preset', preset: '30d' };
  }, [params]);

  const setSelection = useCallback(
    (next: RangeSelection) => {
      const p = new URLSearchParams();
      if (next.kind === 'preset') {
        p.set('range', next.preset);
      } else {
        p.set('range', 'custom');
        p.set('from', next.from);
        p.set('to', next.to);
      }
      setParams(p, { replace: true });
    },
    [setParams]
  );

  return { selection, setSelection };
}

/** Thống kê tổng quan từ Core (một request, số đã tổng hợp sẵn trong SQL). */
export function useOverviewStats(selection: RangeSelection) {
  const params =
    selection.kind === 'preset' ? { range: selection.preset } : { from: selection.from, to: selection.to };
  return useQuery({
    queryKey: ['admin', 'stats', 'overview', params],
    queryFn: async () => (await apiClient.get<AdminOverviewStats>('/admin/stats/overview', { params })).data,
    staleTime: 60_000,
    placeholderData: (prev) => prev,
    retry: 1,
  });
}

/**
 * Tóm tắt sức khỏe agent 24 giờ (API sẵn có của agent-service). Lỗi ở đây chỉ làm hỏng thẻ agent,
 * không ảnh hưởng phần còn lại của trang.
 */
export function useAgentHealth() {
  return useQuery({
    queryKey: ['admin', 'agent', 'summary', 24],
    queryFn: async () =>
      (
        await apiClient.get<ObservabilitySummary>('/agent/observability/summary', {
          params: { hours: 24 },
          timeout: 8000,
        })
      ).data,
    staleTime: 60_000,
    retry: 0,
  });
}

export function useReindexStatus() {
  return useQuery({
    queryKey: ['admin', 'knowledge', 'reindex-status'],
    queryFn: async () =>
      (
        await apiClient.get<{
          running?: boolean;
          pending?: boolean;
          indexed_documents?: number | null;
          last_success_at?: string | null;
          last_error?: string | null;
        }>('/knowledge/reindex-status', { timeout: 8000 })
      ).data,
    staleTime: 60_000,
    retry: 0,
  });
}

export { getErrorMessage };
