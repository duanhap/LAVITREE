import React, { useMemo } from 'react';
import { GLOSSARY } from '@/features/admin/glossary/glossary';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ChartCard, ChartLegend, ChartTooltipBox, axisProps, chartColors, gridProps } from '@/components/charts';
import type { TimeseriesPoint, TimeseriesResponse } from './types';
import { formatUsd, formatUsdAxis } from '@/components/charts';
import { formatBucketRange, formatBucketTick, formatCompact, formatMs, formatMsAxis, gapBridgeLineProps, hasInteriorGap } from './monitoringUtils';

const GAP_NOTE = 'nét đứt mờ: giờ không có request';

const CHART_HEIGHT = 230;
const DRILL_HINT = 'Bấm để xem trace trong khung giờ này';

export interface ChartRow extends TimeseriesPoint {
  label: string;
  rangeLabel: string;
  input_uncached: number;
}

export function toChartRows(data: TimeseriesResponse | undefined): ChartRow[] {
  if (!data) return [];
  return data.series.map((p) => ({
    ...p,
    label: formatBucketTick(p.bucket_start, data.bucket),
    rangeLabel: formatBucketRange(p.bucket_start, data.bucket_seconds),
    input_uncached: Math.max(0, p.input_tokens - p.cached_tokens),
  }));
}

interface TimeseriesChartProps {
  rows: ChartRow[];
  data: TimeseriesResponse | undefined;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onDrilldown?: (row: ChartRow) => void;
}

type ClickState = { activeTooltipIndex?: number | string | null } | null | undefined;

function useDrillHandler(rows: ChartRow[], onDrilldown?: (row: ChartRow) => void) {
  return (state: ClickState) => {
    if (!onDrilldown || !state || state.activeTooltipIndex === undefined || state.activeTooltipIndex === null) return;
    const row = rows[Number(state.activeTooltipIndex)];
    if (row && row.requests > 0) onDrilldown(row);
  };
}

type TooltipArgs = { active?: boolean; payload?: ReadonlyArray<{ payload?: ChartRow }> };

const rowOf = (args: TooltipArgs): ChartRow | undefined => (args.active ? args.payload?.[0]?.payload : undefined);

const xAxis = (rows: ChartRow[]) => (
  <XAxis dataKey="label" {...axisProps} interval="preserveStartEnd" minTickGap={18} height={24} />
);

const emptyOf = (rows: ChartRow[]) => rows.every((r) => r.requests === 0);

// ---------------------------------------------------------------------------- Traffic

const TRAFFIC_SERIES = [
  { key: 'ok', label: 'Thành công', color: chartColors.series[0] },
  { key: 'phi_blocked', label: 'Chặn PHI', color: chartColors.series[2] },
  { key: 'offline', label: 'Offline', color: chartColors.series[1] },
  { key: 'errors_online', label: 'Lỗi', color: chartColors.danger },
] as const;

export const TrafficChart: React.FC<TimeseriesChartProps> = ({ rows, loading, error, onRetry, onDrilldown }) => {
  const handleClick = useDrillHandler(rows, onDrilldown);
  return (
    <ChartCard
      title="Lượt hỏi theo kết quả"
      subtitle="Cột có màu đỏ hoặc cam là lúc có lỗi. Bấm cột để xem các lượt hỏi đó"
      info="Các nhóm rời nhau: offline (kể cả offline có mã lỗi), lỗi không qua offline, chặn PHI, còn lại là thành công. Bấm một cột để mở danh sách trace đúng khung giờ."
      ariaLabel="Biểu đồ cột chồng số request theo thời gian"
      loading={loading}
      error={error}
      onRetry={onRetry}
      isEmpty={!loading && !error && emptyOf(rows)}
      emptyText="Chưa có request nào trong khoảng này"
      height={CHART_HEIGHT}
      table={<SeriesTable rows={rows} columns={[['Request', (r) => r.requests], ['Thành công', (r) => r.ok], ['Offline', (r) => r.offline], ['Lỗi', (r) => r.errors_online], ['Chặn PHI', (r) => r.phi_blocked], ['Trúng cache', (r) => r.cache_hits]]} />}
    >
      <div className="mb-2"><ChartLegend items={TRAFFIC_SERIES.map((s) => ({ label: s.label, color: s.color }))} /></div>
      <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
        <BarChart data={rows} onClick={handleClick} style={{ cursor: onDrilldown ? 'pointer' : undefined }} margin={{ top: 4, right: 4, left: -6, bottom: 0 }}>
          <CartesianGrid {...gridProps} />
          {xAxis(rows)}
          <YAxis {...axisProps} allowDecimals={false} width={44} />
          <Tooltip
            cursor={{ fill: chartColors.cursor }}
            content={(args: TooltipArgs) => {
              const r = rowOf(args);
              if (!r) return null;
              return (
                <ChartTooltipBox
                  title={r.rangeLabel}
                  rows={[
                    { label: 'Request', value: String(r.requests), emphasis: true },
                    ...TRAFFIC_SERIES.map((s) => ({ label: s.label, value: String(r[s.key]), color: s.color })),
                    { label: 'Trúng cache', value: String(r.cache_hits) },
                  ]}
                  hint={r.requests > 0 ? DRILL_HINT : undefined}
                />
              );
            }}
          />
          {TRAFFIC_SERIES.map((s, i) => (
            <Bar
              key={s.key}
              dataKey={s.key}
              stackId="traffic"
              fill={s.color}
              radius={i === TRAFFIC_SERIES.length - 1 ? [3, 3, 0, 0] : undefined}
              isAnimationActive={false}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </ChartCard>
  );
};

// ---------------------------------------------------------------------------- Latency

export const LatencyChart: React.FC<TimeseriesChartProps> = ({ rows, data, loading, error, onRetry, onDrilldown }) => {
  const handleClick = useDrillHandler(rows, onDrilldown);
  const series = [
    { key: 'p50_ms', label: 'P50', color: chartColors.series[0] },
    { key: 'p95_ms', label: 'P95', color: chartColors.series[1] },
    { key: 'p99_ms', label: 'P99', color: chartColors.series[2] },
  ] as const;
  const gaps = series.some((s) => hasInteriorGap(rows.map((r) => r[s.key])));
  return (
    <ChartCard
      title="Độ trễ"
      subtitle={`P50 / P95 / P99, tính tới lúc trả lời xong${gaps ? `; ${GAP_NOTE}` : ''}`}
      info={`${GLOSSARY.latencyPercentiles} Tính mọi trace (kể cả cache, offline). P95 chỉ trace qua Gemini trong cả khoảng: ${formatMs(data?.p95_ms_llm_only)}. Khung không có request: đường chính bị ngắt; nét đứt mờ cùng màu chỉ nối cho dễ nhìn, không phải số liệu. Bấm một điểm để mở trace đúng khung giờ.`}
      ariaLabel="Biểu đồ đường phân vị độ trễ theo thời gian"
      loading={loading}
      error={error}
      onRetry={onRetry}
      isEmpty={!loading && !error && emptyOf(rows)}
      height={CHART_HEIGHT}
      table={<SeriesTable rows={rows} columns={[['Request', (r) => r.requests], ['P50', (r) => formatMs(r.p50_ms)], ['P95', (r) => formatMs(r.p95_ms)], ['P99', (r) => formatMs(r.p99_ms)]]} />}
    >
      <div className="mb-2"><ChartLegend items={series.map((s) => ({ label: s.label, color: s.color }))} /></div>
      <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
        <LineChart data={rows} onClick={handleClick} style={{ cursor: onDrilldown ? 'pointer' : undefined }} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid {...gridProps} />
          {xAxis(rows)}
          <YAxis {...axisProps} width={50} tickFormatter={formatMsAxis} />
          <Tooltip
            cursor={{ stroke: chartColors.axis, strokeDasharray: '3 3' }}
            content={(args: TooltipArgs) => {
              const r = rowOf(args);
              if (!r) return null;
              return (
                <ChartTooltipBox
                  title={r.rangeLabel}
                  rows={[
                    ...series.map((s) => ({ label: s.label, value: formatMs(r[s.key]), color: s.color, emphasis: s.key === 'p95_ms' })),
                    { label: 'Request', value: String(r.requests) },
                  ]}
                  note={r.requests === 0 ? 'Không có request' : undefined}
                  hint={r.requests > 0 ? DRILL_HINT : undefined}
                />
              );
            }}
          />
          {/* Nét đứt mờ nằm dưới, nối qua khung trống; đường chính giữ nguyên (ngắt ở khung trống, có chấm) */}
          {series.map((s) => (
            <Line key={`${s.key}-gap`} {...gapBridgeLineProps(s.key, s.color)} />
          ))}
          {series.map((s) => (
            <Line
              key={s.key}
              type="monotone"
              dataKey={s.key}
              stroke={s.color}
              strokeWidth={s.key === 'p95_ms' ? 2.25 : 1.75}
              dot={rows.length <= 30 ? { r: 2 } : false}
              activeDot={{ r: 4 }}
              connectNulls={false}
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </ChartCard>
  );
};

// ---------------------------------------------------------------------------- TTFT

export const TtftChart: React.FC<TimeseriesChartProps> = ({ rows, data, loading, error, onRetry, onDrilldown }) => {
  const slo = data?.target_latency_ms ?? 3000;
  const handleClick = useDrillHandler(rows, onDrilldown);
  const series = [
    { key: 'ttft_p50_ms', label: 'TTFT P50', color: chartColors.series[0] },
    { key: 'ttft_p95_ms', label: 'TTFT P95', color: chartColors.series[1] },
  ] as const;
  const gaps = series.some((s) => hasInteriorGap(rows.map((r) => r[s.key])));
  return (
    <ChartCard
      title="Chờ chữ đầu tiên (TTFT)"
      subtitle={`Đường nằm trên nét đứt đỏ (${formatMs(slo)}) là đang chậm${gaps ? `; ${GAP_NOTE}` : ''}`}
      info={`${GLOSSARY.ttft} Chỉ tính trace đi qua Gemini thật. Trace trả từ cache và trace offline có TTFT gần 0 nên bị loại, tránh kéo phân vị xuống sai.`}
      ariaLabel="Biểu đồ đường TTFT P50 và P95 theo thời gian"
      loading={loading}
      error={error}
      onRetry={onRetry}
      isEmpty={!loading && !error && rows.every((r) => r.ttft_p50_ms === null)}
      emptyText="Chưa có trace đi qua Gemini trong khoảng này"
      height={CHART_HEIGHT}
      table={<SeriesTable rows={rows} columns={[['TTFT P50', (r) => formatMs(r.ttft_p50_ms)], ['TTFT P95', (r) => formatMs(r.ttft_p95_ms)]]} />}
    >
      <div className="mb-2"><ChartLegend items={[...series.map((s) => ({ label: s.label, color: s.color })), { label: 'SLO', color: chartColors.danger, dashed: true }]} /></div>
      <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
        <LineChart data={rows} onClick={handleClick} style={{ cursor: onDrilldown ? 'pointer' : undefined }} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid {...gridProps} />
          {xAxis(rows)}
          <YAxis {...axisProps} width={50} tickFormatter={formatMsAxis} domain={[0, (max: number) => Math.max(max, slo * 1.15)]} />
          <ReferenceLine y={slo} stroke={chartColors.danger} strokeDasharray="6 4" strokeWidth={1.5} ifOverflow="extendDomain" />
          <Tooltip
            cursor={{ stroke: chartColors.axis, strokeDasharray: '3 3' }}
            content={(args: TooltipArgs) => {
              const r = rowOf(args);
              if (!r) return null;
              return (
                <ChartTooltipBox
                  title={r.rangeLabel}
                  rows={series.map((s) => ({ label: s.label, value: formatMs(r[s.key]), color: s.color }))}
                  note="Không tính cache/offline"
                />
              );
            }}
          />
          {series.map((s) => (
            <Line key={`${s.key}-gap`} {...gapBridgeLineProps(s.key, s.color)} />
          ))}
          {series.map((s) => (
            <Line
              key={s.key}
              type="monotone"
              dataKey={s.key}
              stroke={s.color}
              strokeWidth={2}
              dot={rows.length <= 30 ? { r: 2 } : false}
              connectNulls={false}
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </ChartCard>
  );
};

// ---------------------------------------------------------------------------- Token & chi phí

export const TokenCostChart: React.FC<TimeseriesChartProps> = ({ rows, data, loading, error, onRetry }) => {
  const costOn = !!data?.cost_configured;
  const series = [
    { key: 'input_uncached', label: 'Vào (trừ cached)', color: chartColors.series[0] },
    { key: 'cached_tokens', label: 'Cached', color: chartColors.series[2] },
    { key: 'output_tokens', label: 'Ra', color: chartColors.series[1] },
  ] as const;
  const legend: Array<{ label: string; color: string }> = series.map((s) => ({ label: s.label, color: s.color }));
  if (costOn) legend.push({ label: 'Chi phí (USD)', color: chartColors.foreground });
  return (
    <ChartCard
      title="Token & chi phí"
      subtitle={costOn ? 'Token theo khung, đường chi phí ở trục phải' : 'Chưa cấu hình đơn giá: chỉ hiện token'}
      info={`${GLOSSARY.token} ${GLOSSARY.cost} Chi tiết: input_tokens của Gemini đã gồm cached_tokens nên cột 'Vào' trừ phần cached. Chi phí = (vào − cached) × giá vào + cached × giá cached + (ra + thinking) × giá ra.`}
      ariaLabel="Biểu đồ cột chồng token vào, cached, ra và đường chi phí"
      loading={loading}
      error={error}
      onRetry={onRetry}
      isEmpty={!loading && !error && rows.every((r) => r.input_tokens + r.output_tokens === 0)}
      emptyText="Chưa có token nào trong khoảng này"
      height={CHART_HEIGHT}
      table={<SeriesTable rows={rows} columns={[['Vào', (r) => r.input_tokens.toLocaleString('vi-VN')], ['Cached', (r) => r.cached_tokens.toLocaleString('vi-VN')], ['Ra', (r) => r.output_tokens.toLocaleString('vi-VN')], ['Chi phí', (r) => (costOn ? formatUsd(r.est_cost_usd) : '—')]]} />}
    >
      <div className="mb-2"><ChartLegend items={legend} /></div>
      <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
        <ComposedChart data={rows} margin={{ top: 4, right: costOn ? 4 : 8, left: 0, bottom: 0 }}>
          <CartesianGrid {...gridProps} />
          {xAxis(rows)}
          <YAxis yAxisId="tokens" {...axisProps} width={52} tickFormatter={formatCompact} />
          {costOn && <YAxis yAxisId="cost" orientation="right" {...axisProps} width={56} tickFormatter={(v: number) => formatUsdAxis(v)} />}
          <Tooltip
            cursor={{ fill: chartColors.cursor }}
            content={(args: TooltipArgs) => {
              const r = rowOf(args);
              if (!r) return null;
              return (
                <ChartTooltipBox
                  title={r.rangeLabel}
                  rows={[
                    ...series.map((s) => ({ label: s.label, value: r[s.key].toLocaleString('vi-VN'), color: s.color })),
                    { label: 'Chi phí', value: costOn ? formatUsd(r.est_cost_usd) : 'Chưa cấu hình đơn giá', emphasis: true },
                  ]}
                />
              );
            }}
          />
          {series.map((s, i) => (
            <Bar
              key={s.key}
              yAxisId="tokens"
              dataKey={s.key}
              stackId="tokens"
              fill={s.color}
              radius={i === series.length - 1 ? [3, 3, 0, 0] : undefined}
              isAnimationActive={false}
            />
          ))}
          {costOn && (
            <Line yAxisId="cost" type="monotone" dataKey="est_cost_usd" stroke={chartColors.foreground} strokeWidth={1.75} dot={false} connectNulls={false} isAnimationActive={false} />
          )}
        </ComposedChart>
      </ResponsiveContainer>
    </ChartCard>
  );
};

// ---------------------------------------------------------------------------- Bảng thay thế

const SeriesTable: React.FC<{ rows: ChartRow[]; columns: Array<[string, (r: ChartRow) => React.ReactNode]> }> = ({ rows, columns }) => {
  const visible = useMemo(() => rows.filter((r) => r.requests > 0).reverse(), [rows]);
  return (
    <table className="w-full border-collapse text-left text-xs">
      <thead className="sticky top-0 bg-muted text-muted-foreground">
        <tr>
          <th className="px-3 py-2 font-semibold">Khung giờ</th>
          {columns.map(([h]) => (
            <th key={h} className="px-3 py-2 text-right font-semibold">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-border tabular-nums">
        {visible.map((r) => (
          <tr key={r.bucket_start}>
            <td className="whitespace-nowrap px-3 py-1.5">{r.rangeLabel}</td>
            {columns.map(([h, fn]) => (
              <td key={h} className="px-3 py-1.5 text-right">
                {fn(r)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
};
