import React, { useEffect, useMemo, useState } from 'react';
import { Bot, Database, MessageCircleQuestion, MessageSquareText, Pause, Play, ShieldCheck, Wrench } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import type { TraceDetail } from './types';
import { SOURCE_LABELS, buildToolFlow, toolLabel, type FlowStatus } from './toolFlow';

const NODE_H = 60;
const GAP = 16;
const COLS = { question: { x: 0, w: 190 }, agent: { x: 250, w: 190 }, tool: { x: 510, w: 220 }, source: { x: 790, w: 170 } };
const WIDTH = 960;
const STEP_MS = 1100;

const formatMs = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1).replace('.', ',')} s` : `${Math.round(ms)} ms`);

const BORDER: Record<FlowStatus, string> = {
  ok: 'border-primary/50 bg-card',
  warning: 'border-status-confusion bg-status-confusion-bg',
  error: 'border-destructive bg-status-uncertain-bg',
};
const LINE: Record<FlowStatus, string> = { ok: 'text-primary', warning: 'text-status-confusion', error: 'text-destructive' };

interface NodeSpec {
  id: string;
  x: number;
  y: number;
  w: number;
  icon: React.ElementType;
  title: string;
  sub: string;
  status: FlowStatus;
  order?: number;
  detail: React.ReactNode;
}

interface Edge {
  from: string;
  to: string;
  status: FlowStatus;
  vertical?: boolean;
}

const JsonBlock: React.FC<{ title: string; value: unknown }> = ({ title, value }) => (
  <div className="min-w-0">
    <div className="mb-1 font-medium text-foreground">{title}</div>
    <pre className="max-h-56 overflow-auto rounded-lg border border-border bg-background p-2.5 font-mono text-[11px] text-foreground">
      {JSON.stringify(value, null, 2)}
    </pre>
  </div>
);

/** Sơ đồ gọi công cụ của một lượt hỏi. Bấm một ô để xem dữ liệu, bấm "Xem từng bước" để chạy lại theo thứ tự. */
export const ToolFlowDiagram: React.FC<{ trace: TraceDetail }> = ({ trace }) => {
  const flow = useMemo(() => buildToolFlow(trace), [trace]);

  const { nodes, edges, height, sequence } = useMemo(() => {
    const row = (i: number) => i * (NODE_H + GAP);
    const nodeList: NodeSpec[] = [
      { id: 'question', ...pos('question', 0), icon: MessageCircleQuestion, title: 'Câu hỏi', sub: trace.query, status: 'ok', detail: <p>{trace.query}</p> },
      {
        id: 'agent',
        ...pos('agent', 0),
        icon: Bot,
        title: 'Lavi',
        sub: trace.is_offline_fallback
          ? 'Gemini không trả lời'
          : flow.llmRounds > 0
            ? `gọi Gemini ${flow.llmRounds} lần · ${formatMs(flow.llmMs)}`
            : 'dùng câu trả lời có sẵn',
        status: trace.is_offline_fallback ? 'error' : 'ok',
        detail: (
          <p>
            Model {trace.model_name ?? 'không rõ'}, prompt {trace.prompt_version}. {trace.error_code && `Mã lỗi: ${trace.error_code}.`}
          </p>
        ),
      },
    ];
    const edgeList: Edge[] = [{ from: 'question', to: 'agent', status: 'ok' }];
    const order = ['question', 'agent'];

    flow.calls.forEach((call, i) => {
      const id = `tool-${call.order}`;
      nodeList.push({
        id,
        ...pos('tool', row(i)),
        icon: Wrench,
        title: call.label,
        sub: call.status === 'ok' ? formatMs(call.durationMs) : call.status === 'error' ? 'lỗi' : 'không thấy kết quả',
        status: call.status,
        order: call.order,
        detail: (
          <div className="grid gap-3 md:grid-cols-2">
            <JsonBlock title={`Gửi đi: ${call.tool}`} value={call.input ?? {}} />
            <JsonBlock title="Nhận về (đã rút gọn)" value={call.output ?? 'Không ghi nhận kết quả'} />
          </div>
        ),
      });
      edgeList.push({ from: 'agent', to: id, status: call.status });
      if (call.source) edgeList.push({ from: id, to: `source-${call.source}`, status: call.status });
      order.push(id);
    });

    flow.sources.forEach((source) => {
      // Đặt ngang hàng với công cụ đầu tiên dùng nguồn này để đường nối không chéo
      const first = flow.calls.findIndex((c) => c.source === source);
      const used = flow.calls.filter((c) => c.source === source).map((c) => c.label);
      nodeList.push({
        id: `source-${source}`,
        ...pos('source', row(first)),
        icon: Database,
        title: SOURCE_LABELS[source],
        sub: 'nơi lấy dữ liệu',
        status: 'ok',
        detail: <p>Được dùng bởi: {[...new Set(used)].join(', ')}.</p>,
      });
    });

    let below = 'agent';
    flow.guards.forEach((guard, i) => {
      const id = `guard-${i}`;
      nodeList.push({
        id,
        ...pos('agent', row(i + 1)),
        icon: ShieldCheck,
        title: guard.label,
        sub: guard.status === 'ok' ? 'đạt' : guard.status === 'warning' ? 'đã chặn thuốc' : 'đã chuyển hướng',
        status: guard.status,
        detail: <p>{guard.reason || 'Không ghi lý do.'}</p>,
      });
      edgeList.push({ from: below, to: id, status: guard.status, vertical: true });
      order.push(id);
      below = id;
    });
    nodeList.push({
      id: 'answer',
      ...pos('agent', row(flow.guards.length + 1)),
      icon: MessageSquareText,
      title: flow.answerLabel,
      sub: `sau ${formatMs(trace.total_duration_ms)}`,
      status: flow.answerStatus,
      detail: <p>Tổng thời gian {formatMs(trace.total_duration_ms)}. Nội dung câu trả lời không được lưu trong trace.</p>,
    });
    edgeList.push({ from: below, to: 'answer', status: flow.answerStatus, vertical: true });
    order.push('answer');

    const rows = Math.max(flow.calls.length + (flow.unusedTools.length > 0 ? 1 : 0), flow.guards.length + 2);
    return { nodes: nodeList, edges: edgeList, sequence: order, height: rows * (NODE_H + GAP) - GAP };
  }, [flow, trace]);

  const [selected, setSelected] = useState<string>('agent');
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!playing) return undefined;
    const timer = window.setTimeout(() => {
      const next = sequence[sequence.indexOf(selected) + 1];
      if (next) setSelected(next);
      else setPlaying(false);
    }, STEP_MS);
    return () => window.clearTimeout(timer);
  }, [playing, selected, sequence]);

  const togglePlay = () => {
    if (!playing) setSelected(sequence[0]);
    setPlaying(!playing);
  };

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const active = byId.get(selected) ?? nodes[1];

  return (
    <Card className="border-border bg-card">
      <CardContent className="space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-foreground">Lavi đã làm gì với câu hỏi này</h3>
            <p className="text-xs text-muted-foreground">
              {flow.calls.length > 0 ? `Gọi công cụ ${flow.calls.length} lần. ` : 'Không gọi công cụ nào. '}
              Bấm một ô để xem dữ liệu.
            </p>
          </div>
          <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={togglePlay}>
            {playing ? <Pause className="h-4 w-4" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
            {playing ? 'Dừng' : 'Xem từng bước'}
          </Button>
        </div>

        <div className="overflow-x-auto pb-2">
          <div className="relative m-1" style={{ width: WIDTH, height }}>
            <svg className="absolute inset-0" width={WIDTH} height={height} aria-hidden="true">
              <defs>
                {(Object.keys(LINE) as FlowStatus[]).map((status) => (
                  <marker key={status} id={`flow-arrow-${status}`} viewBox="0 0 8 8" refX="7" refY="4" markerUnits="userSpaceOnUse" markerWidth="8" markerHeight="8" orient="auto">
                    <path d="M0 0 L8 4 L0 8 z" fill="currentColor" className={LINE[status]} />
                  </marker>
                ))}
              </defs>
              {edges.map((edge) => {
                const a = byId.get(edge.from)!;
                const b = byId.get(edge.to)!;
                const on = selected === edge.to || selected === edge.from;
                return (
                  <path
                    key={`${edge.from}-${edge.to}`}
                    d={edge.vertical ? verticalPath(a, b) : horizontalPath(a, b)}
                    className={LINE[edge.status]}
                    stroke="currentColor"
                    strokeWidth={on ? 2.5 : 1.5}
                    strokeOpacity={on ? 1 : 0.45}
                    fill="none"
                    markerEnd={`url(#flow-arrow-${edge.status})`}
                  />
                );
              })}
            </svg>
            {nodes.map((node) => (
              <button
                key={node.id}
                type="button"
                aria-pressed={selected === node.id}
                onClick={() => {
                  setPlaying(false);
                  setSelected(node.id);
                }}
                className={cn(
                  'absolute flex items-center gap-2 rounded-xl border px-2.5 text-left transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  BORDER[node.status],
                  selected === node.id && 'ring-2 ring-primary',
                )}
                style={{ left: node.x, top: node.y, width: node.w, height: NODE_H }}
              >
                <node.icon className={cn('h-4 w-4 shrink-0', LINE[node.status])} aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-semibold text-foreground" title={node.title}>
                    {node.order ? `${node.order}. ` : ''}
                    {node.title}
                  </span>
                  <span className="block truncate text-[11px] text-muted-foreground">{node.sub}</span>
                </span>
              </button>
            ))}
            {flow.unusedTools.length > 0 && (
              <div
                className="absolute flex items-center rounded-xl border border-dashed border-border px-2.5 text-[11px] text-muted-foreground"
                style={{ left: COLS.tool.x, top: flow.calls.length * (NODE_H + GAP), width: COLS.tool.w, height: NODE_H }}
                title={flow.unusedTools.map(toolLabel).join(', ')}
              >
                {flow.unusedTools.length} công cụ khác, lần này không cần gọi
              </div>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-border bg-muted/30 p-3 text-xs text-muted-foreground" aria-live={playing ? 'off' : 'polite'}>
          <div className="mb-1.5 text-sm font-semibold text-foreground">{active.title}</div>
          {active.detail}
        </div>
      </CardContent>
    </Card>
  );
};

function pos(col: keyof typeof COLS, y: number) {
  return { x: COLS[col].x, y, w: COLS[col].w };
}

function horizontalPath(a: NodeSpec, b: NodeSpec): string {
  const [x1, y1, x2, y2] = [a.x + a.w, a.y + NODE_H / 2, b.x - 2, b.y + NODE_H / 2];
  const mid = (x1 + x2) / 2;
  return `M${x1} ${y1} C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`;
}

function verticalPath(a: NodeSpec, b: NodeSpec): string {
  const x = a.x + a.w / 2;
  return `M${x} ${a.y + NODE_H} L${x} ${b.y - 2}`;
}

export default ToolFlowDiagram;
