import React, { useEffect, useMemo, useState } from 'react';
import { GLOSSARY } from '@/features/admin/glossary/glossary';
import { Link } from 'react-router-dom';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ExternalLink, TriangleAlert } from 'lucide-react';
import { ChartCard, ChartLegend, ChartTooltipBox, axisProps, chartColors, gridProps } from '@/components/charts';
import { formatBucketRange, formatBucketTick, formatMs, formatMsAxis } from '@/features/admin/monitoring/monitoringUtils';
import { cn } from '@/lib/utils';
import type { VisionStats, VisionTimeseriesPoint } from './types';
import {
  EXPERT_EMPTY_TEXT,
  expertWindowLabel,
  accuracyView,
  classLabels,
  classShiftTone,
  confusionLink,
  driftView,
  formatConfidence,
  formatDeltaPoints,
  formatRate,
  shortClassName,
  truncateLabel,
} from './visionUtils';

const CHART_HEIGHT = 220;

/** Màn hẹp (< 640 px): trục tên lớp hẹp lại để còn chỗ cho thanh. */
function useNarrow(): boolean {
  const query = '(max-width: 639px)';
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = () => setNarrow(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);
  return narrow;
}

type TickProps = { x?: number | string; y?: number | string; payload?: { value?: unknown; index?: number } };

/** Nhãn trục tên lớp một dòng, cắt gọn; `emphasis` tô đậm lớp cần chú ý; `prefix` (▲▼★) đứng trước. */
function classTick(maxChars: number, style: (index: number) => { prefix?: string; emphasis?: boolean }) {
  const ClassTick = (props: TickProps) => {
    const index = props.payload?.index ?? -1;
    const { prefix = '', emphasis = false } = style(index);
    const text = truncateLabel(`${prefix}${String(props.payload?.value ?? '')}`, maxChars);
    return (
      <text
        x={Number(props.x ?? 0) - 4}
        y={Number(props.y ?? 0)}
        dy={4}
        textAnchor="end"
        fontSize={11}
        fill={emphasis ? chartColors.foreground : chartColors.axis}
        fontWeight={emphasis ? 600 : 400}
      >
        <title>{`${prefix}${String(props.payload?.value ?? '')}`}</title>
        {text}
      </text>
    );
  };
  return ClassTick;
}

export interface VisionRow extends VisionTimeseriesPoint {
  label: string;
  rangeLabel: string;
  /** Lỗi hệ thống (AI không trả lời, lưu trữ, nội bộ). */
  sys_errors: number;
}

export function toVisionRows(data: VisionStats | undefined): VisionRow[] {
  if (!data) return [];
  return data.timeseries.map((p) => ({
    ...p,
    label: formatBucketTick(p.bucket_start, data.bucket),
    rangeLabel: formatBucketRange(p.bucket_start, data.bucket_seconds),
    sys_errors: p.ai_unavailable + p.storage_error + p.internal_error,
  }));
}

interface ChartBaseProps {
  data: VisionStats | undefined;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}

interface RowChartProps extends ChartBaseProps {
  rows: VisionRow[];
}

type TooltipArgs<T> = { active?: boolean; payload?: ReadonlyArray<{ payload?: T }> };
const rowOf = <T,>(args: TooltipArgs<T>): T | undefined => (args.active ? args.payload?.[0]?.payload : undefined);
const emptyRows = (rows: VisionRow[]) => rows.every((r) => r.requests === 0);
const xAxis = <XAxis dataKey="label" {...axisProps} interval="preserveStartEnd" minTickGap={18} height={24} />;

// ---------------------------------------------------------------------------- Kết quả theo thời gian

const OUTCOME_SERIES = [
  { key: 'confident', label: 'Chắc chắn', color: chartColors.series[0] },
  { key: 'uncertain', label: 'Chưa chắc', color: chartColors.series[1] },
  { key: 'ood', label: 'Không phải lá (OOD)', color: chartColors.series[2] },
  { key: 'invalid_image', label: 'Ảnh không hợp lệ', color: chartColors.muted },
  { key: 'sys_errors', label: 'Lỗi hệ thống', color: chartColors.danger },
] as const;

export const OutcomeChart: React.FC<RowChartProps> = ({ rows, loading, error, onRetry }) => (
  <ChartCard
    title="Kết quả theo thời gian"
    subtitle="Số lượt chẩn đoán ảnh mỗi khung, chồng theo kết quả"
    info="Chắc chắn: confidence ≥ 0,90. Chưa chắc: dưới 0,90 (trước khi đổi model ở TASK-58 là 0,70). OOD: ai-service không nhận ra lá cây. Ảnh không hợp lệ: thiếu ảnh, sai định dạng, ai-service trả 400/422. Lỗi hệ thống: ai-service không trả lời, lỗi lưu ảnh, lỗi nội bộ."
    ariaLabel="Biểu đồ cột chồng số lượt chẩn đoán ảnh theo thời gian, theo kết quả"
    loading={loading}
    error={error}
    onRetry={onRetry}
    isEmpty={!loading && !error && emptyRows(rows)}
    emptyText="Chưa có lượt chẩn đoán ảnh nào trong khoảng này"
    height={CHART_HEIGHT}
    table={
      <RowsTable
        rows={rows}
        columns={[
          ['Lượt', (r) => r.requests],
          ['Chắc chắn', (r) => r.confident],
          ['Chưa chắc', (r) => r.uncertain],
          ['OOD', (r) => r.ood],
          ['Không hợp lệ', (r) => r.invalid_image],
          ['Lỗi', (r) => r.sys_errors],
        ]}
      />
    }
  >
    <div className="mb-2">
      <ChartLegend items={OUTCOME_SERIES.map((s) => ({ label: s.label, color: s.color }))} />
    </div>
    <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
      <BarChart data={rows} margin={{ top: 4, right: 4, left: -6, bottom: 0 }}>
        <CartesianGrid {...gridProps} />
        {xAxis}
        <YAxis {...axisProps} allowDecimals={false} width={44} />
        <Tooltip
          cursor={{ fill: chartColors.cursor }}
          content={(args: TooltipArgs<VisionRow>) => {
            const r = rowOf(args);
            if (!r) return null;
            return (
              <ChartTooltipBox
                title={r.rangeLabel}
                rows={[
                  { label: 'Lượt', value: String(r.requests), emphasis: true },
                  ...OUTCOME_SERIES.map((s) => ({ label: s.label, value: String(r[s.key]), color: s.color })),
                ]}
              />
            );
          }}
        />
        {OUTCOME_SERIES.map((s, i) => (
          <Bar
            key={s.key}
            dataKey={s.key}
            stackId="outcome"
            fill={s.color}
            radius={i === OUTCOME_SERIES.length - 1 ? [3, 3, 0, 0] : undefined}
            isAnimationActive={false}
          />
        ))}
      </BarChart>
    </ResponsiveContainer>
  </ChartCard>
);

// ---------------------------------------------------------------------------- Độ trễ

export const VisionLatencyChart: React.FC<RowChartProps> = ({ rows, data, loading, error, onRetry }) => {
  const slo = data?.slo_latency_ms ?? 5000;
  const series = [
    { key: 'total_p95_ms', label: 'Nông dân chờ', color: chartColors.series[0] },
    { key: 'inference_p95_ms', label: 'Riêng model nhìn ảnh', color: chartColors.series[1] },
  ] as const;
  return (
    <ChartCard
      title="Thời gian chờ kết quả"
      subtitle={`Cột càng cao càng chậm, mục tiêu dưới ${formatMs(slo)}. Khung không có cột là không ai gửi ảnh.`}
      info={`${GLOSSARY.visionP95} Tổng thời gian đo ở Core, từ lúc nhận request đến lúc trả kết quả (gồm upload, gọi ai-service, lưu DB). Thời gian model do ai-service tự báo. Mỗi cột là P95 của khung giờ đó; khung chỉ có vài lượt thì gần như là lượt chậm nhất. Đường nét đứt là mục tiêu.`}
      ariaLabel="Biểu đồ cột thời gian nông dân chờ và thời gian riêng model theo khung giờ, có đường mục tiêu"
      loading={loading}
      error={error}
      onRetry={onRetry}
      isEmpty={!loading && !error && rows.every((r) => r.total_p95_ms === null)}
      emptyText="Chưa có lượt nào để tính độ trễ"
      height={CHART_HEIGHT}
      table={
        <RowsTable
          rows={rows}
          columns={[
            ['Lượt', (r) => r.requests],
            ['Nông dân chờ (P95)', (r) => formatMs(r.total_p95_ms)],
            ['Riêng model (P95)', (r) => formatMs(r.inference_p95_ms)],
          ]}
        />
      }
    >
      <div className="mb-2">
        <ChartLegend
          items={[
            ...series.map((s) => ({ label: s.label, color: s.color })),
            { label: `Mục tiêu ${formatMs(slo)}`, color: chartColors.danger, dashed: true },
          ]}
        />
      </div>
      <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
        <BarChart data={rows} margin={{ top: 4, right: 8, left: -6, bottom: 0 }} barGap={1}>
          <CartesianGrid {...gridProps} />
          {xAxis}
          <YAxis {...axisProps} width={48} tickFormatter={formatMsAxis} />
          <ReferenceLine y={slo} stroke={chartColors.danger} strokeDasharray="6 4" strokeWidth={1.5} ifOverflow="extendDomain" />
          <Tooltip
            cursor={{ fill: chartColors.cursor }}
            content={(args: TooltipArgs<VisionRow>) => {
              const r = rowOf(args);
              if (!r) return null;
              return (
                <ChartTooltipBox
                  title={r.rangeLabel}
                  rows={[
                    { label: 'Lượt', value: String(r.requests) },
                    ...series.map((s) => ({ label: s.label, value: formatMs(r[s.key]), color: s.color })),
                  ]}
                  note={`Mục tiêu ${formatMs(slo)}`}
                />
              );
            }}
          />
          {series.map((s) => (
            <Bar key={s.key} dataKey={s.key} fill={s.color} radius={[2, 2, 0, 0]} maxBarSize={18} isAnimationActive={false} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </ChartCard>
  );
};

// ---------------------------------------------------------------------------- Histogram confidence

export const ConfidenceHistogram: React.FC<ChartBaseProps> = ({ data, loading, error, onRetry }) => {
  const threshold = data?.uncertainty_threshold ?? 0.9;
  const bins = useMemo(
    () =>
      (data?.confidence_histogram ?? []).map((b) => ({
        ...b,
        mid: (b.from + b.to) / 2,
        label: `${formatConfidence(b.from, 1)}–${formatConfidence(b.to, 1)}`,
        below: b.to <= threshold + 1e-9,
      })),
    [data, threshold],
  );
  type Bin = (typeof bins)[number];
  const total = bins.reduce((s, b) => s + b.count, 0);
  // Cùng nguồn với thẻ "Chưa chắc chắn": số UNCERTAIN và recognized lấy từ kpis (backend bảo đảm = tổng histogram).
  const recognized = data?.kpis.recognized ?? total;
  const uncertain = data?.kpis.outcomes.uncertain ?? bins.filter((b) => b.below).reduce((s, b) => s + b.count, 0);
  return (
    <ChartCard
      title="Model tự tin tới đâu"
      subtitle={total > 0 ? `${uncertain.toLocaleString('vi-VN')} / ${recognized.toLocaleString('vi-VN')} kết quả nhận diện (${formatRate(data?.kpis.uncertain_of_recognized_pct)}) dưới ngưỡng ${formatConfidence(threshold)}` : 'Chỉ tính kết quả nhận diện được'}
      info="Histogram 10 ngăn 0–0,1 … 0,9–1,0 của confidence top-1, chỉ tính kết quả nhận diện được (chắc chắn + chưa chắc chắn; không tính OOD, ảnh lỗi, lỗi hệ thống). Phần dưới ngưỡng đúng bằng số ở thẻ Chưa chắc chắn. Vạch dọc là ngưỡng 0,90: bên trái, nông dân nhận cảnh báo &quot;chưa chắc chắn&quot;."
      ariaLabel="Histogram độ tin cậy của model, có vạch ngưỡng 0,90"
      loading={loading}
      error={error}
      onRetry={onRetry}
      isEmpty={!loading && !error && total === 0}
      emptyText="Chưa có kết quả nào nhận diện được để vẽ phân bố"
      height={CHART_HEIGHT}
      table={
        <table className="w-full border-collapse text-left text-xs">
          <thead className="sticky top-0 bg-muted text-muted-foreground">
            <tr>
              <th className="px-3 py-2">Ngăn</th>
              <th className="px-3 py-2 text-right">Số lượt</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border tabular-nums">
            {bins.map((b) => (
              <tr key={b.label}>
                <td className="px-3 py-1.5">{b.label}</td>
                <td className="px-3 py-1.5 text-right">{b.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      }
    >
      <div className="mb-2">
        <ChartLegend
          items={[
            { label: 'Chưa chắc chắn', color: chartColors.series[1] },
            { label: 'Chắc chắn', color: chartColors.series[0] },
            { label: `Ngưỡng ${formatConfidence(threshold)}`, color: chartColors.danger, dashed: true },
          ]}
        />
      </div>
      <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
        <BarChart data={bins} margin={{ top: 4, right: 8, left: -6, bottom: 0 }} barCategoryGap={2}>
          <CartesianGrid {...gridProps} />
          <XAxis
            type="number"
            dataKey="mid"
            domain={[0, 1]}
            ticks={[0, 0.2, 0.4, 0.6, 0.8, 1]}
            tickFormatter={(v: number) => formatConfidence(v, 1)}
            {...axisProps}
            height={24}
          />
          <YAxis {...axisProps} allowDecimals={false} width={44} />
          <ReferenceLine x={threshold} stroke={chartColors.danger} strokeDasharray="6 4" strokeWidth={1.5} />
          <Tooltip
            cursor={{ fill: chartColors.cursor }}
            content={(args: TooltipArgs<Bin>) => {
              const b = rowOf(args);
              if (!b) return null;
              return (
                <ChartTooltipBox
                  title={`Confidence ${b.label}`}
                  rows={[
                    { label: 'Số lượt', value: String(b.count), emphasis: true },
                    { label: 'Tỷ lệ', value: formatRate(total > 0 ? (b.count * 100) / total : null) },
                  ]}
                />
              );
            }}
          />
          <Bar dataKey="count" radius={[3, 3, 0, 0]} isAnimationActive={false}>
            {bins.map((b) => (
              <Cell key={b.label} fill={b.below ? chartColors.series[1] : chartColors.series[0]} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </ChartCard>
  );
};

// ---------------------------------------------------------------------------- Confidence trung vị theo thời gian

export const MedianConfidenceChart: React.FC<RowChartProps> = ({ rows, data, loading, error, onRetry }) => {
  const drift = data?.drift;
  const view = driftView(drift);
  const bandMin = drift?.baseline_band_min ?? null;
  const bandMax = drift?.baseline_band_max ?? null;
  const baseline = drift?.baseline_median_confidence ?? null;
  const values = rows.map((r) => r.median_confidence).filter((v): v is number => v !== null);
  const lo = Math.min(...values, bandMin ?? 1, baseline ?? 1);
  const yMin = Number.isFinite(lo) ? Math.max(0, Math.floor((lo - 0.05) * 10) / 10) : 0;
  return (
    <ChartCard
      title="Độ tự tin theo thời gian"
      subtitle={<span className={cn(view.tone === 'bad' && 'font-medium text-destructive')}>{view.headline}</span>}
      info="Trung vị confidence của các kết quả nhận diện được (chắc chắn + chưa chắc chắn) trong từng khung. Vùng tô là dải trung vị theo tuần của 4 tuần trước (thấp nhất – cao nhất), đường nét đứt là trung bình 4 tuần đó. Rơi khỏi dải là dấu hiệu drift (đổi mùa vụ, cây mới, ảnh khác kiểu)."
      ariaLabel="Biểu đồ đường confidence trung vị theo thời gian, kèm vùng baseline 4 tuần"
      loading={loading}
      error={error}
      onRetry={onRetry}
      isEmpty={!loading && !error && values.length === 0}
      emptyText="Chưa có kết quả nhận diện nào trong khoảng này"
      height={CHART_HEIGHT}
      table={
        <RowsTable
          rows={rows}
          columns={[
            ['Lượt', (r) => r.requests],
            ['Trung vị', (r) => formatConfidence(r.median_confidence)],
          ]}
        />
      }
    >
      <div className="mb-2">
        <ChartLegend
          items={[
            { label: 'Trung vị mỗi khung', color: chartColors.series[0] },
            ...(bandMin !== null && bandMax !== null ? [{ label: 'Dải 4 tuần trước', color: chartColors.muted }] : []),
            ...(baseline !== null ? [{ label: `TB 4 tuần ${formatConfidence(baseline)}`, color: chartColors.axis, dashed: true }] : []),
          ]}
        />
      </div>
      <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
        <ComposedChart data={rows} margin={{ top: 4, right: 8, left: -6, bottom: 0 }}>
          <CartesianGrid {...gridProps} />
          {xAxis}
          <YAxis {...axisProps} width={40} domain={[yMin, 1]} tickFormatter={(v: number) => formatConfidence(v, 1)} />
          {bandMin !== null && bandMax !== null && (
            <ReferenceArea y1={bandMin} y2={bandMax} fill={chartColors.muted} fillOpacity={0.35} stroke="none" ifOverflow="extendDomain" />
          )}
          {baseline !== null && (
            <ReferenceLine y={baseline} stroke={chartColors.axis} strokeDasharray="6 4" strokeWidth={1.25} ifOverflow="extendDomain" />
          )}
          <Tooltip
            cursor={{ stroke: chartColors.axis, strokeDasharray: '3 3' }}
            content={(args: TooltipArgs<VisionRow>) => {
              const r = rowOf(args);
              if (!r) return null;
              return (
                <ChartTooltipBox
                  title={r.rangeLabel}
                  rows={[
                    { label: 'Trung vị', value: formatConfidence(r.median_confidence), color: chartColors.series[0], emphasis: true },
                    { label: 'Lượt', value: String(r.requests) },
                  ]}
                  note={baseline !== null ? `TB 4 tuần trước ${formatConfidence(baseline)}` : undefined}
                />
              );
            }}
          />
          <Line
            type="linear"
            dataKey="median_confidence"
            stroke={chartColors.series[0]}
            strokeWidth={2}
            dot={{ r: 3, fill: chartColors.series[0], strokeWidth: 0 }}
            connectNulls
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </ChartCard>
  );
};

// ---------------------------------------------------------------------------- Phân bố lớp dự đoán

export const ClassDistributionChart: React.FC<ChartBaseProps> = ({ data, loading, error, onRetry }) => {
  const dist = data?.class_distribution;
  const shift = data?.drift.class_shift_score ?? null;
  const narrow = useNarrow();
  const rows = useMemo(() => {
    const base = (dist?.classes ?? []).map((c) => ({ ...c, name: shortClassName(c.disease_name, c.class_code), plant: c.plant_name ?? '' }));
    const labels = classLabels(base);
    return base.map((c, i) => ({ ...c, name: labels[i], baseline: c.baseline_pct ?? 0, tone: classShiftTone(c) }));
  }, [dist]);
  type Row = (typeof rows)[number];
  const shifted = rows.filter((r) => r.tone !== 'flat');
  const height = Math.max(160, rows.length * 26 + 16);
  return (
    <ChartCard
      title="Phân bố lớp dự đoán"
      subtitle={
        <>
          {rows.length > 0 ? `Top ${rows.length} lớp kỳ này` : 'Các lớp kỳ này'} so với 4 tuần trước kỳ
          {shift !== null && (
            <>
              {' '}
              · độ lệch phân bố (JS, tuần này) <span className="font-semibold tabular-nums text-foreground">{formatConfidence(shift, 3)}</span>
            </>
          )}
        </>
      }
      info="Tỷ lệ % của từng lớp (model đoán top-1, không tính OOD) trong kỳ, cạnh tỷ lệ của cùng lớp ở 4 tuần ngay trước kỳ. Lớp tô màu nổi là lớp tăng/giảm từ 5 điểm % trở lên, hoặc lớp mới (4 tuần trước không có). Độ lệch phân bố là khoảng cách Jensen–Shannon (log2, 0 = giống hệt, 1 = khác hẳn) giữa 7 ngày gần nhất và 4 tuần trước."
      ariaLabel="Biểu đồ thanh ngang tỷ lệ các lớp bệnh được dự đoán, kỳ này so với baseline"
      loading={loading}
      error={error}
      onRetry={onRetry}
      isEmpty={!loading && !error && rows.length === 0}
      emptyText="Chưa có lớp nào được dự đoán trong khoảng này"
      height={height}
      table={
        <table className="w-full border-collapse text-left text-xs">
          <thead className="sticky top-0 bg-muted text-muted-foreground">
            <tr>
              <th className="px-3 py-2">Lớp</th>
              <th className="px-3 py-2 text-right">Kỳ này</th>
              <th className="px-3 py-2 text-right">4 tuần trước</th>
              <th className="px-3 py-2 text-right">Chênh</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border tabular-nums">
            {rows.map((r) => (
              <tr key={r.class_code}>
                <td className="px-3 py-1.5">
                  {r.name} <span className="text-muted-foreground">{r.plant}</span>
                </td>
                <td className="px-3 py-1.5 text-right">{formatRate(r.pct)} ({r.count})</td>
                <td className="px-3 py-1.5 text-right">{formatRate(r.baseline_pct)}</td>
                <td className="px-3 py-1.5 text-right">{formatDeltaPoints(r.delta_pct)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      }
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <ChartLegend
          items={[
            { label: 'Kỳ này', color: chartColors.series[0] },
            { label: 'Đổi mạnh (≥ 5 điểm %)', color: chartColors.series[2] },
            { label: '4 tuần trước', color: chartColors.muted },
          ]}
        />
        {shifted.length > 0 && (
          <span className="text-[11px] text-muted-foreground">{shifted.length} lớp đổi mạnh</span>
        )}
      </div>
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 12, left: 0, bottom: 0 }} barGap={1} barCategoryGap={5}>
          <CartesianGrid {...gridProps} vertical horizontal={false} />
          <XAxis type="number" {...axisProps} tickFormatter={(v: number) => `${v}%`} height={20} />
          <YAxis
            type="category"
            dataKey="name"
            {...axisProps}
            width={narrow ? 112 : 188}
            interval={0}
            tick={classTick(narrow ? 16 : 28, (i) => {
              const tone = rows[i]?.tone;
              return {
                prefix: tone === 'up' ? '▲ ' : tone === 'down' ? '▼ ' : tone === 'new' ? '★ ' : '',
                emphasis: !!tone && tone !== 'flat',
              };
            })}
          />
          <Tooltip
            cursor={{ fill: chartColors.cursor }}
            content={(args: TooltipArgs<Row>) => {
              const r = rowOf(args);
              if (!r) return null;
              const toneText = r.tone === 'up' ? 'Tăng mạnh' : r.tone === 'down' ? 'Giảm mạnh' : r.tone === 'new' ? 'Lớp mới so với 4 tuần trước' : undefined;
              return (
                <ChartTooltipBox
                  title={`${r.name}${r.plant ? ` · ${r.plant}` : ''}`}
                  rows={[
                    { label: 'Kỳ này', value: `${formatRate(r.pct)} (${r.count} lượt)`, color: chartColors.series[0], emphasis: true },
                    { label: '4 tuần trước', value: `${formatRate(r.baseline_pct)} (${r.baseline_count})`, color: chartColors.muted },
                    { label: 'Chênh', value: formatDeltaPoints(r.delta_pct) },
                  ]}
                  note={toneText}
                />
              );
            }}
          />
          <Bar dataKey="pct" radius={[0, 3, 3, 0]} isAnimationActive={false} barSize={9}>
            {rows.map((r) => (
              <Cell key={r.class_code} fill={r.tone === 'flat' ? chartColors.series[0] : chartColors.series[2]} />
            ))}
          </Bar>
          <Bar dataKey="baseline" fill={chartColors.muted} radius={[0, 3, 3, 0]} isAnimationActive={false} barSize={9} />
        </BarChart>
      </ResponsiveContainer>
    </ChartCard>
  );
};

// ---------------------------------------------------------------------------- Độ chính xác theo chuyên gia

const LowSampleNote: React.FC<{ text: string }> = ({ text }) => (
  <p className="mb-2 flex items-start gap-1.5 rounded-md border border-status-confusion/30 bg-status-confusion-bg px-2 py-1 text-[11px] font-medium text-status-confusion">
    <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
    {text}
  </p>
);

export const ClassAccuracyChart: React.FC<ChartBaseProps> = ({ data, loading, error, onRetry }) => {
  const acc = data?.expert_accuracy;
  const view = accuracyView(acc);
  const rows = useMemo(
    () =>
      (acc?.per_class ?? [])
        .filter((c) => c.correct + c.incorrect > 0)
        .sort((a, b) => b.correct + b.incorrect - (a.correct + a.incorrect) || (a.accuracy_pct ?? 0) - (b.accuracy_pct ?? 0))
        .slice(0, 12)
        .map((c, _i, arr) => {
          const labels = classLabels(arr.map((x) => ({ name: shortClassName(x.disease_name, x.class_code), plant: x.class_code.split('___')[0].replace(/_/g, ' ') })));
          return { ...c, name: labels[arr.indexOf(c)], value: c.accuracy_pct ?? 0, n: c.correct + c.incorrect };
        }),
    [acc],
  );
  const narrow = useNarrow();
  type Row = (typeof rows)[number];
  const height = Math.max(150, rows.length * 24 + 16);
  return (
    <ChartCard
      title={`Độ chính xác theo lớp (${expertWindowLabel(acc)})`}
      subtitle={
        view.empty
          ? 'Theo kết luận của chuyên gia'
          : `${view.value} đúng trên ${view.sub}${(acc?.per_class.length ?? 0) > rows.length ? ` · ${rows.length} lớp nhiều ca nhất` : ''}`
      }
      info="Tính trên các ca chuyên gia đã đánh dấu Đúng/Sai trong 30 ngày qua (hoặc cả kỳ nếu kỳ dài hơn), cùng số với thẻ Đúng theo chuyên gia: % đúng = đúng / (đúng + sai). Ca &quot;chưa kết luận được&quot; không vào mẫu số. Lớp là bệnh model đoán."
      ariaLabel="Biểu đồ thanh ngang tỷ lệ model đoán đúng theo từng lớp bệnh, theo kết luận chuyên gia"
      loading={loading}
      error={error}
      onRetry={onRetry}
      isEmpty={!loading && !error && rows.length === 0}
      emptyText={view.empty ? EXPERT_EMPTY_TEXT : `Chưa có ca nào được kết luận Đúng/Sai trong ${expertWindowLabel(acc)} qua`}
      height={height}
      table={
        <table className="w-full border-collapse text-left text-xs">
          <thead className="sticky top-0 bg-muted text-muted-foreground">
            <tr>
              <th className="px-3 py-2">Lớp model đoán</th>
              <th className="px-3 py-2 text-right">Đúng</th>
              <th className="px-3 py-2 text-right">Sai</th>
              <th className="px-3 py-2 text-right">Chưa KL</th>
              <th className="px-3 py-2 text-right">% đúng</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border tabular-nums">
            {(acc?.per_class ?? []).map((c) => (
              <tr key={c.class_code}>
                <td className="px-3 py-1.5">{shortClassName(c.disease_name, c.class_code)}</td>
                <td className="px-3 py-1.5 text-right">{c.correct}</td>
                <td className="px-3 py-1.5 text-right">{c.incorrect}</td>
                <td className="px-3 py-1.5 text-right">{c.inconclusive}</td>
                <td className="px-3 py-1.5 text-right">{formatRate(c.accuracy_pct)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      }
    >
      {view.lowSample && view.note && <LowSampleNote text={view.note} />}
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 40, left: 0, bottom: 0 }} barCategoryGap={5}>
          <CartesianGrid {...gridProps} vertical horizontal={false} />
          <XAxis type="number" domain={[0, 100]} ticks={[0, 25, 50, 70, 100]} {...axisProps} tickFormatter={(v: number) => `${v}%`} height={20} />
          <YAxis
            type="category"
            dataKey="name"
            {...axisProps}
            width={narrow ? 112 : 180}
            interval={0}
            tick={classTick(narrow ? 16 : 25, (i) => ({ emphasis: (rows[i]?.value ?? 100) < 70 }))}
          />
          <ReferenceLine x={70} stroke={chartColors.danger} strokeDasharray="6 4" strokeWidth={1.25} />
          <Tooltip
            cursor={{ fill: chartColors.cursor }}
            content={(args: TooltipArgs<Row>) => {
              const r = rowOf(args);
              if (!r) return null;
              return (
                <ChartTooltipBox
                  title={r.name}
                  rows={[
                    { label: '% đúng', value: formatRate(r.accuracy_pct), emphasis: true },
                    { label: 'Đúng / Sai', value: `${r.correct} / ${r.incorrect}` },
                    { label: 'Chưa kết luận', value: String(r.inconclusive) },
                  ]}
                  note={r.correct + r.incorrect < 5 ? 'Ít ca, con số chưa đáng tin' : undefined}
                />
              );
            }}
          />
          <Bar
            dataKey="value"
            radius={[0, 3, 3, 0]}
            isAnimationActive={false}
            barSize={12}
            minPointSize={2}
            label={{
              position: 'right',
              fontSize: 11,
              fill: chartColors.axis,
              formatter: (v: unknown) => formatRate(Number(v)),
            }}
          >
            {rows.map((r) => (
              <Cell key={r.class_code} fill={r.value < 70 ? chartColors.danger : chartColors.series[0]} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </ChartCard>
  );
};

// ---------------------------------------------------------------------------- Bảng nhầm lẫn

export const ConfusionTable: React.FC<ChartBaseProps> = ({ data, loading, error, onRetry }) => {
  const acc = data?.expert_accuracy;
  const view = accuracyView(acc);
  const items = acc?.confusions ?? [];
  const others = acc?.other_diseases ?? [];
  const max = Math.max(1, ...items.map((c) => c.count));
  return (
    <ChartCard
      title={`Bảng nhầm lẫn (${expertWindowLabel(acc)})`}
      subtitle="Top cặp model đoán → chuyên gia kết luận (ca &quot;Model sai&quot;)"
      info="Mỗi dòng là một cặp (bệnh model đoán → bệnh chuyên gia chọn) trong các ca chuyên gia đánh dấu Model sai trong 30 ngày qua (hoặc cả kỳ nếu dài hơn). Bấm một dòng để mở mục Ca chuyên gia, lọc đúng các ca đó."
      ariaLabel="Bảng các cặp nhầm lẫn thường gặp giữa model và chuyên gia"
      loading={loading}
      error={error}
      onRetry={onRetry}
      isEmpty={!loading && !error && items.length === 0 && others.length === 0}
      emptyText={view.empty ? EXPERT_EMPTY_TEXT : `Chưa có ca nào chuyên gia kết luận Model sai trong ${expertWindowLabel(acc)} qua`}
      height={150}
    >
      {view.lowSample && view.note && <LowSampleNote text={view.note} />}
      {items.length > 0 && <ol className="divide-y divide-border rounded-lg border border-border">
        {items.map((c) => (
          <li key={`${c.predicted_class_code}->${c.expert_disease_id}`}>
            <Link
              to={confusionLink(c)}
              className="group flex items-center gap-3 px-3 py-2 text-xs transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              title="Mở các ca này trong mục Ca chuyên gia"
            >
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 flex-wrap items-center gap-x-1.5">
                  <span className="truncate font-medium text-foreground">{shortClassName(c.predicted_name, c.predicted_class_code)}</span>
                  <span className="text-muted-foreground" aria-label="chuyên gia kết luận là">
                    →
                  </span>
                  <span className="truncate font-semibold text-primary">{shortClassName(c.expert_name, c.expert_class_code)}</span>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                  <div className="h-full rounded-full bg-destructive/70" style={{ width: `${(c.count / max) * 100}%` }} />
                </div>
              </div>
              <span className="shrink-0 font-semibold tabular-nums text-foreground">{c.count} ca</span>
              <ExternalLink className="h-3.5 w-3.5 shrink-0 text-muted-foreground group-hover:text-primary" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ol>}
      {others.length > 0 && (
        <div className={cn(items.length > 0 && 'mt-3')}>
          <p className="mb-1.5 text-xs font-semibold text-foreground">Bệnh chưa có trong danh mục (chuyên gia tự nhập)</p>
          <ul className="divide-y divide-border rounded-lg border border-border">
            {others.map((o) => (
              <li key={`${o.plant_name}|${o.disease_name}`} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                <span className="min-w-0 break-words font-medium text-foreground">
                  {o.disease_name} <span className="text-muted-foreground">· {o.plant_name}</span>
                </span>
                <span className="shrink-0 font-semibold tabular-nums text-foreground">{o.count} ca</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </ChartCard>
  );
};

// ---------------------------------------------------------------------------- Bảng thay thế

const RowsTable: React.FC<{ rows: VisionRow[]; columns: Array<[string, (r: VisionRow) => React.ReactNode]> }> = ({ rows, columns }) => {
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

