import React from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { ChartCard, formatCount, formatPct } from '@/components/charts';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import {
  ORDER_STATUS_LABEL,
  adminOrdersHref,
  type AdminOverviewStats,
  type OrderStatus,
  type StatsPeriodRef,
} from './types';

const FLOW: OrderStatus[] = ['PENDING', 'CONFIRMED', 'SHIPPING', 'COMPLETED'];

/**
 * Phễu đơn hàng: thanh ngang theo thứ tự xử lý, "Đã hủy" tách riêng màu xám.
 * Dựng bằng HTML (không cần Recharts) để mỗi dòng là một liên kết bấm được bằng bàn phím.
 */
export const OrderFunnel: React.FC<{
  data?: AdminOverviewStats['orderFunnel'];
  /** Kỳ của số liệu, để danh sách đơn mở ra cùng kỳ. */
  period?: StatsPeriodRef | null;
  loading: boolean;
  error?: string | null;
  onRetry?: () => void;
}> = ({ data, period, loading, error, onRetry }) => {
  const counts = new Map((data ?? []).map((d) => [d.status, d.count]));
  const total = (data ?? []).reduce((s, d) => s + d.count, 0);
  const max = Math.max(1, ...FLOW.map((s) => counts.get(s) ?? 0), counts.get('CANCELLED') ?? 0);

  const row = (status: OrderStatus, muted = false) => {
    const count = counts.get(status) ?? 0;
    const share = total > 0 ? (count * 100) / total : null;
    return (
      <li key={status}>
        <Link
          to={adminOrdersHref(status, period)}
          className="group grid grid-cols-[7.5rem_1fr_auto] items-center gap-3 rounded-md px-1 py-1.5 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`${ORDER_STATUS_LABEL[status]}: ${count} đơn, mở danh sách`}
        >
          <span className={cn('truncate text-sm', muted ? 'text-muted-foreground' : 'text-foreground')}>
            {ORDER_STATUS_LABEL[status]}
          </span>
          <span className="h-3 w-full overflow-hidden rounded-r bg-transparent" aria-hidden="true">
            <span
              className="block h-full rounded-r"
              style={{
                width: `${count === 0 ? 0 : Math.max(2, (count / max) * 100)}%`,
                background: muted ? 'var(--chart-muted)' : 'var(--primary)',
              }}
            />
          </span>
          <span className="flex items-center gap-1 text-sm tabular-nums text-foreground">
            {formatCount(count)}
            <span className="w-12 text-right text-xs text-muted-foreground">{share == null ? '' : formatPct(share, 0)}</span>
            <ChevronRight className="h-3.5 w-3.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
          </span>
        </Link>
      </li>
    );
  };

  const table = (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Trạng thái</TableHead>
          <TableHead className="text-right">Số đơn</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {[...FLOW, 'CANCELLED' as const].map((s) => (
          <TableRow key={s}>
            <TableCell>{ORDER_STATUS_LABEL[s]}</TableCell>
            <TableCell className="text-right tabular-nums">{formatCount(counts.get(s) ?? 0)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );

  return (
    <ChartCard
      title="Phễu đơn hàng"
      subtitle={!loading && !error ? <>{formatCount(total)} đơn đặt trong kỳ · bấm để mở danh sách</> : undefined}
      info="Trạng thái hiện tại của các đơn đặt trong kỳ. Bấm một dòng để mở trang Đơn hàng đã lọc theo trạng thái đó, trong cùng kỳ."
      ariaLabel="Số đơn theo trạng thái: chờ xác nhận, đã xác nhận, đang giao, hoàn thành, và đã hủy."
      loading={loading}
      error={error}
      onRetry={onRetry}
      isEmpty={total === 0}
      emptyText="Chưa có đơn hàng trong kỳ này"
      table={table}
      height={200}
    >
      <ul className="space-y-0.5">{FLOW.map((s) => row(s))}</ul>
      <div className="my-2 border-t border-dashed border-border" />
      <ul>{row('CANCELLED', true)}</ul>
    </ChartCard>
  );
};
