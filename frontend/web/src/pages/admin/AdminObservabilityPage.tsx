import React, { useCallback, useEffect, useState } from 'react';
import apiClient, { getErrorMessage } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import {
  Activity,
  RefreshCw,
  Search,
  Clock,
  ShieldAlert,
  ShieldCheck,
  WifiOff,
  Cpu,
  FileCode2,
  Eye,
  Wrench,
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  TraceStatusBadge,
  TraceWaterfallModal,
} from '@/features/admin/observability/TraceWaterfallModal';
import type {
  ObservabilitySummary,
  PromptsResponse,
  TraceDetail,
  TraceFilterMode,
  TraceListResponse,
} from '@/features/admin/observability/types';

const WINDOW_OPTIONS = [
  { label: '24 giờ qua', hours: 24 },
  { label: '7 ngày qua', hours: 168 },
  { label: '30 ngày qua', hours: 720 },
];

const FILTER_OPTIONS: Array<{ value: TraceFilterMode; label: string }> = [
  { value: 'all', label: 'Tất cả' },
  { value: 'phi', label: 'Chặn PHI' },
  { value: 'offline', label: 'Offline IPM' },
  { value: 'slow', label: 'Chậm (> 4.5s)' },
  { value: 'error', label: 'Sự cố / Lỗi' },
];

function formatLatency(val?: number | null): string {
  if (val === null || val === undefined) return '—';
  if (val >= 1000) return `${(val / 1000).toFixed(2)}s`;
  return `${Math.round(val)}ms`;
}

export const AdminObservabilityPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'traces' | 'prompts'>('traces');
  const [windowHours, setWindowHours] = useState<number>(24);
  const [filterMode, setFilterMode] = useState<TraceFilterMode>('all');
  const [promptFilter, setPromptFilter] = useState<string>('');
  const [searchInput, setSearchInput] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const pageSize = 15;

  const [summary, setSummary] = useState<ObservabilitySummary | null>(null);
  const [traceList, setTraceList] = useState<TraceListResponse | null>(null);
  const [promptsData, setPromptsData] = useState<PromptsResponse | null>(null);
  const [loadingSummary, setLoadingSummary] = useState<boolean>(true);
  const [loadingTraces, setLoadingTraces] = useState<boolean>(true);

  const [selectedTraceId, setSelectedTraceId] = useState<string | null>(null);
  const [selectedTrace, setSelectedTrace] = useState<TraceDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState<boolean>(false);

  const fetchSummaryAndPrompts = useCallback(async () => {
    setLoadingSummary(true);
    try {
      const [sumRes, promptRes] = await Promise.all([
        apiClient.get<ObservabilitySummary>('/agent/observability/summary', {
          params: { hours: windowHours },
        }),
        apiClient.get<PromptsResponse>('/agent/observability/prompts'),
      ]);
      setSummary(sumRes.data);
      setPromptsData(promptRes.data);
    } catch (err: unknown) {
      toast.error('Không thể tải thống kê quan sát AI: ' + getErrorMessage(err));
    } finally {
      setLoadingSummary(false);
    }
  }, [windowHours]);

  const fetchTraces = useCallback(async () => {
    setLoadingTraces(true);
    try {
      const res = await apiClient.get<TraceListResponse>('/agent/traces', {
        params: {
          page,
          page_size: pageSize,
          filter: filterMode,
          prompt_version: promptFilter || undefined,
          search: searchQuery || undefined,
        },
      });
      setTraceList(res.data);
    } catch (err: unknown) {
      toast.error('Không thể tải danh sách Agent Traces: ' + getErrorMessage(err));
    } finally {
      setLoadingTraces(false);
    }
  }, [page, filterMode, promptFilter, searchQuery]);

  useEffect(() => {
    fetchSummaryAndPrompts();
  }, [fetchSummaryAndPrompts]);

  useEffect(() => {
    fetchTraces();
  }, [fetchTraces]);

  const handleOpenTrace = async (traceId: string) => {
    setSelectedTraceId(traceId);
    setSelectedTrace(null);
    setLoadingDetail(true);
    try {
      const res = await apiClient.get<TraceDetail>(`/agent/trace/${encodeURIComponent(traceId)}`);
      setSelectedTrace(res.data);
    } catch (err: unknown) {
      toast.error('Không thể tải chi tiết trace: ' + getErrorMessage(err));
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleRefreshAll = () => {
    fetchSummaryAndPrompts();
    fetchTraces();
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setSearchQuery(searchInput.trim());
  };

  const totalPages = traceList ? Math.max(1, Math.ceil(traceList.total / traceList.page_size)) : 1;

  return (
    <div className="container mx-auto px-4 py-6 md:py-8 max-w-6xl space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-border pb-4">
        <div>
          <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-secondary text-primary text-xs font-semibold mb-1">
            <Activity className="w-3.5 h-3.5" />
            <span>LLMOps & Agent Observability</span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Quan sát Trợ lý AI Lavi (Agent Traces)
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">
            Theo dõi chỉ số SLO, độ trễ từng pha ReAct (Waterfall Chart), điểm truy xuất RAG và phiên bản Prompt.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <select
            value={windowHours}
            onChange={(e) => setWindowHours(Number(e.target.value))}
            className="h-9 rounded-md border border-input bg-background px-3 py-1 text-xs shadow-xs focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-ring"
            aria-label="Khoảng thời gian thống kê"
          >
            {WINDOW_OPTIONS.map((opt) => (
              <option key={opt.hours} value={opt.hours}>
                {opt.label}
              </option>
            ))}
          </select>

          <Button
            variant="outline"
            size="sm"
            onClick={handleRefreshAll}
            disabled={loadingSummary || loadingTraces}
            className="h-9 text-xs gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingSummary || loadingTraces ? 'animate-spin' : ''}`} />
            <span>Làm mới</span>
          </Button>
        </div>
      </div>

      {/* 4 Thẻ chỉ số SLO & KPI */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="border-border bg-card">
          <CardContent className="p-4 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Tổng lượt hỏi & SLO</span>
              {summary?.slo.within_slo ? (
                <Badge variant="outline" className="bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 text-[10px] gap-1">
                  <ShieldCheck className="w-3 h-3" /> Đạt SLO
                </Badge>
              ) : (
                <Badge variant="outline" className="bg-destructive/10 text-destructive border-destructive/30 text-[10px] gap-1">
                  <AlertTriangle className="w-3 h-3" /> Vượt SLO
                </Badge>
              )}
            </div>
            <div className="text-2xl font-bold text-foreground tabular-nums">
              {summary ? summary.kpis.total_requests.toLocaleString('vi-VN') : '—'}
            </div>
            <div className="text-[11px] text-muted-foreground">
              {summary?.slo.current_success_rate_pct !== null && summary?.slo.current_success_rate_pct !== undefined
                ? `Đạt ngưỡng ≤ ${formatLatency(summary.slo.target_latency_ms)}: ${summary.slo.current_success_rate_pct}% (mục tiêu ${summary.slo.target_success_rate_pct}%)`
                : 'Chưa có lượt hỏi trong khoảng này'}
            </div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardContent className="p-4 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Độ trễ phản hồi (p50 / p95)</span>
              <Clock className="w-4 h-4 text-primary" />
            </div>
            <div className="text-2xl font-bold text-foreground tabular-nums">
              {formatLatency(summary?.kpis.p50_latency_ms)}
              <span className="text-sm font-medium text-muted-foreground ml-1.5">
                / {formatLatency(summary?.kpis.p95_latency_ms)}
              </span>
            </div>
            <div className="text-[11px] text-muted-foreground tabular-nums">
              TTFT TB: {formatLatency(summary?.kpis.avg_ttft_ms)} • Gọi tool: {summary?.kpis.tool_call_rate_pct ?? 0}%
            </div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardContent className="p-4 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Chốt chặn PHI & Hạ cấp</span>
              <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            </div>
            <div className="text-2xl font-bold text-foreground tabular-nums">
              {summary?.kpis.phi_block_count ?? 0}
              <span className="text-xs font-normal text-muted-foreground ml-1.5">lượt chặn PHI</span>
            </div>
            <div className="text-[11px] text-muted-foreground flex items-center gap-3 tabular-nums">
              <span className="inline-flex items-center gap-1">
                <WifiOff className="w-3 h-3" /> Offline: {summary?.kpis.offline_fallback_count ?? 0}
              </span>
              <span>Lỗi: {summary?.kpis.error_count ?? 0}</span>
            </div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardContent className="p-4 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Token & Cấu hình chạy</span>
              <Cpu className="w-4 h-4 text-primary" />
            </div>
            <div className="text-2xl font-bold text-foreground tabular-nums">
              {summary ? summary.kpis.total_tokens.toLocaleString('vi-VN') : '—'}
            </div>
            <div className="text-[11px] text-muted-foreground truncate" title={`${summary?.active_model || ''} · ${summary?.active_prompt_version || ''}`}>
              Prompt <span className="font-mono font-semibold text-foreground">{summary?.active_prompt_version || 'v1.0'}</span> • {summary?.active_model || '—'}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Thanh công cụ phổ biến & chuyển Tab */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="inline-flex rounded-lg border border-border bg-muted/40 p-1 self-start">
          <button
            type="button"
            onClick={() => setActiveTab('traces')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors inline-flex items-center gap-1.5 ${
              activeTab === 'traces'
                ? 'bg-card text-primary shadow-2xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>Danh sách Traces ({traceList?.total ?? 0})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('prompts')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors inline-flex items-center gap-1.5 ${
              activeTab === 'prompts'
                ? 'bg-card text-primary shadow-2xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <FileCode2 className="w-3.5 h-3.5" />
            <span>Phiên bản Prompt ({promptsData?.versions.length ?? 0})</span>
          </button>
        </div>

        {summary && summary.top_tools.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-muted-foreground inline-flex items-center gap-1">
              <Wrench className="w-3 h-3" /> Tool hay dùng:
            </span>
            {summary.top_tools.slice(0, 4).map((t) => (
              <Badge key={t.tool_name} variant="secondary" className="font-mono text-[10px]">
                {t.tool_name} ({t.count})
              </Badge>
            ))}
          </div>
        )}
      </div>

      {activeTab === 'traces' ? (
        <div className="space-y-4">
          {/* Bộ lọc */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 p-4 rounded-xl border border-border bg-card">
            <form onSubmit={handleSearchSubmit} className="md:col-span-5 flex gap-2">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input
                  placeholder="Tìm theo trace_id, nội dung câu hỏi, mã bệnh..."
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  className="pl-9 h-9 text-xs"
                />
              </div>
              <Button type="submit" variant="secondary" size="sm" className="h-9 text-xs">
                Tìm
              </Button>
            </form>

            <div className="md:col-span-5 flex flex-wrap items-center gap-1.5">
              {FILTER_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    setFilterMode(opt.value);
                    setPage(1);
                  }}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    filterMode === opt.value
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-background text-muted-foreground border-border hover:text-foreground'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="md:col-span-2">
              <select
                value={promptFilter}
                onChange={(e) => {
                  setPromptFilter(e.target.value);
                  setPage(1);
                }}
                className="w-full h-9 rounded-md border border-input bg-background px-2.5 py-1 text-xs shadow-xs"
                aria-label="Lọc theo phiên bản Prompt"
              >
                <option value="">Mọi Prompt</option>
                {(promptsData?.versions || []).map((v) => (
                  <option key={v.version} value={v.version}>
                    Prompt {v.version}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Bảng Traces */}
          <div className="rounded-xl border border-border bg-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead className="bg-muted/60 text-muted-foreground font-semibold border-b border-border">
                  <tr>
                    <th className="py-3 px-4">Thời điểm</th>
                    <th className="py-3 px-4">Câu hỏi & Mã Trace</th>
                    <th className="py-3 px-4">Công cụ gọi</th>
                    <th className="py-3 px-4 text-right">Độ trễ / Token</th>
                    <th className="py-3 px-4 text-center">Trạng thái</th>
                    <th className="py-3 px-4 text-right">Chi tiết</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {loadingTraces ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-muted-foreground">
                        <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-primary" />
                        <span>Đang tải danh sách vết thực thi...</span>
                      </td>
                    </tr>
                  ) : !traceList || traceList.items.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-muted-foreground">
                        Chưa có vết thực thi nào phù hợp với bộ lọc hiện tại. Hãy thử nhắn một câu với Trợ lý Lavi!
                      </td>
                    </tr>
                  ) : (
                    traceList.items.map((item) => (
                      <tr key={item.trace_id} className="hover:bg-muted/30 transition-colors">
                        <td className="py-3 px-4 whitespace-nowrap text-muted-foreground tabular-nums">
                          {new Date(item.timestamp).toLocaleString('vi-VN', {
                            day: '2-digit',
                            month: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                          })}
                        </td>
                        <td className="py-3 px-4 max-w-md space-y-0.5">
                          <div className="font-medium text-foreground line-clamp-2">
                            {item.query_preview || '—'}
                          </div>
                          <div className="flex items-center gap-2 text-[10px] text-muted-foreground font-mono flex-wrap">
                            <span>{item.trace_id}</span>
                            <span>•</span>
                            <span>{item.prompt_version}</span>
                            {item.disease_code && (
                              <>
                                <span>•</span>
                                <span className="text-primary">{item.disease_code}</span>
                              </>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          {item.tools_called.length > 0 ? (
                            <div className="flex flex-wrap gap-1 max-w-xs">
                              {item.tools_called.map((t) => (
                                <Badge key={t} variant="secondary" className="text-[10px] font-mono px-1.5 py-0">
                                  {t}
                                </Badge>
                              ))}
                            </div>
                          ) : (
                            <span className="text-muted-foreground/60">—</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap font-mono tabular-nums">
                          <div className={item.total_duration_ms > 4500 ? 'text-destructive font-semibold' : 'text-foreground font-semibold'}>
                            {formatLatency(item.total_duration_ms)}
                          </div>
                          <div className="text-[10px] text-muted-foreground">
                            {item.total_tokens !== null && item.total_tokens !== undefined
                              ? `${item.total_tokens.toLocaleString('vi-VN')} tok`
                              : '—'}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-center whitespace-nowrap">
                          <TraceStatusBadge
                            status={item.status}
                            isOffline={item.is_offline_fallback}
                            guardrail={item.guardrail_triggered}
                          />
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleOpenTrace(item.trace_id)}
                            className="h-8 text-xs gap-1 border-primary/30 text-primary hover:bg-primary/10"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Waterfall</span>
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Phân trang */}
            {traceList && traceList.total > pageSize && (
              <div className="flex items-center justify-between px-4 py-3 border-t border-border bg-muted/20 text-xs">
                <span className="text-muted-foreground">
                  Trang {page} / {totalPages} ({traceList.total} phiên)
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="h-7 px-2 text-xs gap-1"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" /> Trước
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="h-7 px-2 text-xs gap-1"
                  >
                    Sau <ChevronRight className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Tab Phiên bản Prompt */
        <div className="space-y-4">
          {summary && summary.by_prompt_version.length > 0 && (
            <Card className="border-border bg-card">
              <CardContent className="p-4 space-y-2">
                <div className="font-bold text-sm text-foreground">
                  So sánh hiệu năng theo phiên bản Prompt ({windowHours}h qua)
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead className="bg-muted/50 text-muted-foreground border-b border-border">
                      <tr>
                        <th className="py-2 px-3">Phiên bản</th>
                        <th className="py-2 px-3 text-right">Số lượt</th>
                        <th className="py-2 px-3 text-right">p50</th>
                        <th className="py-2 px-3 text-right">p95</th>
                        <th className="py-2 px-3 text-right">Tỷ lệ Offline</th>
                        <th className="py-2 px-3 text-right">Chặn PHI</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border font-mono">
                      {summary.by_prompt_version.map((row) => (
                        <tr key={row.prompt_version}>
                          <td className="py-2 px-3 font-semibold text-primary">{row.prompt_version}</td>
                          <td className="py-2 px-3 text-right">{row.requests}</td>
                          <td className="py-2 px-3 text-right">{formatLatency(row.p50_latency_ms)}</td>
                          <td className="py-2 px-3 text-right">{formatLatency(row.p95_latency_ms)}</td>
                          <td className="py-2 px-3 text-right">{row.offline_rate_pct}%</td>
                          <td className="py-2 px-3 text-right">{row.phi_block_count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          )}

          <div className="space-y-3">
            {(promptsData?.versions || []).map((pv) => (
              <Card key={pv.version} className="border-border bg-card">
                <CardContent className="p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-sm text-primary">{pv.version}</span>
                      <span className="font-semibold text-sm text-foreground">{pv.name}</span>
                      {pv.is_active && (
                        <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 text-[10px]">
                          Đang áp dụng
                        </Badge>
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-muted-foreground">
                      SHA-256: {pv.sha256} • {pv.char_count} ký tự • temp={pv.temperature_default}
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground">{pv.description}</p>
                  {pv.content && (
                    <details className="text-xs">
                      <summary className="cursor-pointer text-primary hover:underline font-medium">
                        Xem toàn văn System Prompt (chỉ đọc)
                      </summary>
                      <pre className="mt-2 whitespace-pre-wrap font-mono text-[11px] bg-muted/40 border border-border rounded-xl p-3 text-foreground leading-relaxed max-h-80 overflow-y-auto">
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

      {/* Modal Waterfall Chart */}
      <TraceWaterfallModal
        open={!!selectedTraceId}
        loading={loadingDetail}
        trace={selectedTrace}
        onClose={() => {
          setSelectedTraceId(null);
          setSelectedTrace(null);
        }}
      />
    </div>
  );
};

export default AdminObservabilityPage;
