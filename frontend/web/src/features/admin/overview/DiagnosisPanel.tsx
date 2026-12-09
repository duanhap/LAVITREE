import React from 'react';
import { Link } from 'react-router-dom';
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Timer } from 'lucide-react';
import {
  ChartCard,
  ChartLegend,
  ChartTooltipBox,
  axisProps,
  chartColors,
  formatCount,
  formatDayFull,
  formatDayShort,
  formatHours,
  formatPct,
  gridProps,
} from '@/components/charts';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { AdminOverviewStats, OverviewKpis } from './types';

type Point = AdminOverviewStats['dailyDiagnoses'][number];
type TooltipArgs = { active?: boolean; payload?: ReadonlyArray<{ payload?: Point }> };

const TOTAL_COLOR = chartColors.series[0];
const UNCERTAIN_COLOR = chartColors.series[1];
const EXPERT_COLOR = chartColors.series[2];

const DiagnosisTooltip = ({ active, payload }: TooltipArgs) => {
  const p = active ? payload?.[0]?.payload : undefined;
  if (!p) return null;
  return (
    <ChartTooltipBox
      title={formatDayFull(p.date)}
      rows={[
        { label: 'Lượt chẩn đoán', value: formatCount(p.count), color: TOTAL_COLOR, emphasis: true },
        { label: 'Chưa chắc chắn', value: formatCount(p.uncertain), color: UNCERTAIN_COLOR },
        { label: 'Cần chuyên gia', value: formatCount(p.requiresExpert), color: EXPERT_COLOR },
      ]}
    />
  );
};

export const DiagnosisPanel: React.FC<{
  stats?: AdminOverviewStats;
  loading: boolean;
  error?: string | null;
  onRetry?: () => void;
}> = ({ stats, loading, error, onRetry }) => {
  const points = stats?.dailyDiagnoses ?? [];
  const diseases = stats?.topDiseases ?? [];
  const kpis: OverviewKpis | undefined = stats?.kpis;
  const total = points.reduce((s, p) => s + p.count, 0);
  const maxDisease = Math.max(1, ...diseases.map((d) => d.count));

  const table = (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Ngày</TableHead>
          <TableHead className="text-right">Lượt</TableHead>
          <TableHead className="text-right">Chưa chắc</TableHead>
          <TableHead className="text-right">Cần chuyên gia</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {points.map((p) => (
          <TableRow key={p.date}>
            <TableCell>{formatDayFull(p.date)}</TableCell>
            <TableCell className="text-right tabular-nums">{formatCount(p.count)}</TableCell>
            <TableCell className="text-right tabular-nums">{formatCount(p.uncertain)}</TableCell>
            <TableCell className="text-right tabular-nums">{formatCount(p.requiresExpert)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.6fr_1fr]">
      <ChartCard
        title="Lượt chẩn đoán theo ngày"
        subtitle={!loading && !error ? <>{formatCount(total)} lượt · cần chuyên gia {formatPct(kpis?.expertRequiredPct)}</> : undefined}
        info="Lượt chẩn đoán đã lưu (giờ Việt Nam). Ảnh không phải lá cây (OOD) không được lưu nên không tính. Hai đường phụ là số ca chưa chắc chắn và số ca cần chuyên gia trong tổng."
        ariaLabel={`Biểu đồ vùng số lượt chẩn đoán mỗi ngày, tổng ${total} lượt, kèm đường số ca chưa chắc chắn và cần chuyên gia.`}
        loading={loading}
        error={error}
        onRetry={onRetry}
        isEmpty={total === 0}
        emptyText="Chưa có lượt chẩn đoán trong kỳ này"
        table={table}
        height={260}
        actions={
          <ChartLegend
            items={[
              { label: 'Tổng', color: TOTAL_COLOR },
              { label: 'Chưa chắc', color: UNCERTAIN_COLOR },
              { label: 'Cần CG', color: EXPERT_COLOR },
            ]}
          />
        }
      >
        <div className="h-[260px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={points} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
              <CartesianGrid {...gridProps} />
              <XAxis dataKey="date" tickFormatter={formatDayShort} minTickGap={24} interval="preserveStartEnd" {...axisProps} />
              <YAxis width={36} allowDecimals={false} {...axisProps} />
              <Tooltip content={<DiagnosisTooltip />} cursor={{ stroke: chartColors.axis, strokeDasharray: '3 3' }} />
              <Area
                type="monotone"
                dataKey="count"
                name="Lượt chẩn đoán"
                stroke={TOTAL_COLOR}
                strokeWidth={2}
                fill={TOTAL_COLOR}
                fillOpacity={0.14}
                activeDot={{ r: 4, stroke: chartColors.surface, strokeWidth: 2 }}
                isAnimationActive={false}
              />
              <Line type="monotone" dataKey="uncertain" name="Chưa chắc chắn" stroke={UNCERTAIN_COLOR} strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: chartColors.surface, strokeWidth: 2 }} isAnimationActive={false} />
              <Line type="monotone" dataKey="requiresExpert" name="Cần chuyên gia" stroke={EXPERT_COLOR} strokeWidth={2} strokeDasharray="5 3" dot={false} activeDot={{ r: 4, stroke: chartColors.surface, strokeWidth: 2 }} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </ChartCard>

      <div className="flex flex-col gap-4">
        <ChartCard
          title="Bệnh gặp nhiều nhất"
          info="8 bệnh có nhiều lượt chẩn đoán nhất trong kỳ."
          ariaLabel="Danh sách bệnh có nhiều lượt chẩn đoán nhất."
          loading={loading}
          error={error}
          onRetry={onRetry}
          isEmpty={diseases.length === 0}
          emptyText="Chưa có lượt chẩn đoán trong kỳ này"
          height={200}
          className="flex-1"
        >
          <ul className="space-y-2">
            {diseases.map((d) => (
              <li key={d.diseaseId} className="text-sm">
                <div className="flex items-center justify-between gap-3">
                  <span className="truncate text-foreground" title={d.plantName ? `${d.name} (${d.plantName})` : d.name}>
                    {d.name}
                    {d.plantName && <span className="text-muted-foreground"> · {d.plantName}</span>}
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">{formatCount(d.count)}</span>
                </div>
                <span className="mt-1 block h-1.5 w-full" aria-hidden="true">
                  <span
                    className="block h-full rounded-r"
                    style={{ width: `${Math.max(2, (d.count / maxDisease) * 100)}%`, background: TOTAL_COLOR, opacity: 0.7 }}
                  />
                </span>
              </li>
            ))}
          </ul>
        </ChartCard>

        <Link
          to="/admin/escalations"
          className="group rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Card className="border-border transition-colors group-hover:border-primary/40">
            <CardContent className="flex items-center gap-4 p-4">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-secondary text-primary">
                <Timer className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-sm text-muted-foreground" title="Trung vị thời gian từ lúc chẩn đoán tới lúc chuyên gia trả lời, các ca được duyệt trong kỳ.">
                  Thời gian chuyên gia xử lý (trung vị)
                </p>
                {loading ? (
                  <Skeleton className="mt-1 h-7 w-24" />
                ) : (
                  <p className="text-2xl font-bold tabular-nums text-foreground">{formatHours(kpis?.expertMedianHours)}</p>
                )}
                <p className="text-xs text-muted-foreground">
                  {kpis?.expertMedianHours == null ? 'Chưa có ca được duyệt trong kỳ' : 'Các ca được duyệt trong kỳ'}
                  {kpis ? ` · đang chờ ${formatCount(kpis.pendingEscalations)}` : ''}
                </p>
              </div>
            </CardContent>
          </Card>
        </Link>
      </div>
    </div>
  );
};
