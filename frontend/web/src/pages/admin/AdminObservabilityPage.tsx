import React, { useCallback, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useIsFetching, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Bot, FileCode2, Gauge, Leaf, ListTree, RefreshCw } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import TraceListTab, { isTraceFilter } from '@/features/admin/observability/TraceListTab';
import type { PromptsResponse, TraceFilterMode } from '@/features/admin/observability/types';
import MonitoringTab from '@/features/admin/monitoring/MonitoringTab';
import { useMonitoringAlerts, useObservabilitySummary } from '@/features/admin/monitoring/hooks';
import { highestSeverity } from '@/features/admin/monitoring/alertUtils';
import { WINDOW_PRESETS, formatMs, normalizeWindowHours } from '@/features/admin/monitoring/monitoringUtils';
import VisionTab from '@/features/admin/vision/VisionTab';
import { VISION_QUERY_KEY, useVisionAlertsLight } from '@/features/admin/vision/hooks';
import type { AlertSeverity } from '@/features/admin/monitoring/types';

/** Phiên bản prompt mới nhất lên đầu; so theo số để v1.10 đứng trên v1.9. */
const newestFirst = (a: string, b: string) => b.localeCompare(a, undefined, { numeric: true });

type PageTab = 'monitor' | 'traces' | 'prompts';
type AiService = 'agent' | 'vision';

function parseService(value: string | null): AiService {
  return value === 'vision' ? 'vision' : 'agent';
}

const BADGE_BG: Record<AlertSeverity, string> = { critical: 'bg-destructive', warning: 'bg-status-confusion', info: 'bg-info' };

const AlertCountBadge: React.FC<{ count: number; severity: AlertSeverity | null }> = ({ count, severity }) =>
  count > 0 ? (
    <span
      className={`inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold leading-none text-white ${BADGE_BG[severity ?? 'info']}`}
      aria-label={`${count} cảnh báo đang bật`}
    >
      {count}
    </span>
  ) : null;

function parseTab(value: string | null): PageTab {
  return value === 'traces' || value === 'prompts' ? value : 'monitor';
}

function parseEpoch(value: string | null): number | null {
  if (!value) return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * /admin/traces, trang "Quan sát AI" (TASK-11, TASK-43, TASK-44). Hai nhóm: Trợ lý AI (agent) và Nhận diện ảnh (vision).
 * Trạng thái nằm trên query string để chia sẻ link và để link của cảnh báo / bấm biểu đồ mở đúng chỗ:
 * `?service=agent|vision&tab=monitor|traces|prompts&hours=24&filter=slow&from_epoch=..&to_epoch=..`.
 */
export const AdminObservabilityPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const service = parseService(searchParams.get('service'));
  const tab = parseTab(searchParams.get('tab'));
  const hours = normalizeWindowHours(searchParams.get('hours'));
  const rawFilter = searchParams.get('filter');
  const filterMode: TraceFilterMode = isTraceFilter(rawFilter) ? rawFilter : 'all';
  const fromEpoch = parseEpoch(searchParams.get('from_epoch'));
  const toEpoch = parseEpoch(searchParams.get('to_epoch'));
  const [traceTotal, setTraceTotal] = useState<number | null>(null);

  const updateParams = useCallback(
    (patch: Record<string, string | null>) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(patch)) {
            if (v === null || v === '') next.delete(k);
            else next.set(k, v);
          }
          return next;
        },
        { replace: false },
      );
    },
    [setSearchParams],
  );

  const isAgent = service === 'agent';
  const summaryQuery = useObservabilitySummary(hours, isAgent);
  const alertsQuery = useMonitoringAlerts();
  const visionAlertsQuery = useVisionAlertsLight();
  const promptsQuery = useQuery({
    queryKey: ['agent-observability', 'prompts'],
    queryFn: async () => (await apiClient.get<PromptsResponse>('/agent/observability/prompts')).data,
    staleTime: 5 * 60_000,
    enabled: isAgent,
  });
  const summary = summaryQuery.data;
  const isFetching = useIsFetching({ queryKey: [isAgent ? 'agent-observability' : VISION_QUERY_KEY] }) > 0;

  const handleRefresh = () => void queryClient.invalidateQueries({ queryKey: [isAgent ? 'agent-observability' : VISION_QUERY_KEY] });

  const switchService = (next: AiService) =>
    updateParams({ service: next === 'agent' ? null : next, tab: null, filter: null, from_epoch: null, to_epoch: null });

  const handleDrilldown = (from: number, to: number) =>
    updateParams({ tab: 'traces', from_epoch: String(Math.floor(from)), to_epoch: String(Math.ceil(to)), filter: null });

  const tabs: Array<{ id: PageTab; label: string; icon: React.ElementType }> = [
    { id: 'monitor', label: 'Giám sát', icon: Gauge },
    { id: 'traces', label: `Danh sách trace${traceTotal !== null && tab === 'traces' ? ` (${traceTotal.toLocaleString('vi-VN')})` : ''}`, icon: ListTree },
    { id: 'prompts', label: `Phiên bản Prompt (${promptsQuery.data?.versions.length ?? 0})`, icon: FileCode2 },
  ];

  const alertCount = alertsQuery.data?.alerts.length ?? 0;
  const alertSeverity = highestSeverity(alertsQuery.data?.alerts);
  const visionAlertCount = visionAlertsQuery.data?.alerts.length ?? 0;
  const visionSeverity = highestSeverity(visionAlertsQuery.data?.alerts);
  const visionModel = visionAlertsQuery.data?.health.model_version ?? '—';
  const services: Array<{ id: AiService; label: string; icon: React.ElementType; count: number; severity: AlertSeverity | null }> = [
    { id: 'agent', label: 'Trợ lý AI', icon: Bot, count: alertCount, severity: alertSeverity },
    { id: 'vision', label: 'Nhận diện ảnh', icon: Leaf, count: visionAlertCount, severity: visionSeverity },
  ];
  const description = `Agent có khỏe không, chậm hay lỗi từ lúc nào, chậm ở đâu và tốn bao nhiêu. Prompt ${
    summary?.active_prompt_version ?? '—'
  } · ${summary?.active_model ?? '—'}`;

  // grid-cols-1 = minmax(0,1fr): nội dung rộng (dòng truncate, bảng) không đẩy khung admin tràn ngang trên mobile.
  return (
    <div className="container mx-auto grid max-w-7xl grid-cols-1 gap-3 px-4 py-4 md:py-5">
      {/* Header gọn: tiêu đề + prompt/model 1 dòng, bộ chọn khoảng thời gian bên phải */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-foreground">
            <Activity className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
            Sức khỏe AI
          </h1>
          {isAgent ? (
            <p className="truncate text-xs text-muted-foreground" title={description}>
              Trợ lý AI Lavi · Prompt{' '}
              <span className="font-mono font-semibold text-foreground">{summary?.active_prompt_version ?? '—'}</span> ·{' '}
              {summary?.active_model ?? '—'}
            </p>
          ) : (
            <p className="truncate text-xs text-muted-foreground">
              Nhận diện bệnh qua ảnh lá · ConvNeXt-Tiny · model <span className="font-mono font-semibold text-foreground">{visionModel}</span>
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5" role="group" aria-label="Dịch vụ AI">
            {services.map((sv) => {
              const Icon = sv.icon;
              return (
                <button
                  key={sv.id}
                  type="button"
                  onClick={() => switchService(sv.id)}
                  aria-pressed={service === sv.id}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    service === sv.id ? 'bg-card text-primary shadow-2xs' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  {sv.label}
                  <AlertCountBadge count={sv.count} severity={sv.severity} />
                </button>
              );
            })}
          </div>
          <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5" role="group" aria-label="Khoảng thời gian">
            {WINDOW_PRESETS.map((opt) => (
              <button
                key={opt.hours}
                type="button"
                onClick={() => updateParams({ hours: String(opt.hours) })}
                aria-pressed={hours === opt.hours}
                title={opt.label}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                  hours === opt.hours ? 'bg-card text-primary shadow-2xs' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {opt.short}
              </button>
            ))}
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={handleRefresh}
            disabled={isFetching}
            className="h-8 gap-1.5 text-xs"
            title="Tự làm mới mỗi 60 giây khi tab đang mở"
            aria-label="Làm mới"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span className="hidden sm:inline">Làm mới</span>
          </Button>
        </div>
      </div>

      {/* Tabs (chỉ nhóm Trợ lý AI); min-w-0 để danh sách tab cuộn ngang thay vì đẩy trang tràn trên mobile */}
      {isAgent && (
      <div className="flex min-w-0 items-center justify-between gap-2 border-b border-border">
        <div className="-mb-px flex min-w-0 overflow-x-auto" role="tablist" aria-label="Chế độ xem">
          {tabs.map((t) => {
            const Icon = t.icon;
            const showBadge = t.id === 'monitor' && alertCount > 0;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => updateParams({ tab: t.id === 'monitor' ? null : t.id })}
                className={`inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  tab === t.id
                    ? 'border-primary text-primary'
                    : 'border-transparent text-muted-foreground hover:text-foreground'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t.label}</span>
                {showBadge && <AlertCountBadge count={alertCount} severity={alertSeverity} />}
              </button>
            );
          })}
        </div>
        {tab === 'monitor' && (
          <span className="hidden shrink-0 text-[11px] text-muted-foreground md:inline">Tự làm mới mỗi 60 giây</span>
        )}
      </div>
      )}

      {!isAgent && <VisionTab hours={hours} />}

      {isAgent && tab === 'monitor' && <MonitoringTab hours={hours} summaryQuery={summaryQuery} onDrilldown={handleDrilldown} />}

      {isAgent && tab === 'traces' && (
        <TraceListTab
          filterMode={filterMode}
          fromEpoch={fromEpoch}
          toEpoch={toEpoch}
          slowThresholdMs={summary?.slo.target_latency_ms ?? 3000}
          prompts={promptsQuery.data}
          onFilterChange={(f) => updateParams({ filter: f === 'all' ? null : f })}
          onRangeChange={(from, to) =>
            updateParams({ from_epoch: from === null ? null : String(from), to_epoch: to === null ? null : String(to) })
          }
          onTotalChange={setTraceTotal}
        />
      )}

      {isAgent && tab === 'prompts' && (
        <div className="space-y-4">
          {summary && summary.by_prompt_version.length > 0 && (
            <Card className="border-border bg-card">
              <CardContent className="space-y-2 p-4">
                <div className="text-sm font-bold text-foreground">So sánh hiệu năng theo phiên bản Prompt ({hours}h qua)</div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="border-b border-border bg-muted/50 text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2">Phiên bản</th>
                        <th className="px-3 py-2 text-right">Số lượt</th>
                        <th className="px-3 py-2 text-right">p50</th>
                        <th className="px-3 py-2 text-right">p95</th>
                        <th className="px-3 py-2 text-right">Tỷ lệ Offline</th>
                        <th className="px-3 py-2 text-right">Chặn PHI</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border font-mono">
                      {[...summary.by_prompt_version].sort((a, b) => newestFirst(a.prompt_version, b.prompt_version)).map((row) => (
                        <tr key={row.prompt_version}>
                          <td className="px-3 py-2 font-semibold text-primary">{row.prompt_version}</td>
                          <td className="px-3 py-2 text-right">{row.requests}</td>
                          <td className="px-3 py-2 text-right">{formatMs(row.p50_latency_ms)}</td>
                          <td className="px-3 py-2 text-right">{formatMs(row.p95_latency_ms)}</td>
                          <td className="px-3 py-2 text-right">{row.offline_rate_pct}%</td>
                          <td className="px-3 py-2 text-right">{row.phi_block_count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          )}

          <div className="space-y-3">
            {[...(promptsQuery.data?.versions || [])].sort((a, b) => newestFirst(a.version, b.version)).map((pv) => (
              <Card key={pv.version} className="border-border bg-card">
                <CardContent className="space-y-2 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-bold text-primary">{pv.version}</span>
                      <span className="text-sm font-semibold text-foreground">{pv.name}</span>
                      {pv.is_active && (
                        <Badge className="border-emerald-500/30 bg-emerald-500/15 text-[10px] text-emerald-700 dark:text-emerald-300">
                          Đang áp dụng
                        </Badge>
                      )}
                    </div>
                    <div className="font-mono text-[11px] text-muted-foreground">
                      SHA-256: {pv.sha256} • {pv.char_count} ký tự • temp={pv.temperature_default}
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground">{pv.description}</p>
                  {pv.content && (
                    <details className="text-xs">
                      <summary className="cursor-pointer font-medium text-primary hover:underline">Xem toàn văn System Prompt (chỉ đọc)</summary>
                      <pre className="mt-2 max-h-80 overflow-y-auto whitespace-pre-wrap rounded-xl border border-border bg-muted/40 p-3 font-mono text-[11px] leading-relaxed text-foreground">
                        {pv.content}
                      </pre>
                    </details>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminObservabilityPage;
