import React from 'react';
import { Link } from 'react-router-dom';
import { ChartCard, formatCompactMoney, formatCount, formatMoney } from '@/components/charts';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { AdminOverviewStats } from './types';

/**
 * Top thuốc bán chạy theo doanh thu (giá lúc đặt), kèm tồn kho và nhãn "Sắp hết".
 * Bảng có thanh tỉ lệ nhỏ thay cho biểu đồ riêng, đọc được cả tên dài trên mobile.
 */
export const TopProducts: React.FC<{
  data?: AdminOverviewStats['topProducts'];
  threshold?: number;
  loading: boolean;
  error?: string | null;
  onRetry?: () => void;
}> = ({ data, threshold, loading, error, onRetry }) => {
  const rows = data ?? [];
  const max = Math.max(1, ...rows.map((r) => r.revenue));

  return (
    <ChartCard
      title="Top thuốc bán chạy"
      subtitle="Theo doanh thu đơn hoàn thành"
      info={`Doanh thu = số lượng × đơn giá lúc đặt hàng, chỉ đơn Hoàn thành trong kỳ. "Sắp hết" khi tồn kho dưới ${threshold ?? '—'} (cùng quy tắc với cảnh báo kho).`}
      ariaLabel="Bảng 10 sản phẩm có doanh thu cao nhất, kèm số lượng bán và tồn kho."
      loading={loading}
      error={error}
      onRetry={onRetry}
      isEmpty={rows.length === 0}
      emptyText="Chưa có đơn hoàn thành trong kỳ này"
      height={300}
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="hidden w-8 pl-0 sm:table-cell">#</TableHead>
            <TableHead>Sản phẩm</TableHead>
            <TableHead className="hidden text-right sm:table-cell">Đã bán</TableHead>
            <TableHead className="text-right">Doanh thu</TableHead>
            <TableHead className="text-right">Tồn</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((p, i) => (
            <TableRow key={p.productId}>
              <TableCell className="hidden pl-0 text-xs tabular-nums text-muted-foreground sm:table-cell">{i + 1}</TableCell>
              <TableCell className="max-w-[9rem] sm:max-w-[14rem]">
                <Link
                  to={`/admin/inventory/products/${p.productId}`}
                  className="block truncate text-sm font-medium text-foreground hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  title={p.name}
                >
                  {p.name}
                </Link>
                <span className="block text-xs text-muted-foreground sm:hidden">Đã bán {formatCount(p.quantity)}</span>
                <span className="mt-1 block h-1.5 w-full rounded-r bg-transparent" aria-hidden="true">
                  <span
                    className="block h-full rounded-r"
                    style={{ width: `${Math.max(2, (p.revenue / max) * 100)}%`, background: 'var(--primary)', opacity: 0.55 }}
                  />
                </span>
              </TableCell>
              <TableCell className="hidden text-right text-sm tabular-nums sm:table-cell">{formatCount(p.quantity)}</TableCell>
              <TableCell className="whitespace-nowrap text-right text-sm font-medium tabular-nums">
                <span className="sm:hidden" title={formatMoney(p.revenue)}>{formatCompactMoney(p.revenue)}</span>
                <span className="hidden sm:inline">{formatMoney(p.revenue)}</span>
              </TableCell>
              <TableCell className="text-right">
                <span className="inline-flex flex-col items-end gap-0.5">
                  <span className="text-sm tabular-nums">{formatCount(p.stockQuantity)}</span>
                  {p.lowStock && (
                    <span className="rounded-full bg-status-uncertain-bg px-1.5 py-0.5 text-[10px] font-semibold text-status-uncertain">
                      Sắp hết
                    </span>
                  )}
                </span>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </ChartCard>
  );
};
