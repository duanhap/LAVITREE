import React from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  BAR_RADIUS_TOP,
  ChartCard,
  ChartLegend,
  ChartTooltipBox,
  axisProps,
  chartColors,
  formatCompactMoney,
  formatCount,
  formatDayFull,
  formatDayShort,
  formatMoney,
  gridProps,
} from '@/components/charts';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { AdminOverviewStats } from './types';

type Point = AdminOverviewStats['dailyRevenue'][number];

const COD_COLOR = chartColors.series[0];
const QR_COLOR = chartColors.series[1];
const SYNC_ID = 'admin-revenue';

// Recharts truyền payload là các điểm dữ liệu gốc; chỉ cần điểm đầu.
type TooltipArgs = { active?: boolean; payload?: ReadonlyArray<{ payload?: Point }> };

const RevenueTooltip = ({ active, payload }: TooltipArgs) => {
  const p = active ? payload?.[0]?.payload : undefined;
  if (!p) return null;
  return (
    <ChartTooltipBox
      title={formatDayFull(p.date)}
      rows={[
        { label: 'COD', value: formatMoney(p.codRevenue), color: COD_COLOR },
        { label: 'VietQR', value: formatMoney(p.vietqrRevenue), color: QR_COLOR },
        { label: 'Tổng doanh thu', value: formatMoney(p.codRevenue + p.vietqrRevenue), emphasis: true },
        { label: 'Số đơn đặt', value: formatCount(p.orders) },
      ]}
    />
  );
};

/**
 * Doanh thu theo ngày (cột chồng COD / VietQR) và số đơn theo ngày ở biểu đồ nhỏ bên dưới, chung trục ngày.
 * Không dùng trục phải cho số đơn: hai thang đo trên một biểu đồ dễ đọc sai (xem log TASK-42).
 */
export const RevenueChart: React.FC<{
  data?: AdminOverviewStats['dailyRevenue'];
  loading: boolean;
  error?: string | null;
  onRetry?: () => void;
}> = ({ data, loading, error, onRetry }) => {
  const points = data ?? [];
  const isEmpty = points.every((p) => p.orders === 0 && p.codRevenue === 0 && p.vietqrRevenue === 0);
  const total = points.reduce((s, p) => s + p.codRevenue + p.vietqrRevenue, 0);
  const totalOrders = points.reduce((s, p) => s + p.orders, 0);

  const table = (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Ngày</TableHead>
          <TableHead className="text-right">COD</TableHead>
          <TableHead className="text-right">VietQR</TableHead>
          <TableHead className="text-right">Tổng</TableHead>
          <TableHead className="text-right">Số đơn</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {points.map((p) => (
          <TableRow key={p.date}>
            <TableCell>{formatDayFull(p.date)}</TableCell>
            <TableCell className="text-right tabular-nums">{formatMoney(p.codRevenue)}</TableCell>
            <TableCell className="text-right tabular-nums">{formatMoney(p.vietqrRevenue)}</TableCell>
            <TableCell className="text-right font-medium tabular-nums">{formatMoney(p.codRevenue + p.vietqrRevenue)}</TableCell>
            <TableCell className="text-right tabular-nums">{formatCount(p.orders)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );

  const xAxis = (
    <XAxis dataKey="date" tickFormatter={formatDayShort} minTickGap={24} interval="preserveStartEnd" {...axisProps} />
  );

  return (
    <ChartCard
      title="Doanh thu theo ngày"
      subtitle={!loading && !error ? <>Tổng {formatMoney(total)} · {formatCount(totalOrders)} đơn đặt</> : undefined}
      info="Doanh thu tính theo ngày đặt hàng của đơn đã hoàn thành (giờ Việt Nam). Số đơn gồm mọi đơn đặt trong ngày, kể cả đơn hủy."
      ariaLabel={`Biểu đồ cột chồng doanh thu COD và VietQR theo ngày, tổng ${formatMoney(total)}; bên dưới là số đơn đặt mỗi ngày, tổng ${totalOrders} đơn.`}
      loading={loading}
      error={error}
      onRetry={onRetry}
      isEmpty={isEmpty}
      emptyText="Chưa có đơn hàng trong kỳ này"
      table={table}
      height={360}
      actions={
        <ChartLegend
          items={[
            { label: 'COD', color: COD_COLOR },
            { label: 'VietQR', color: QR_COLOR },
          ]}
        />
      }
    >
      <div className="h-[240px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={points} syncId={SYNC_ID} margin={{ top: 4, right: 4, bottom: 0, left: 0 }} barCategoryGap="20%">
            <CartesianGrid {...gridProps} />
            {xAxis}
            <YAxis width={52} tickFormatter={formatCompactMoney} {...axisProps} />
            <Tooltip content={<RevenueTooltip />} cursor={{ fill: chartColors.cursor }} />
            <Bar dataKey="codRevenue" name="COD" stackId="rev" fill={COD_COLOR} stroke={chartColors.surface} strokeWidth={1} isAnimationActive={false} />
            <Bar
              dataKey="vietqrRevenue"
              name="VietQR"
              stackId="rev"
              fill={QR_COLOR}
              stroke={chartColors.surface}
              strokeWidth={1}
              radius={BAR_RADIUS_TOP}
              isAnimationActive={false}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p className="mb-1 mt-3 text-xs font-medium text-muted-foreground">Số đơn đặt mỗi ngày</p>
      <div className="h-[100px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={points} syncId={SYNC_ID} margin={{ top: 4, right: 4, bottom: 0, left: 0 }} barCategoryGap="20%">
            <CartesianGrid {...gridProps} />
            {xAxis}
            <YAxis width={52} allowDecimals={false} {...axisProps} />
            <Tooltip content={<RevenueTooltip />} cursor={{ fill: chartColors.cursor }} />
            <Bar dataKey="orders" name="Số đơn" fill={chartColors.muted} radius={BAR_RADIUS_TOP} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
};
