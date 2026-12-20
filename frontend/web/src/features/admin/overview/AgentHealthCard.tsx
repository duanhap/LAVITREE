import React from 'react';
import { GLOSSARY } from '@/features/admin/glossary/glossary';
import { InfoHint } from '@/components/common/InfoHint';
import { Link } from 'react-router-dom';
import { Bot, ChevronRight, CircleAlert, CircleCheck, WifiOff } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { formatCount, formatPct } from '@/components/charts';
import { cn } from '@/lib/utils';
import { isAgentDown } from '@/features/admin/monitoring/alertUtils';
import { useAgentHealth } from './hooks';

function formatLatency(ms: number | null | undefined): string {
  if (ms == null) return '—';
  return ms >= 1000 ? `${(ms / 1000).toFixed(1).replace('.', ',')} s` : `${Math.round(ms)} ms`;
}

/**
 * Thẻ "Sức khỏe Agent (24 giờ)": gọi API sẵn có /agent/observability/summary?hours=24.
 * Agent tắt hoặc lỗi thì thẻ báo gọn, không làm hỏng cả trang. Chi tiết P50/P95/P99, SLO ở TASK-43.
 */
export const AgentHealthCard: React.FC = () => {
  const { data, isLoading, isError, error } = useAgentHealth();
  const k = data?.kpis;
  const slo = data?.slo;

  return (
    <Link to="/admin/traces" className="group block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Card className="h-full border-border transition-colors group-hover:border-primary/40">
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <Bot className="h-4 w-4 text-primary" aria-hidden="true" /> Sức khỏe Agent (24 giờ)
          </CardTitle>
          <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        </CardHeader>
        <CardContent className="pt-0">
          {isLoading ? (
            <div className="grid grid-cols-3 gap-3">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-12" />
              ))}
            </div>
          ) : isAgentDown(error) ? (
            <div role="alert" className="flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-3 text-sm font-semibold text-destructive">
              <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
              Lavi không trả lời, nông dân đang không chat được
            </div>
          ) : isError || !k ? (
            <div role="status" className="flex items-center gap-2 rounded-lg border border-dashed border-border px-3 py-3 text-sm text-muted-foreground">
              <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
              Không lấy được số liệu agent
            </div>
          ) : (
            <>
              <dl className="grid grid-cols-3 gap-3">
                <div>
                  <dt className="text-xs text-muted-foreground">Yêu cầu</dt>
                  <dd className="text-xl font-bold tabular-nums text-foreground">{formatCount(k.total_requests)}</dd>
                </div>
                <div>
                  <dt className="flex items-center gap-1 text-xs text-muted-foreground">P95 <InfoHint term="P95" text={GLOSSARY.p95} /></dt>
                  <dd className="text-xl font-bold tabular-nums text-foreground">{formatLatency(k.p95_latency_ms)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Thành công</dt>
                  <dd className="text-xl font-bold tabular-nums text-foreground">{formatPct(slo?.current_success_rate_pct)}</dd>
                </div>
              </dl>
              {slo && (
                <p
                  className={cn(
                    'mt-3 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium',
                    slo.within_slo ? 'bg-status-ok-bg text-status-ok' : 'bg-status-confusion-bg text-status-confusion'
                  )}
                >
                  {slo.within_slo ? <CircleCheck className="h-3.5 w-3.5" /> : <CircleAlert className="h-3.5 w-3.5" />}
                  {slo.within_slo ? 'Đạt SLO' : 'Chưa đạt SLO'} · mục tiêu {formatPct(slo.target_success_rate_pct)} thấy chữ đầu trong{' '}
                  {formatLatency(slo.target_latency_ms)}
                </p>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </Link>
  );
};
