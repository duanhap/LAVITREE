import React from 'react';
import { GLOSSARY } from '@/features/admin/glossary/glossary';
import { InfoHint } from '@/components/common/InfoHint';
import { Activity, Clock, Coins, Database, Gauge, ShieldAlert, ShieldCheck, Timer } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import type { ObservabilitySummary } from '@/features/admin/observability/types';
import type { MonitoringKpiFields } from './types';
import { formatPct, formatUsd } from '@/components/charts';
import { costPerRequest, formatMs, formatPricingLine, WINDOW_PRESETS } from './monitoringUtils';

export interface KpiTileProps {
  label: string;
  icon: React.ElementType;
  value: React.ReactNode;
  sub?: React.ReactNode;
  tone?: 'default' | 'bad' | 'good';
  title?: string;
  /** Giải thích bằng lời thường, hiện qua nút "i" cạnh tên chỉ số. */
  hint?: React.ReactNode;
}

export const KpiTile: React.FC<KpiTileProps> = ({ label, icon: Icon, value, sub, tone = 'default', title, hint }) => (
  <Card className="border-border bg-card">
    <CardContent className="space-y-1 p-3.5" title={title}>
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span className="flex items-center gap-1">
          {label}
          {hint && <InfoHint term={label} text={hint} />}
        </span>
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

const formatWindow = (hours: number | undefined) =>
  hours === undefined ? '—' : (WINDOW_PRESETS.find((p) => p.hours === hours)?.label ?? `${hours} giờ qua`);

type Kpis = ObservabilitySummary['kpis'] & MonitoringKpiFields;

/** Các số cần nhìn mỗi ngày. Số chỉ dùng khi tìm nguyên nhân nằm ở `TechnicalKpis`. */
export const MonitoringKpis: React.FC<MonitoringKpisProps> = ({ summary }) => {
  const k = (summary?.kpis ?? {}) as Kpis;
  const slo = summary?.slo;
  const total = summary?.kpis.total_requests ?? 0;
  const pricingLine = formatPricingLine(summary?.pricing);
  const errorRate = k.error_rate_pct ?? null;
  const ttftBad = (k.ttft_p50_ms ?? 0) > (slo?.target_latency_ms ?? Infinity);

  return (
    <div role="group" aria-label="Chỉ số chính" className="grid grid-cols-2 gap-3 lg:grid-cols-5 [&>*:last-child]:col-span-2 lg:[&>*:last-child]:col-span-1">
      <KpiTile label="Lượt hỏi" hint={GLOSSARY.request} icon={Activity} value={summary ? total.toLocaleString('vi-VN') : '—'} sub={formatWindow(summary?.window_hours)} />
      <KpiTile
        label="Trả lời được"
        icon={ShieldCheck}
        value={formatPct(errorRate === null ? null : 100 - errorRate)}
        tone={errorRate === null ? 'default' : errorRate > 2 ? 'bad' : 'good'}
        sub={`${summary?.kpis.error_count ?? 0} lượt lỗi · ${summary?.kpis.offline_fallback_count ?? 0} lượt dùng câu soạn sẵn`}
        hint={`Lượt Lavi trả lời bằng Gemini, không có mã lỗi. ${GLOSSARY.offline} Số này không nói câu trả lời đúng hay sai: xem phần Chất lượng câu trả lời.`}
      />
      <KpiTile
        label="Chờ chữ đầu tiên"
        icon={Timer}
        value={formatMs(k.ttft_p50_ms)}
        tone={ttftBad ? 'bad' : 'default'}
        sub={`P95 ${formatMs(k.ttft_p95_ms)} · mục tiêu ${formatMs(slo?.target_latency_ms)}`}
        hint={`${GLOSSARY.ttft} Số lớn là P50, một nửa số lượt nhanh hơn mức này. Chỉ tính lượt gọi Gemini thật.`}
      />
      <KpiTile
        label="Lượt chặn an toàn"
        icon={ShieldAlert}
        value={summary ? summary.kpis.phi_block_count.toLocaleString('vi-VN') : '—'}
        sub="chưa đủ cách ly, thuốc cấm"
        hint={`${GLOSSARY.phi} Tính cả lượt chặn thuốc cấm và câu hỏi dụ Lavi làm sai.`}
      />
      <KpiTile
        label="Chi phí ước tính"
        hint={GLOSSARY.cost}
        icon={Coins}
        value={k.cost_configured ? formatUsd(k.est_cost_usd) : <span className="text-sm font-medium text-muted-foreground">Chưa cấu hình đơn giá</span>}
        sub={
          k.cost_configured ? (
            <>
              <span className="block">Mỗi câu hỏi ≈ {formatUsd(costPerRequest(k.est_cost_usd, total))}</span>
              {pricingLine && (
                <span className="block">
                  {summary?.active_model}: {pricingLine}
                </span>
              )}
            </>
          ) : (
            'chưa cài bảng giá Gemini'
          )
        }
      />
    </div>
  );
};

/** Số kỹ thuật, chỉ cần khi đang tìm nguyên nhân chậm hoặc lỗi. */
export const TechnicalKpis: React.FC<MonitoringKpisProps> = ({ summary }) => {
  const k = (summary?.kpis ?? {}) as Kpis;
  const slo = summary?.slo;
  const success = slo?.current_success_rate_pct ?? null;

  return (
    <div role="group" aria-label="Chỉ số kỹ thuật" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <KpiTile
        label="Nhanh và không lỗi"
        icon={Gauge}
        value={formatPct(success)}
        tone={success === null ? 'default' : slo?.within_slo ? 'good' : 'bad'}
        sub={slo ? `mục tiêu ${formatPct(slo.target_success_rate_pct)}` : undefined}
        hint={`Lượt không lỗi VÀ chữ đầu tiên hiện trong ${formatMs(slo?.target_latency_ms)}. Số thấp thường là do chậm, không phải trả lời sai.`}
      />
      <KpiTile
        label="Trả lời xong (P95)"
        icon={Clock}
        value={formatMs(k.p95_latency_ms)}
        sub={`P50 ${formatMs(k.p50_latency_ms)} · P99 ${formatMs(k.p99_latency_ms)}`}
        hint={`${GLOSSARY.latencyPercentiles} Riêng các lượt thật sự gọi Gemini: P95 ${formatMs(k.p95_latency_ms_llm_only)}.`}
      />
      <KpiTile
        label="Trúng cache"
        icon={Database}
        value={formatPct(k.cache_hit_rate_pct)}
        sub={`Đồng bộ stream ${formatPct(k.stream_final_sync_rate_pct)}`}
        hint={`${GLOSSARY.cache} Đồng bộ stream: % lượt mà chữ hiện dần khớp với câu trả lời cuối.`}
      />
    </div>
  );
};

export default MonitoringKpis;
