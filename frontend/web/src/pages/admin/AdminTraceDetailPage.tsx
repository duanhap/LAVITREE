import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import apiClient, { getErrorMessage } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import {
  Activity,
  ArrowLeft,
  Check,
  Copy,
  RefreshCw,
  AlertTriangle,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  TraceDetailView,
  TraceStatusBadge,
} from '@/features/admin/observability/TraceDetailView';
import type { TraceDetail } from '@/features/admin/observability/types';

export const AdminTraceDetailPage: React.FC = () => {
  const { traceId } = useParams<{ traceId: string }>();
  const [trace, setTrace] = useState<TraceDetail | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean>(false);

  const fetchTrace = useCallback(async () => {
    if (!traceId) {
      setErrorMsg('Thiếu mã vết thực thi (trace_id).');
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.get<TraceDetail>(
        `/agent/trace/${encodeURIComponent(traceId)}`
      );
      setTrace(res.data);
    } catch (err: unknown) {
      const msg = getErrorMessage(err);
      setErrorMsg(msg);
      toast.error('Không thể tải chi tiết vết thực thi: ' + msg);
    } finally {
      setLoading(false);
    }
  }, [traceId]);

  useEffect(() => {
    fetchTrace();
  }, [fetchTrace]);

  const handleCopyTraceId = async () => {
    if (!traceId) return;
    try {
      await navigator.clipboard.writeText(traceId);
      setCopied(true);
      toast.success('Đã sao chép mã Trace');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error('Không thể sao chép vào khay nhớ tạm');
    }
  };

  return (
    <div className="container mx-auto px-4 py-6 md:py-8 max-w-6xl space-y-6">
      {/* Thanh điều hướng & Header */}
      <div className="flex flex-col gap-4 border-b border-border pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Button variant="outline" size="sm" asChild className="h-8 text-xs gap-1.5">
              <Link to="/admin/traces">
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Danh sách Traces</span>
              </Link>
            </Button>
            <span>/</span>
            <span className="font-mono text-foreground font-medium truncate max-w-[220px] sm:max-w-none">
              {traceId || '—'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {traceId && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleCopyTraceId}
                className="h-8 text-xs gap-1.5"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-primary" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Đã sao chép' : 'Sao chép mã'}</span>
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={fetchTrace}
              disabled={loading}
              className="h-8 text-xs gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Làm mới</span>
            </Button>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-secondary text-primary font-semibold">
              <Activity className="w-3.5 h-3.5" />
              <span>Waterfall Trace & RAG Diagnostics</span>
            </span>
            {trace && (
              <>
                <TraceStatusBadge
                  status={trace.status}
                  isOffline={trace.is_offline_fallback}
                  guardrail={trace.guardrail_triggered}
                />
                <Badge variant="secondary" className="text-[11px] font-mono">
                  Prompt {trace.prompt_version}
                </Badge>
                {trace.model_name && (
                  <Badge variant="outline" className="text-[11px] font-mono">
                    {trace.model_name}
                  </Badge>
                )}
              </>
            )}
          </div>

          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
            Chi tiết Vết thực thi{' '}
            <span className="font-mono text-primary">{trace?.trace_id || traceId}</span>
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground">
            {trace
              ? `Thời điểm ghi nhận: ${new Date(trace.timestamp).toLocaleString('vi-VN')} • Công cụ gọi: ${
                  trace.tools_called.length > 0 ? trace.tools_called.join(', ') : 'Không gọi công cụ'
                }`
              : 'Đang nạp dữ liệu vết thực thi từ Agent Service...'}
          </p>
        </div>
      </div>

      {/* Nội dung chính */}
      {loading ? (
        <Card className="border-border bg-card">
          <CardContent className="py-16 flex flex-col items-center justify-center text-xs text-muted-foreground gap-2.5">
            <RefreshCw className="w-5 h-5 animate-spin text-primary" />
            <span>Đang nạp chi tiết Waterfall Trace...</span>
          </CardContent>
        </Card>
      ) : errorMsg || !trace ? (
        <Card className="border-border bg-card">
          <CardContent className="py-14 flex flex-col items-center justify-center text-center gap-3">
            <AlertTriangle className="w-7 h-7 text-destructive" />
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-foreground">
                Không thể hiển thị vết thực thi này
              </h2>
              <p className="text-xs text-muted-foreground max-w-md">
                {errorMsg || 'Không tìm thấy dữ liệu cho mã trace được yêu cầu.'}
              </p>
            </div>
            <div className="flex items-center gap-2 pt-1">
              <Button variant="outline" size="sm" onClick={fetchTrace} className="text-xs gap-1.5">
                <RefreshCw className="w-3.5 h-3.5" /> Thử lại
              </Button>
              <Button size="sm" asChild className="text-xs">
                <Link to="/admin/traces">Về danh sách Traces</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <TraceDetailView trace={trace} />
      )}
    </div>
  );
};

export default AdminTraceDetailPage;
