import React from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import {
  Activity,
  ShieldAlert,
  ShieldCheck,
  WifiOff,
  AlertTriangle,
  Clock,
  Cpu,
  BookOpen,
  ExternalLink,
  Wrench,
  BrainCircuit,
  RefreshCw,
} from 'lucide-react';
import { safeHref } from '@/lib/utils';
import type { TraceDetail, TraceStep } from './types';

interface TraceWaterfallModalProps {
  open: boolean;
  loading: boolean;
  trace: TraceDetail | null;
  onClose: () => void;
}

function formatMs(val?: number | null): string {
  if (val === null || val === undefined) return '—';
  if (val >= 1000) return `${(val / 1000).toFixed(2)}s`;
  return `${Math.round(val)}ms`;
}

function phaseFillClass(type?: string): string {
  switch (type) {
    case 'thought':
      return 'fill-blue-500 dark:fill-blue-400';
    case 'action':
      return 'fill-emerald-600 dark:fill-emerald-400';
    case 'observation':
      return 'fill-teal-500 dark:fill-teal-400';
    case 'guardrail_check':
      return 'fill-amber-500 dark:fill-amber-400';
    default:
      return 'fill-primary';
  }
}

function phaseBadgeClass(type?: string): string {
  switch (type) {
    case 'thought':
      return 'bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/20';
    case 'action':
      return 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20';
    case 'observation':
      return 'bg-teal-500/10 text-teal-700 dark:text-teal-300 border-teal-500/20';
    case 'guardrail_check':
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30';
    default:
      return 'bg-secondary text-foreground border-border';
  }
}

export const TraceStatusBadge: React.FC<{ status: string; isOffline?: boolean; guardrail?: string | null }> = ({
  status,
  isOffline,
  guardrail,
}) => {
  if (status === 'error') {
    return (
      <Badge variant="outline" className="bg-destructive/10 text-destructive border-destructive/30 gap-1 text-[11px]">
        <AlertTriangle className="w-3 h-3" /> Lỗi
      </Badge>
    );
  }
  if (isOffline || status === 'offline') {
    return (
      <Badge variant="outline" className="bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30 gap-1 text-[11px]">
        <WifiOff className="w-3 h-3" /> Offline IPM
      </Badge>
    );
  }
  if (guardrail || status === 'phi_blocked') {
    return (
      <Badge variant="outline" className="bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30 gap-1 text-[11px]">
        <ShieldAlert className="w-3 h-3" /> Chặn PHI
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 gap-1 text-[11px]">
      <ShieldCheck className="w-3 h-3" /> Đạt chuẩn
    </Badge>
  );
};

export const TraceWaterfallModal: React.FC<TraceWaterfallModalProps> = ({
  open,
  loading,
  trace,
  onClose,
}) => {
  const timelineTotal = React.useMemo(() => {
    if (!trace) return 1;
    const sumSteps = (trace.waterfall_steps || []).reduce((acc, s) => acc + Math.max(0, s.duration_ms || 0), 0);
    return Math.max(trace.total_duration_ms || 0, sumSteps, 1);
  }, [trace]);

  const waterfallRows = React.useMemo(() => {
    if (!trace) return [];
    let cursor = 0;
    return (trace.waterfall_steps || []).map((step, idx) => {
      const dur = Math.max(0, step.duration_ms || 0);
      const startPct = Math.min(98, (cursor / timelineTotal) * 100);
      const widthPct = Math.max(2, Math.min(100 - startPct, (dur / timelineTotal) * 100));
      cursor += dur;
      return {
        key: `${step.phase}-${idx}`,
        phase: step.phase,
        type: step.type,
        duration_ms: dur,
        startPct,
        widthPct,
        sharePct: Math.round((dur / timelineTotal) * 100),
      };
    });
  }, [trace, timelineTotal]);

  const renderStepIcon = (step: TraceStep) => {
    if (step.type === 'thought') return <BrainCircuit className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />;
    if (step.type === 'action') return <Wrench className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />;
    if (step.type === 'guardrail_check') return <ShieldAlert className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />;
    return <Activity className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />;
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-4xl w-[95vw] max-h-[90vh] overflow-y-auto p-5 sm:p-6 rounded-2xl">
        <DialogHeader className="border-b border-border pb-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-mono font-semibold text-primary">
              {trace?.trace_id || 'Đang tải trace...'}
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
          <DialogTitle className="text-base sm:text-lg font-bold text-foreground mt-1">
            Chi tiết Vết thực thi (Waterfall Trace & RAG Diagnostics)
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            {trace
              ? `Thời điểm: ${new Date(trace.timestamp).toLocaleString('vi-VN')} • Mã bệnh: ${trace.disease_code || 'Không chỉ định'}`
              : 'Đang nạp dữ liệu vết thực thi từ máy chủ...'}
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="py-16 flex flex-col items-center justify-center text-xs text-muted-foreground gap-2">
            <RefreshCw className="w-5 h-5 animate-spin text-primary" />
            <span>Đang nạp chi tiết Waterfall Trace...</span>
          </div>
        ) : !trace ? (
          <div className="py-12 text-center text-xs text-muted-foreground">
            Không tìm thấy dữ liệu cho trace này.
          </div>
        ) : (
          <div className="space-y-5 py-2 text-xs">
            {/* Câu hỏi (đã che PII) & Chỉ số nhanh */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
              <div className="lg:col-span-7 rounded-xl border border-border bg-muted/30 p-3.5 space-y-1">
                <div className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">
                  Câu hỏi đầu vào (đã che PII)
                </div>
                <p className="text-sm text-foreground font-medium leading-relaxed break-words">
                  {trace.query || '—'}
                </p>
                {trace.error_code && (
                  <div className="pt-1 text-[11px] text-destructive font-mono">
                    Mã sự cố: {trace.error_code}
                  </div>
                )}
              </div>

              <div className="lg:col-span-5 grid grid-cols-2 gap-2">
                <div className="rounded-xl border border-border bg-card p-3">
                  <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                    <Clock className="w-3.5 h-3.5 text-primary" />
                    <span>Tổng độ trễ</span>
                  </div>
                  <div className="text-base font-bold text-foreground mt-0.5 tabular-nums">
                    {formatMs(trace.total_duration_ms)}
                  </div>
                  <div className="text-[11px] text-muted-foreground tabular-nums">
                    TTFT: {formatMs(trace.ttft_ms)}
                  </div>
                </div>

                <div className="rounded-xl border border-border bg-card p-3">
                  <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                    <Cpu className="w-3.5 h-3.5 text-primary" />
                    <span>Token Gemini</span>
                  </div>
                  <div className="text-base font-bold text-foreground mt-0.5 tabular-nums">
                    {trace.total_tokens !== null && trace.total_tokens !== undefined
                      ? trace.total_tokens.toLocaleString('vi-VN')
                      : '—'}
                  </div>
                  <div className="text-[11px] text-muted-foreground tabular-nums">
                    In: {trace.input_tokens ?? '—'} · Out: {trace.output_tokens ?? '—'}
                  </div>
                </div>
              </div>
            </div>

            {/* Biểu đồ Waterfall Chart */}
            <div className="rounded-xl border border-border bg-card p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-bold text-foreground text-sm">
                  <Activity className="w-4 h-4 text-primary" />
                  <span>Biểu đồ tiến trình Waterfall ({waterfallRows.length} pha)</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[10px]">
                  <span className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-300">● Suy luận (Thought)</span>
                  <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">● Gọi công cụ (Action)</span>
                  <span className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-300">● Kết quả (Observation)</span>
                  <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300">● Chốt chặn (Guardrail)</span>
                </div>
              </div>

              {waterfallRows.length === 0 ? (
                <p className="text-muted-foreground italic">Phiên này không có bước suy luận trung gian.</p>
              ) : (
                <div className="space-y-2">
                  {waterfallRows.map((row) => (
                    <div key={row.key} className="grid grid-cols-12 items-center gap-2">
                      <div className="col-span-4 sm:col-span-3 truncate font-mono text-[11px] text-foreground" title={row.phase}>
                        {row.phase}
                      </div>
                      <div className="col-span-6 sm:col-span-7">
                        <svg
                          viewBox="0 0 100 10"
                          preserveAspectRatio="none"
                          className="w-full h-3.5 rounded bg-muted/70 overflow-hidden"
                          role="img"
                          aria-label={`${row.phase}: ${formatMs(row.duration_ms)}`}
                        >
                          <rect
                            x={row.startPct}
                            y={1}
                            width={row.widthPct}
                            height={8}
                            rx={1.5}
                            className={phaseFillClass(row.type)}
                          />
                        </svg>
                      </div>
                      <div className="col-span-2 text-right font-mono text-[11px] text-muted-foreground tabular-nums">
                        {formatMs(row.duration_ms)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* RAG Diagnostics (Soi chunk truy xuất) */}
            <div className="rounded-xl border border-border bg-card p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-bold text-foreground text-sm">
                  <BookOpen className="w-4 h-4 text-primary" />
                  <span>Chẩn đoán truy xuất RAG ({trace.rag_diagnostics?.length || 0} đoạn)</span>
                </div>
                <span className="text-[11px] text-muted-foreground">
                  Điểm RRF / Rerank & nhãn mục tri thức
                </span>
              </div>

              {!trace.rag_diagnostics || trace.rag_diagnostics.length === 0 ? (
                <p className="text-muted-foreground italic">
                  Phiên này không gọi công cụ tra cứu tri thức RAG (hoặc không có đoạn trích khớp).
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[11px] text-left border-collapse">
                    <thead className="bg-muted/50 text-muted-foreground border-b border-border">
                      <tr>
                        <th className="py-2 px-2.5">Mục</th>
                        <th className="py-2 px-2.5">Nguồn & Trích đoạn</th>
                        <th className="py-2 px-2.5 text-right">RRF</th>
                        <th className="py-2 px-2.5 text-right">Rerank</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {trace.rag_diagnostics.map((chunk, idx) => {
                        const href = safeHref(chunk.source_url);
                        return (
                          <tr key={`${chunk.source_id || idx}-${idx}`} className="align-top">
                            <td className="py-2 px-2.5 whitespace-nowrap">
                              <Badge variant="outline" className="text-[10px] font-mono">
                                {chunk.unit_type || 'N/A'}
                              </Badge>
                            </td>
                            <td className="py-2 px-2.5 space-y-0.5">
                              <div className="font-semibold text-foreground flex items-center gap-1.5 flex-wrap">
                                <span>{chunk.source_title || 'Tài liệu khuyến nông'}</span>
                                {href && (
                                  <a
                                    href={href}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-primary hover:underline inline-flex items-center gap-0.5 font-normal"
                                  >
                                    Bài gốc <ExternalLink className="w-2.5 h-2.5" />
                                  </a>
                                )}
                              </div>
                              <div className="text-muted-foreground text-[10px]">
                                {chunk.organization || 'Chưa rõ cơ quan'}
                                {chunk.query_focus ? ` • Focus: "${chunk.query_focus}"` : ''}
                              </div>
                              {chunk.excerpt && (
                                <p className="text-muted-foreground italic line-clamp-2">
                                  {chunk.excerpt}
                                </p>
                              )}
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                              {chunk.rrf_score !== null && chunk.rrf_score !== undefined
                                ? chunk.rrf_score.toFixed(4)
                                : '—'}
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                              {chunk.rerank_score !== null && chunk.rerank_score !== undefined
                                ? chunk.rerank_score.toFixed(4)
                                : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Kiểm toán An toàn (Safety Audit) */}
            <div className="rounded-xl border border-border bg-muted/30 p-3.5 space-y-2">
              <div className="font-bold text-foreground flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-primary" />
                <span>Kiểm toán An toàn BVTV & HITL</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                <div className="rounded-lg bg-card border border-border p-2.5">
                  <div className="text-muted-foreground">Vi phạm PHI</div>
                  <div className="font-semibold text-foreground mt-0.5">
                    {trace.safety_audit?.phi_violation_detected ? 'Có — Đã kích hoạt chặn' : 'Không phát hiện'}
                  </div>
                </div>
                <div className="rounded-lg bg-card border border-border p-2.5">
                  <div className="text-muted-foreground">Thuốc hóa học bị chặn</div>
                  <div className="font-semibold text-foreground mt-0.5">
                    {trace.safety_audit?.chemical_pesticides_blocked?.length
                      ? trace.safety_audit.chemical_pesticides_blocked.join(', ')
                      : 'Không có'}
                  </div>
                </div>
                <div className="rounded-lg bg-card border border-border p-2.5">
                  <div className="text-muted-foreground">Nhãn [DRAFT_RECOMMENDATION]</div>
                  <div className="font-semibold text-foreground mt-0.5">
                    {trace.safety_audit?.draft_recommendation_applied ? 'Đã gắn bắt buộc' : 'Chưa gắn'}
                  </div>
                </div>
              </div>
            </div>

            {/* Chi tiết từng bước ReAct */}
            <div className="space-y-2">
              <div className="font-bold text-foreground text-sm">
                Nhật ký từng bước suy luận ({trace.steps?.length || 0} bước)
              </div>
              <div className="space-y-2">
                {(trace.steps || []).map((step) => (
                  <div
                    key={step.step_order}
                    className="rounded-xl border border-border bg-card p-3 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        {renderStepIcon(step)}
                        <span className="font-mono text-[11px] text-muted-foreground">#{step.step_order}</span>
                        <Badge variant="outline" className={`text-[10px] ${phaseBadgeClass(step.type)}`}>
                          {step.type}
                        </Badge>
                        {step.tool_name && (
                          <span className="font-mono font-semibold text-foreground">{step.tool_name}</span>
                        )}
                        {step.guardrail_name && (
                          <span className="font-mono font-semibold text-foreground">{step.guardrail_name}</span>
                        )}
                        {step.status && (
                          <Badge variant="secondary" className="text-[10px] font-mono">
                            {step.status}
                          </Badge>
                        )}
                      </div>
                      <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                        {formatMs(step.duration_ms)}
                      </span>
                    </div>

                    {step.content && (
                      <p className="text-foreground whitespace-pre-line leading-relaxed">{step.content}</p>
                    )}
                    {step.reason && (
                      <p className="text-amber-700 dark:text-amber-300 leading-relaxed">{step.reason}</p>
                    )}
                    {step.tool_input && (
                      <pre className="text-[11px] font-mono bg-muted/50 rounded-lg p-2 overflow-x-auto text-foreground">
                        Input: {JSON.stringify(step.tool_input, null, 2)}
                      </pre>
                    )}
                    {step.tool_output !== undefined && step.tool_output !== null && (
                      <details className="text-[11px]">
                        <summary className="cursor-pointer text-primary hover:underline font-medium">
                          Xem kết quả trả về (đã rút gọn)
                        </summary>
                        <pre className="mt-1.5 font-mono bg-muted/50 rounded-lg p-2 overflow-x-auto text-foreground max-h-56">
                          {JSON.stringify(step.tool_output, null, 2)}
                        </pre>
                      </details>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};
