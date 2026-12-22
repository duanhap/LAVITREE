import React, { useMemo, useState } from 'react';
import { GLOSSARY } from '@/features/admin/glossary/glossary';
import { InfoHint } from '@/components/common/InfoHint';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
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
  Sparkles,
  Layers,
  ChevronsUpDown,
} from 'lucide-react';
import { safeHref } from '@/lib/utils';
import type { TraceDetail, TraceStep } from './types';
import ToolFlowDiagram from './ToolFlowDiagram';

export function formatDurationMs(val?: number | null): string {
  if (val === null || val === undefined) return '—';
  if (val >= 1000) return `${(val / 1000).toFixed(2)}s`;
  return `${Math.round(val)}ms`;
}

function formatTokenCount(val?: number | null): string {
  if (val === null || val === undefined) return '—';
  return val.toLocaleString('vi-VN');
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
    case 'final_answer':
      return 'fill-violet-600 dark:fill-violet-400';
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
    case 'final_answer':
      return 'bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-500/25';
    default:
      return 'bg-secondary text-foreground border-border';
  }
}

function stepTypeLabel(type?: string): string {
  switch (type) {
    case 'thought':
      return 'Suy luận LLM';
    case 'action':
      return 'Chạy công cụ';
    case 'observation':
      return 'Kết quả công cụ';
    case 'guardrail_check':
      return 'Chốt chặn';
    case 'final_answer':
      return 'Tổng hợp trả lời';
    default:
      return type || 'step';
  }
}

export const TraceStatusBadge: React.FC<{
  status: string;
  isOffline?: boolean;
  guardrail?: string | null;
}> = ({ status, isOffline, guardrail }) => {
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

interface TraceDetailViewProps {
  trace: TraceDetail;
}

export const TraceDetailView: React.FC<TraceDetailViewProps> = ({ trace }) => {
  const [expandAllOutputs, setExpandAllOutputs] = useState(false);

  const sumStepDuration = useMemo(
    () => (trace.waterfall_steps || []).reduce((acc, s) => acc + Math.max(0, s.duration_ms || 0), 0),
    [trace.waterfall_steps]
  );

  const timelineTotal = useMemo(
    () => Math.max(trace.total_duration_ms || 0, sumStepDuration, 1),
    [trace.total_duration_ms, sumStepDuration]
  );

  const waterfallRows = useMemo(() => {
    let cursor = 0;
    return (trace.waterfall_steps || []).map((step, idx) => {
      const dur = Math.max(0, step.duration_ms || 0);
      const startPct = Math.min(98, (cursor / timelineTotal) * 100);
      const widthPct = Math.max(1.8, Math.min(100 - startPct, (dur / timelineTotal) * 100));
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
  }, [trace.waterfall_steps, timelineTotal]);

  const unattributedMs = Math.max(0, (trace.total_duration_ms || 0) - sumStepDuration);
  const hasFinalAnswerPhase = (trace.waterfall_steps || []).some((w) => w.type === 'final_answer');
  const llmTurns = trace.llm_turns || [];
  const hasThoughtsOrCached =
    (trace.thoughts_tokens !== null && trace.thoughts_tokens !== undefined && trace.thoughts_tokens > 0) ||
    (trace.cached_tokens !== null && trace.cached_tokens !== undefined && trace.cached_tokens > 0) ||
    llmTurns.some((t) => (t.thoughts_tokens ?? 0) > 0 || (t.cached_tokens ?? 0) > 0);

  const ttftEqualsTotal =
    trace.ttft_ms !== null &&
    trace.ttft_ms !== undefined &&
    Math.abs(trace.ttft_ms - trace.total_duration_ms) <= 50;

  const hasToolOutputSteps = (trace.steps || []).some(
    (s) => s.tool_output !== undefined && s.tool_output !== null
  );

  const renderStepIcon = (step: TraceStep) => {
    if (step.type === 'thought') {
      return <BrainCircuit className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />;
    }
    if (step.type === 'action') {
      return <Wrench className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />;
    }
    if (step.type === 'guardrail_check') {
      return <ShieldAlert className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />;
    }
    if (step.type === 'final_answer') {
      return <Sparkles className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" />;
    }
    return <Activity className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />;
  };

  return (
    <div className="space-y-6 text-xs">
      {/* 1. Câu hỏi đầu vào & 2 thẻ KPI độ trễ / token */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="lg:col-span-6 border-border bg-card">
          <CardContent className="p-4 space-y-2">
            <div className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">
              Câu hỏi đầu vào (đã che PII)
            </div>
            <p className="text-sm sm:text-base text-foreground font-medium leading-relaxed break-words">
              {trace.query || '—'}
            </p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-[11px] text-muted-foreground">
              <span>
                Mã bệnh:{' '}
                <span className="font-mono text-foreground font-medium">
                  {trace.disease_code || 'Không chỉ định'}
                </span>
              </span>
              {trace.conversation_id && (
                <span>
                  Hội thoại:{' '}
                  <span className="font-mono text-foreground">{trace.conversation_id}</span>
                </span>
              )}
            </div>
            {trace.error_code && (
              <div className="pt-1 text-[11px] text-destructive font-mono">
                Mã sự cố: {trace.error_code}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-3 border-border bg-card">
          <CardContent className="p-4 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>Tổng độ trễ phiên</span>
              <Clock className="w-4 h-4 text-primary" />
            </div>
            <div
              className={`text-2xl font-bold tabular-nums ${
                trace.total_duration_ms > 4500 ? 'text-destructive' : 'text-foreground'
              }`}
            >
              {formatDurationMs(trace.total_duration_ms)}
            </div>
            <div className="text-[11px] text-muted-foreground tabular-nums">
              TTFT <InfoHint term="TTFT" text={GLOSSARY.ttft} />: <span className="font-mono text-foreground">{formatDurationMs(trace.ttft_ms)}</span>
            </div>
            {ttftEqualsTotal && (
              <p className="text-[10px] text-muted-foreground leading-snug pt-0.5">
                Phát chữ sau khi chạy xong chốt chặn hậu kiểm PHI & thuốc cấm.
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-3 border-border bg-card">
          <CardContent className="p-4 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span className="flex items-center gap-1">Token Gemini <InfoHint term="token" text={GLOSSARY.token} /></span>
              <Cpu className="w-4 h-4 text-primary" />
            </div>
            <div className="text-2xl font-bold text-foreground tabular-nums">
              {formatTokenCount(trace.total_tokens)}
            </div>
            <div className="text-[11px] text-muted-foreground tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>
                In: <strong className="text-foreground font-mono">{formatTokenCount(trace.input_tokens)}</strong>
              </span>
              <span>·</span>
              <span>
                Out: <strong className="text-foreground font-mono">{formatTokenCount(trace.output_tokens)}</strong>
              </span>
              {trace.thoughts_tokens ? (
                <>
                  <span>·</span>
                  <span>
                    Think: <strong className="text-foreground font-mono">{formatTokenCount(trace.thoughts_tokens)}</strong>
                  </span>
                </>
              ) : null}
              {trace.cached_tokens ? (
                <>
                  <span>·</span>
                  <span>
                    Cache: <strong className="text-foreground font-mono">{formatTokenCount(trace.cached_tokens)}</strong>
                  </span>
                </>
              ) : null}
            </div>
            {llmTurns.length > 0 && (
              <p className="text-[10px] text-muted-foreground leading-snug pt-0.5">
                Cộng dồn qua {llmTurns.length} vòng gọi Gemini (gồm System Prompt + schema công cụ + ngữ cảnh).
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      <ToolFlowDiagram key={trace.trace_id} trace={trace} />

      {/* 2. Biểu đồ Waterfall Chart */}
      <Card className="border-border bg-card">
        <CardContent className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-foreground text-sm">
              <Activity className="w-4 h-4 text-primary" />
              <span>Biểu đồ tiến trình Waterfall ({waterfallRows.length} pha)</span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
              <span className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-300">
                ● Suy luận LLM
              </span>
              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
                ● Chạy công cụ
              </span>
              <span className="inline-flex items-center gap-1 text-violet-700 dark:text-violet-300">
                ● Tổng hợp trả lời
              </span>
              <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300">
                ● Chốt chặn
              </span>
              {waterfallRows.some((r) => r.type === 'observation') && (
                <span className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-300">
                  ● Kết quả
                </span>
              )}
            </div>
          </div>

          {waterfallRows.length === 0 ? (
            <p className="text-muted-foreground italic">
              Phiên này không có bước suy luận trung gian.
            </p>
          ) : (
            <div className="space-y-2.5">
              {waterfallRows.map((row) => (
                <div key={row.key} className="grid grid-cols-12 items-center gap-3">
                  <div
                    className="col-span-4 sm:col-span-3 truncate font-mono text-xs text-foreground"
                    title={`${row.phase} (${stepTypeLabel(row.type)})`}
                  >
                    {row.phase}
                  </div>
                  <div className="col-span-5 sm:col-span-7">
                    <svg
                      viewBox="0 0 100 10"
                      preserveAspectRatio="none"
                      className="w-full h-4 rounded bg-muted/70 overflow-hidden"
                      role="img"
                      aria-label={`${row.phase}: ${formatDurationMs(row.duration_ms)} (${row.sharePct}%)`}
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
                  <div className="col-span-3 sm:col-span-2 text-right font-mono text-xs tabular-nums">
                    <span className="text-foreground font-medium">{formatDurationMs(row.duration_ms)}</span>
                    <span className="text-[10px] text-muted-foreground ml-1.5">({row.sharePct}%)</span>
                  </div>
                </div>
              ))}

              {/* Trục mốc thời gian */}
              <div className="grid grid-cols-12 items-center gap-3 pt-1 border-t border-border/60 text-[10px] font-mono text-muted-foreground">
                <div className="col-span-4 sm:col-span-3">Mốc thời gian</div>
                <div className="col-span-5 sm:col-span-7 flex items-center justify-between tabular-nums">
                  <span>0ms</span>
                  <span>{formatDurationMs(timelineTotal / 2)}</span>
                  <span>{formatDurationMs(timelineTotal)}</span>
                </div>
                <div className="col-span-3 sm:col-span-2 text-right tabular-nums">
                  Tổng: {formatDurationMs(trace.total_duration_ms)}
                </div>
              </div>

              {unattributedMs > 250 && !hasFinalAnswerPhase && (
                <p className="text-[11px] text-muted-foreground bg-muted/40 rounded-lg px-3 py-2 border border-border/60">
                  Trace này được ghi ở phiên bản cũ (chưa tách riêng pha <span className="font-mono">Final_Answer</span>),
                  nên phần chênh lệch khoảng <span className="font-mono font-medium">{formatDurationMs(unattributedMs)}</span> chủ yếu thuộc lượt gọi Gemini tổng hợp câu trả lời cuối và xử lý hậu kiểm.
                </p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 3. Phân rã Token & Độ trễ theo từng vòng gọi Gemini */}
      {llmTurns.length > 0 && (
        <Card className="border-border bg-card">
          <CardContent className="p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-bold text-foreground text-sm">
                <Layers className="w-4 h-4 text-primary" />
                <span>Phân rã theo từng vòng gọi Gemini ({llmTurns.length} vòng)</span>
              </div>
              <span className="text-[11px] text-muted-foreground">
                Input token bao gồm System Prompt + khai báo công cụ + lịch sử + kết quả công cụ vòng trước
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead className="bg-muted/50 text-muted-foreground border-b border-border">
                  <tr>
                    <th className="py-2 px-3">Vòng</th>
                    <th className="py-2 px-3">Vai trò</th>
                    <th className="py-2 px-3 text-right">Độ trễ LLM</th>
                    <th className="py-2 px-3 text-right">Input tok</th>
                    <th className="py-2 px-3 text-right">Output tok</th>
                    {hasThoughtsOrCached && (
                      <>
                        <th className="py-2 px-3 text-right">Thinking</th>
                        <th className="py-2 px-3 text-right">Cached</th>
                      </>
                    )}
                    <th className="py-2 px-3 text-right">Tổng tok</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border font-mono">
                  {llmTurns.map((turn) => (
                    <tr key={turn.turn} className="hover:bg-muted/20">
                      <td className="py-2.5 px-3 font-semibold text-foreground">#{turn.turn}</td>
                      <td className="py-2.5 px-3 font-sans">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge
                            variant="outline"
                            className={`text-[10px] ${
                              turn.kind === 'final_answer'
                                ? phaseBadgeClass('final_answer')
                                : phaseBadgeClass('thought')
                            }`}
                          >
                            {turn.kind === 'tool_call'
                              ? 'Quyết định gọi công cụ'
                              : turn.kind === 'final_answer'
                                ? 'Sinh câu trả lời cuối'
                                : turn.kind}
                          </Badge>
                          {(turn.tools || []).map((t) => (
                            <Badge key={t} variant="secondary" className="text-[10px] font-mono">
                              {t}
                            </Badge>
                          ))}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-foreground">
                        {formatDurationMs(turn.duration_ms)}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-foreground">
                        {formatTokenCount(turn.input_tokens)}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-foreground">
                        {formatTokenCount(turn.output_tokens)}
                      </td>
                      {hasThoughtsOrCached && (
                        <>
                          <td className="py-2.5 px-3 text-right tabular-nums text-muted-foreground">
                            {formatTokenCount(turn.thoughts_tokens)}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums text-muted-foreground">
                            {formatTokenCount(turn.cached_tokens)}
                          </td>
                        </>
                      )}
                      <td className="py-2.5 px-3 text-right tabular-nums font-semibold text-foreground">
                        {formatTokenCount(turn.total_tokens)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* 4. Chẩn đoán RAG & Kiểm toán An toàn BVTV/HITL (2 cột trên màn hình rộng) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <Card className="xl:col-span-7 border-border bg-card">
          <CardContent className="p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-bold text-foreground text-sm">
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
                          <td className="py-2.5 px-2.5 whitespace-nowrap">
                            <Badge variant="outline" className="text-[10px] font-mono">
                              {chunk.unit_type || 'N/A'}
                            </Badge>
                          </td>
                          <td className="py-2.5 px-2.5 space-y-1">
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
                              <p className="text-muted-foreground italic leading-relaxed">
                                {chunk.excerpt}
                              </p>
                            )}
                          </td>
                          <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                            {chunk.rrf_score !== null && chunk.rrf_score !== undefined
                              ? chunk.rrf_score.toFixed(4)
                              : '—'}
                          </td>
                          <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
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
          </CardContent>
        </Card>

        <Card className="xl:col-span-5 border-border bg-card">
          <CardContent className="p-5 space-y-3">
            <div className="font-bold text-foreground text-sm flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-primary" />
              <span>Kiểm toán An toàn BVTV & HITL</span>
              <InfoHint term="HITL" text={GLOSSARY.hitl} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div className="rounded-lg bg-muted/30 border border-border p-3">
                <div className="text-[11px] text-muted-foreground">Vi phạm PHI</div>
                <div className="font-semibold text-foreground mt-0.5">
                  {trace.safety_audit?.phi_violation_detected
                    ? 'Có — Đã kích hoạt chặn'
                    : 'Không phát hiện'}
                </div>
              </div>
              <div className="rounded-lg bg-muted/30 border border-border p-3">
                <div className="text-[11px] text-muted-foreground">Nhãn [DRAFT_RECOMMENDATION]</div>
                <div className="font-semibold text-foreground mt-0.5">
                  {trace.safety_audit?.draft_recommendation_applied ? 'Đã gắn bắt buộc' : 'Chưa gắn'}
                </div>
              </div>
              {trace.stream_final_mismatch !== undefined && (
                <div className="rounded-lg bg-muted/30 border border-border p-3 sm:col-span-2">
                  <div className="text-[11px] text-muted-foreground">Đối khớp Stream vs Hậu kiểm toàn văn</div>
                  <div className="font-semibold text-foreground mt-0.5">
                    {trace.stream_final_mismatch
                      ? 'Đã đồng bộ lại ở final_answer (chốt chặn giữ/bổ sung cảnh báo)'
                      : 'Khớp hoàn toàn 100%'}
                  </div>
                </div>
              )}
              <div className="rounded-lg bg-muted/30 border border-border p-3 sm:col-span-2">
                <div className="text-[11px] text-muted-foreground">Thuốc hóa học bị chặn</div>
                <div className="font-semibold text-foreground mt-0.5">
                  {trace.safety_audit?.chemical_pesticides_blocked?.length
                    ? trace.safety_audit.chemical_pesticides_blocked.join(', ')
                    : 'Không có'}
                </div>
              </div>
              {trace.safety_audit?.allowed_bio_medicines &&
                trace.safety_audit.allowed_bio_medicines.length > 0 && (
                  <div className="rounded-lg bg-muted/30 border border-border p-3 sm:col-span-2">
                    <div className="text-[11px] text-muted-foreground">Chế phẩm sinh học phù hợp</div>
                    <div className="font-semibold text-foreground mt-0.5">
                      {trace.safety_audit.allowed_bio_medicines.join(', ')}
                    </div>
                  </div>
                )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 5. Nhật ký từng bước suy luận */}
      <Card className="border-border bg-card">
        <CardContent className="p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-bold text-foreground text-sm">
              Nhật ký từng bước suy luận ({trace.steps?.length || 0} bước)
            </div>
            {hasToolOutputSteps && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setExpandAllOutputs((prev) => !prev)}
                className="h-7 text-[11px] gap-1.5"
              >
                <ChevronsUpDown className="w-3.5 h-3.5" />
                <span>{expandAllOutputs ? 'Thu gọn kết quả' : 'Mở tất cả kết quả'}</span>
              </Button>
            )}
          </div>

          {!trace.steps || trace.steps.length === 0 ? (
            <p className="text-muted-foreground italic">Không có bước suy luận được ghi nhận.</p>
          ) : (
            <div className="space-y-2.5">
              {trace.steps.map((step) => (
                <div
                  key={step.step_order}
                  className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 flex-wrap">
                      {renderStepIcon(step)}
                      <span className="font-mono text-[11px] text-muted-foreground">
                        #{step.step_order}
                      </span>
                      <Badge variant="outline" className={`text-[10px] ${phaseBadgeClass(step.type)}`}>
                        {stepTypeLabel(step.type)}
                      </Badge>
                      {step.tool_name && (
                        <span className="font-mono font-semibold text-foreground">
                          {step.tool_name}
                        </span>
                      )}
                      {step.guardrail_name && (
                        <span className="font-mono font-semibold text-foreground">
                          {step.guardrail_name}
                        </span>
                      )}
                      {step.status && (
                        <Badge variant="secondary" className="text-[10px] font-mono">
                          {step.status}
                        </Badge>
                      )}
                    </div>
                    <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                      {step.type === 'observation' && step.duration_ms === 0
                        ? 'Đã đo ở bước chạy công cụ'
                        : formatDurationMs(step.duration_ms)}
                    </span>
                  </div>

                  {step.content && (
                    <p className="text-foreground whitespace-pre-line leading-relaxed">
                      {step.content}
                    </p>
                  )}
                  {step.reason && (
                    <p className="text-amber-700 dark:text-amber-300 leading-relaxed">
                      {step.reason}
                    </p>
                  )}
                  {step.tool_input && (
                    <pre className="text-[11px] font-mono bg-background border border-border/70 rounded-lg p-2.5 overflow-x-auto text-foreground">
                      Input: {JSON.stringify(step.tool_input, null, 2)}
                    </pre>
                  )}
                  {step.tool_output !== undefined && step.tool_output !== null && (
                    <details open={expandAllOutputs} className="text-[11px]">
                      <summary className="cursor-pointer text-primary hover:underline font-medium">
                        Xem kết quả trả về (đã rút gọn)
                      </summary>
                      <pre className="mt-1.5 font-mono bg-background border border-border/70 rounded-lg p-2.5 overflow-x-auto text-foreground max-h-80">
                        {JSON.stringify(step.tool_output, null, 2)}
                      </pre>
                    </details>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};
