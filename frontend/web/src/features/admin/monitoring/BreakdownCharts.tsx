import React from 'react';
import { GLOSSARY } from '@/features/admin/glossary/glossary';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChartCard, ChartLegend, ChartTooltipBox, axisProps, chartColors, gridProps } from '@/components/charts';
import { toolLabel } from '@/features/admin/observability/toolFlow';
import type { ErrorBreakdownItem, ToolLatencyStat } from './types';
import { formatPct } from '@/components/charts';
import { formatMs, formatMsAxis } from './monitoringUtils';

interface BreakdownProps<T> {
  items: T[] | undefined;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}

type ToolTooltipArgs = { active?: boolean; payload?: ReadonlyArray<{ payload?: ToolLatencyStat }> };

/** Thanh ngang P50/P95 theo tool, kèm số lần gọi và số lỗi (MCP_<TOOL>_FAILED). */
export const ToolLatencyChart: React.FC<BreakdownProps<ToolLatencyStat>> = ({ items, loading, error, onRetry }) => {
  const rows = (items ?? []).filter((t) => t.calls > 0 || t.error_count > 0);
  const height = Math.max(160, rows.length * 44 + 30);
  return (
    <ChartCard
      title="Công cụ Lavi gọi"
      subtitle="Có số lỗi màu đỏ là công cụ đó hỏng; thanh dài là chậm"
      info={`${GLOSSARY.toolLatency} ${GLOSSARY.latencyPercentiles} Lấy từ tool_durations của từng trace (trace cũ trước TASK-43 không có nên bị bỏ qua). Lỗi đếm theo mã MCP_<TOOL>_FAILED.`}
      ariaLabel="Biểu đồ thanh ngang độ trễ P50 và P95 theo tool"
      loading={loading}
      error={error}
      onRetry={onRetry}
      isEmpty={!loading && !error && rows.length === 0}
      emptyText="Chưa có lần gọi tool nào trong khoảng này"
      height={height}
      table={
        <table className="w-full border-collapse text-left text-xs">
          <thead className="bg-muted text-muted-foreground">
            <tr>
              <th className="px-3 py-2">Tool</th>
              <th className="px-3 py-2 text-right">Lần gọi</th>
              <th className="px-3 py-2 text-right">P50</th>
              <th className="px-3 py-2 text-right">P95</th>
              <th className="px-3 py-2 text-right">Lỗi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border tabular-nums">
            {rows.map((t) => (
              <tr key={t.tool_name}>
                <td className="px-3 py-1.5 font-mono">{t.tool_name}</td>
                <td className="px-3 py-1.5 text-right">{t.calls}</td>
                <td className="px-3 py-1.5 text-right">{formatMs(t.p50_ms)}</td>
                <td className="px-3 py-1.5 text-right">{formatMs(t.p95_ms)}</td>
                <td className="px-3 py-1.5 text-right">{t.error_count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      }
    >
      <div className="mb-2"><ChartLegend items={[{ label: 'P50', color: chartColors.series[0] }, { label: 'P95', color: chartColors.series[1] }]} /></div>
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 12, left: 0, bottom: 0 }} barGap={2}>
          <CartesianGrid {...gridProps} horizontal={false} vertical />
          <XAxis type="number" {...axisProps} tickFormatter={formatMsAxis} />
          <YAxis
            type="category"
            dataKey="tool_name"
            {...axisProps}
            width={180}
            tick={(props: { x?: number | string; y?: number | string; payload?: { value?: unknown; index?: number } }) => {
              const t = rows[props.payload?.index ?? -1];
              return (
                <g transform={`translate(${props.x ?? 0},${props.y ?? 0})`}>
                  <text x={-6} y={-3} textAnchor="end" fill={chartColors.foreground} fontSize={10.5}>
                    {toolLabel(String(props.payload?.value ?? ''))}
                  </text>
                  <text x={-6} y={11} textAnchor="end" fill={t?.error_count ? chartColors.danger : chartColors.axis} fontSize={10}>
                    {t ? `${t.calls} lần · ${t.error_count} lỗi` : ''}
                  </text>
                </g>
              );
            }}
          />
          <Tooltip
            cursor={{ fill: chartColors.cursor }}
            content={(args: ToolTooltipArgs) => {
              const t = args.active ? args.payload?.[0]?.payload : undefined;
              if (!t) return null;
              return (
                <ChartTooltipBox
                  title={`${toolLabel(t.tool_name)} (${t.tool_name})`}
                  rows={[
                    { label: 'P50', value: formatMs(t.p50_ms), color: chartColors.series[0] },
                    { label: 'P95', value: formatMs(t.p95_ms), color: chartColors.series[1], emphasis: true },
                    { label: 'Lần gọi', value: String(t.calls) },
                    { label: 'Lỗi', value: String(t.error_count) },
                  ]}
                />
              );
            }}
          />
          <Bar dataKey="p50_ms" fill={chartColors.series[0]} radius={[0, 3, 3, 0]} barSize={10} isAnimationActive={false} />
          <Bar dataKey="p95_ms" fill={chartColors.series[1]} radius={[0, 3, 3, 0]} barSize={10} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </ChartCard>
  );
};

const ERROR_HINT: Record<string, string> = {
  GEMINI_HTTP_429: 'Hết lượt gọi Gemini (429)',
  GEMINI_HTTP_503: 'Gemini quá tải (503)',
  GEMINI_TIMEOUT: 'Gemini trả lời quá lâu',
  GEMINI_UPSTREAM_ERROR: 'Gemini lỗi, không rõ mã',
  CIRCUIT_OPEN_OR_UNAVAILABLE: 'Circuit mở hoặc thiếu khoá Gemini',
  UNEXPECTED_ERROR: 'Lỗi ngoài dự kiến trong vòng ReAct',
  INTERNAL: 'Lỗi nội bộ',
};

function errorHint(code: string): string {
  if (ERROR_HINT[code]) return ERROR_HINT[code];
  const http = /^GEMINI_HTTP_(\d+)$/.exec(code);
  if (http) return `Gemini trả lỗi ${http[1]}`;
  const m = /^MCP_(.+)_FAILED$/.exec(code);
  if (m) return `Tool ${m[1].toLowerCase()} lỗi`;
  return '';
}

/** Bảng lỗi theo mã, có thanh tỷ lệ trong từng dòng. */
export const ErrorBreakdownTable: React.FC<BreakdownProps<ErrorBreakdownItem> & { totalRequests: number }> = ({
  items,
  loading,
  error,
  onRetry,
  totalRequests,
}) => {
  const rows = items ?? [];
  const max = Math.max(1, ...rows.map((r) => r.count));
  const total = rows.reduce((s, r) => s + r.count, 0);
  return (
    <ChartCard
      title="Lỗi theo mã"
      subtitle={total > 0 ? `${total.toLocaleString('vi-VN')} lượt có mã lỗi` : 'Theo error_code của trace'}
      info="Đếm trace có error_code trong khoảng đang chọn. Lỗi Gemini/tool thường rẽ sang chế độ offline nên cũng được tính ở ô Trả lời được."
      ariaLabel="Bảng số lỗi theo mã lỗi"
      loading={loading}
      error={error}
      onRetry={onRetry}
      isEmpty={!loading && !error && rows.length === 0}
      emptyText="Không có lỗi nào trong khoảng này"
      height={160}
    >
      <table className="w-full border-collapse text-left text-xs">
        <thead className="text-muted-foreground">
          <tr className="border-b border-border">
            <th className="py-2 pr-3 font-semibold">Mã lỗi</th>
            <th className="py-2 pr-3 font-semibold">Tỷ lệ</th>
            <th className="py-2 text-right font-semibold">Số lượt</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border tabular-nums">
          {rows.map((r) => (
            <tr key={r.error_code}>
              <td className="py-2 pr-3">
                <div className="font-mono text-[11px] text-foreground">{r.error_code}</div>
                <div className="text-[10px] text-muted-foreground">{errorHint(r.error_code)}</div>
              </td>
              <td className="w-[40%] py-2 pr-3">
                <div className="h-2 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
                  <div className="h-full rounded-full" style={{ width: `${(r.count / max) * 100}%`, background: chartColors.danger }} />
                </div>
                <div className="mt-0.5 text-[10px] text-muted-foreground">
                  {formatPct(totalRequests > 0 ? (r.count / totalRequests) * 100 : null)} tổng request
                </div>
              </td>
              <td className="py-2 text-right font-semibold text-foreground">{r.count.toLocaleString('vi-VN')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </ChartCard>
  );
};
