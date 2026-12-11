import React, { useMemo } from 'react';
import { Inbox } from 'lucide-react';
import { getErrorMessage } from '@/lib/api-client';
import type { ObservabilitySummary } from '@/features/admin/observability/types';
import AlertBanner from './AlertBanner';
import MonitoringKpis from './MonitoringKpis';
import SloBudgetCard from './SloBudgetCard';
import { ErrorBreakdownTable, ToolLatencyChart } from './BreakdownCharts';
import { LatencyChart, TokenCostChart, TrafficChart, TtftChart, toChartRows, type ChartRow } from './TimeseriesCharts';
import { useMonitoringAlerts, useMonitoringSlo, useMonitoringTimeseries } from './hooks';
import type { MonitoringKpiFields } from './types';
import type { UseQueryResult } from '@tanstack/react-query';

interface MonitoringTabProps {
  hours: number;
  summaryQuery: UseQueryResult<ObservabilitySummary>;
  onDrilldown: (fromEpoch: number, toEpoch: number) => void;
}

/** Tab "Giám sát": banner cảnh báo → thẻ KPI → SLO / error budget → 6 biểu đồ (TASK-43). */
export const MonitoringTab: React.FC<MonitoringTabProps> = ({ hours, summaryQuery, onDrilldown }) => {
  const ts = useMonitoringTimeseries(hours);
  const slo = useMonitoringSlo();
  const alerts = useMonitoringAlerts();
  const rows = useMemo(() => toChartRows(ts.data), [ts.data]);

  const tsError = ts.isError ? `Không tải được chuỗi thời gian: ${getErrorMessage(ts.error)}` : null;
  const summaryError = summaryQuery.isError ? `Không tải được tổng hợp: ${getErrorMessage(summaryQuery.error)}` : null;
  const handleDrill = (row: ChartRow) => onDrilldown(row.from_epoch, row.to_epoch);
  const summary = summaryQuery.data;
  const kpis = summary?.kpis as (ObservabilitySummary['kpis'] & MonitoringKpiFields) | undefined;
  const storeEmpty = !summaryQuery.isLoading && !ts.isLoading && summary?.kpis.total_requests === 0 && (slo.data?.requests ?? 0) === 0;

  const chartProps = {
    rows,
    data: ts.data,
    loading: ts.isLoading,
    error: tsError,
    onRetry: () => void ts.refetch(),
  };

  return (
    <div className="space-y-4">
      <AlertBanner
        alerts={alerts.data?.alerts}
        loading={alerts.isLoading}
        error={alerts.isError}
        updatedAt={alerts.dataUpdatedAt}
      />

      {storeEmpty && (
        <div className="flex items-start gap-3 rounded-xl border border-dashed border-border bg-card px-4 py-3 text-sm text-muted-foreground">
          <Inbox className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
          <div>
            <p className="font-medium text-foreground">Chưa có trace nào của Trợ lý Lavi</p>
            <p className="text-xs">
              Kho trace đang trống trong khoảng này. Khi nông dân bắt đầu hỏi, biểu đồ và cảnh báo sẽ tự cập nhật mỗi 60 giây.
            </p>
          </div>
        </div>
      )}

      <MonitoringKpis summary={summary} />
      <SloBudgetCard slo={slo.data} loading={slo.isLoading} error={slo.isError} />

      <div className="grid gap-4 lg:grid-cols-2">
        <TrafficChart {...chartProps} onDrilldown={handleDrill} />
        <LatencyChart {...chartProps} onDrilldown={handleDrill} />
        <TtftChart {...chartProps} onDrilldown={handleDrill} />
        <TokenCostChart {...chartProps} />
        <ToolLatencyChart
          items={summary?.tool_latency}
          loading={summaryQuery.isLoading}
          error={summaryError}
          onRetry={() => void summaryQuery.refetch()}
        />
        <ErrorBreakdownTable
          items={summary?.error_breakdown}
          loading={summaryQuery.isLoading}
          error={summaryError}
          onRetry={() => void summaryQuery.refetch()}
          totalRequests={kpis?.total_requests ?? 0}
        />
      </div>
    </div>
  );
};

export default MonitoringTab;
