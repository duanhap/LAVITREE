import React from 'react';
import { Activity, Clock, Coins, Database, ShieldCheck, Timer, TriangleAlert, WifiOff } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import type { ObservabilitySummary } from '@/features/admin/observability/types';
import type { MonitoringKpiFields } from './types';
import { formatPct, formatUsd } from '@/components/charts';
import { formatMs } from './monitoringUtils';

export interface KpiTileProps {
  label: string;
  icon: React.ElementType;
  value: React.ReactNode;
  sub?: React.ReactNode;
  tone?: 'default' | 'bad' | 'good';
  title?: string;
}

export const KpiTile: React.FC<KpiTileProps> = ({ label, icon: Icon, value, sub, tone = 'default', title }) => (
  <Card className="border-border bg-card">
    <CardContent className="space-y-1 p-3.5" title={title}>
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>{label}</span>
        <Icon className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
      </div>
      <div
        className={cn(
          'text-xl font-bold tabular-nums',
          tone === 'bad' ? 'text-destructive' : tone === 'good' ? 'text-status-ok' : 'text-foreground',
        )}
      >
        {value}
      </div>
      {sub && <div className="text-[11px] text-muted-foreground tabular-nums [overflow-wrap:anywhere]">{sub}</div>}
    </CardContent>
  </Card>
);

interface MonitoringKpisProps {
  summary: ObservabilitySummary | undefined;
}

/** Hàng thẻ KPI của tab Giám sát (dùng lại khung Card của trang cũ). */
export const MonitoringKpis: React.FC<MonitoringKpisProps> = ({ summary }) => {
  const k = (summary?.kpis ?? {}) as ObservabilitySummary['kpis'] & MonitoringKpiFields;
  const slo = summary?.slo;
  const total = summary?.kpis.total_requests ?? 0;
  const success = slo?.current_success_rate_pct ?? null;
  const p95Bad = (k.p95_latency_ms ?? 0) > (slo?.target_latency_ms ?? Infinity);

  return (
    <div role="group" aria-label="Chỉ số chính" className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <KpiTile label="Request" icon={Activity} value={summary ? total.toLocaleString('vi-VN') : '—'} sub={`${summary?.window_hours ?? '—'} giờ qua`} />
      <KpiTile
        label="Tỷ lệ thành công"
        icon={ShieldCheck}
        value={formatPct(success)}
        tone={success === null ? 'default' : slo?.within_slo ? 'good' : 'bad'}
        sub={slo ? `SLO ${formatPct(slo.target_success_rate_pct)}` : undefined}
        title="Request tốt = không lỗi VÀ độ trễ ≤ ngưỡng SLO"
      />
      <KpiTile
        label="P50 / P95 / P99"
        icon={Clock}
        value={<span className={p95Bad ? 'text-destructive' : undefined}>{formatMs(k.p95_latency_ms)}</span>}
        sub={`P50 ${formatMs(k.p50_latency_ms)} · P99 ${formatMs(k.p99_latency_ms)}`}
        title={`P95 chỉ trace qua Gemini (loại cache/offline): ${formatMs(k.p95_latency_ms_llm_only)}`}
      />
      <KpiTile
        label="TTFT P50 / P95"
        icon={Timer}
        value={formatMs(k.ttft_p50_ms)}
        sub={`P95 ${formatMs(k.ttft_p95_ms)} · không tính cache/offline`}
        title="Thời gian tới chữ đầu tiên, chỉ tính trace đi qua Gemini thật (loại cache hit và offline)"
      />
      <KpiTile
        label="Tỷ lệ lỗi"
        icon={TriangleAlert}
        value={formatPct(k.error_rate_pct)}
        tone={(k.error_rate_pct ?? 0) > 2 ? 'bad' : 'default'}
        sub={`${summary?.kpis.error_count ?? 0} lượt có mã lỗi`}
      />
      <KpiTile
        label="Tỷ lệ offline"
        icon={WifiOff}
        value={formatPct(k.offline_rate_pct)}
        tone={(k.offline_rate_pct ?? 0) > 20 ? 'bad' : 'default'}
        sub={`${summary?.kpis.offline_fallback_count ?? 0} lượt dự phòng`}
      />
      <KpiTile
        label="Trúng cache"
        icon={Database}
        value={formatPct(k.cache_hit_rate_pct)}
        sub={`Đồng bộ stream ${formatPct(k.stream_final_sync_rate_pct)}`}
        title="Trúng cache: trên các trace có ghi cờ cache (trace cũ trước TASK-43 bị bỏ qua). Đồng bộ stream: tỷ lệ trace stream khớp bản cuối."
      />
      <KpiTile
        label="Chi phí ước tính"
        icon={Coins}
        value={k.cost_configured ? formatUsd(k.est_cost_usd) : <span className="text-sm font-medium text-muted-foreground">Chưa cấu hình đơn giá</span>}
        sub={k.cost_configured ? 'theo đơn giá trong env, token thinking tính giá output' : 'đặt GEMINI_PRICE_*_PER_1M_USD'}
      />
    </div>
  );
};

export default MonitoringKpis;
