import React, { useMemo } from 'react';
import { ChevronDown, Inbox } from 'lucide-react';
import { getErrorMessage } from '@/lib/api-client';
import type { ObservabilitySummary } from '@/features/admin/observability/types';
import AlertBanner from './AlertBanner';
import MonitoringKpis, { TechnicalKpis } from './MonitoringKpis';
import QualityCard from './QualityCard';
import HealthLine from './HealthLine';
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

/** Tab "Giám sát": cảnh báo → câu kết luận → số cần xem → chất lượng → 4 biểu đồ tìm lỗi → phần kỹ thuật gập lại. */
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
        alerts={alerts.alerts}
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

      {summary && <HealthLine summary={summary} />}
      <MonitoringKpis summary={summary} />
      {summary && (
        <div id="chart-quality">
          <QualityCard quality={summary.quality} />
        </div>
      )}

      {/* 4 biểu đồ để tìm lỗi: có lỗi lúc nào → lỗi gì → chậm lúc nào → công cụ nào hỏng */}
      <div className="grid gap-4 lg:grid-cols-2">
        <TrafficChart {...chartProps} onDrilldown={handleDrill} />
        <div id="chart-errors">
          <ErrorBreakdownTable
            items={summary?.error_breakdown}
            loading={summaryQuery.isLoading}
            error={summaryError}
            onRetry={() => void summaryQuery.refetch()}
            totalRequests={kpis?.total_requests ?? 0}
          />
        </div>
        <div id="chart-ttft">
          <TtftChart {...chartProps} onDrilldown={handleDrill} />
        </div>
        <div id="chart-tools">
          <ToolLatencyChart
            items={summary?.tool_latency}
            loading={summaryQuery.isLoading}
            error={summaryError}
            onRetry={() => void summaryQuery.refetch()}
          />
        </div>
      </div>

      <details className="group rounded-xl border border-border bg-card">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2.5 text-sm font-medium text-foreground [&::-webkit-details-marker]:hidden">
          <span>
            Chỉ số kỹ thuật
            <span className="ml-2 text-xs font-normal text-muted-foreground">SLO, độ trễ chi tiết, token</span>
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>
        <div className="space-y-4 border-t border-border p-4">
          <TechnicalKpis summary={summary} />
          <SloBudgetCard slo={slo.data} loading={slo.isLoading} error={slo.isError} />
          <div className="grid gap-4 lg:grid-cols-2">
            <LatencyChart {...chartProps} onDrilldown={handleDrill} />
            <TokenCostChart {...chartProps} />
          </div>
        </div>
      </details>
    </div>
  );
};

export default MonitoringTab;
