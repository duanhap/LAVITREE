import React from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, BookOpen, ClipboardCheck, Database, FileText, MessageSquare, Package, RefreshCw, ShieldCheck, ShoppingCart, Sparkles, UserCheck } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useCurrentUser } from '@/app/RequireRole';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { formatCount, formatDayFull } from '@/components/charts/format';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { getErrorMessage, useOverviewStats, useRangeParam, useReindexStatus } from '@/features/admin/overview/hooks';
import { RangeSelector } from '@/features/admin/overview/RangeSelector';
import { KpiGrid } from '@/features/admin/overview/KpiGrid';
import { RevenueChart } from '@/features/admin/overview/RevenueChart';
import { OrderFunnel } from '@/features/admin/overview/OrderFunnel';
import { TopProducts } from '@/features/admin/overview/TopProducts';
import { DiagnosisPanel } from '@/features/admin/overview/DiagnosisPanel';
import { AgentHealthCard } from '@/features/admin/overview/AgentHealthCard';
import { useAdminTodo } from '@/features/admin/overview/useAdminTodo';
import { useUnreadThreads } from '@/features/expert/useUnreadThreads';

/**
 * Trang /admin: bảng điều khiển vận hành (TASK-42). Mọi số kinh doanh lấy từ một API tổng hợp sẵn trong SQL
 * (GET /admin/stats/overview), không tải danh sách đơn / thuốc / tri thức về trình duyệt để đếm.
 */
export const AdminOverviewPage: React.FC = () => {
  const { user } = useCurrentUser();
  const queryClient = useQueryClient();
  const { selection, setSelection } = useRangeParam();
  const stats = useOverviewStats(selection);
  const { data: todo, isLoading: todoLoading } = useAdminTodo();
  const expertUnread = useUnreadThreads('expert');
  const reindex = useReindexStatus();

  const data = stats.data;
  const loading = stats.isLoading;
  const error = stats.isError ? `Không tải được thống kê: ${getErrorMessage(stats.error)}` : null;
  const retry = () => stats.refetch();
  const refreshing = stats.isFetching || reindex.isFetching;

  const firstName = user?.fullName?.trim().split(' ').pop();

  const reindexLabel = (() => {
    const r = reindex.data;
    if (reindex.isLoading) return null;
    if (!r) return { text: 'Không kết nối được', tone: 'warn' as const };
    if (r.running || r.pending) return { text: 'Đang cập nhật chỉ mục', tone: 'info' as const };
    if (r.last_error) return { text: 'Lần cập nhật gần nhất bị lỗi', tone: 'warn' as const };
    return { text: 'Sẵn sàng', tone: 'ok' as const };
  })();

  return (
    <div className="space-y-6">
      {/* Tiêu đề + chọn kỳ */}
      <div className="flex flex-col gap-4 border-b border-border pb-5 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="text-sm text-muted-foreground">Xin chào{firstName ? `, ${firstName}` : ''}</p>
          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">Tổng quan vận hành</h1>
          <p className="mt-1 text-xs text-muted-foreground" aria-live="polite">
            {data ? (
              <>
                {formatDayFull(data.range.from)} – {formatDayFull(data.range.to)} ({data.range.days} ngày, giờ Việt Nam) · so với{' '}
                {formatDayFull(data.range.prevFrom)} – {formatDayFull(data.range.prevTo)}
              </>
            ) : (
              'Đang tải kỳ thống kê…'
            )}
          </p>
        </div>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-start">
          <RangeSelector value={selection} onChange={setSelection} />
          <Button
            variant="outline"
            size="sm"
            onClick={() => queryClient.invalidateQueries({ queryKey: ['admin'] })}
            disabled={refreshing}
            className="h-8 gap-2 self-start"
          >
            <RefreshCw className={cn('h-4 w-4', refreshing && 'animate-spin')} />
            Làm mới
          </Button>
        </div>
      </div>

      {error && !data && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-status-uncertain-bg/40 px-4 py-3 text-sm">
          <span className="text-foreground">{error}</span>
          <Button size="sm" variant="outline" onClick={retry}>
            Thử lại
          </Button>
        </div>
      )}

      {/* 1. KPI */}
      {!(error && !data) && <KpiGrid kpis={data?.kpis} period={data?.range} loading={loading} />}

      {/* 2. Doanh thu + phễu */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.7fr_1fr]">
        <RevenueChart data={data?.dailyRevenue} loading={loading} error={error} onRetry={retry} />
        <OrderFunnel data={data?.orderFunnel} period={data?.range} loading={loading} error={error} onRetry={retry} />
      </div>

      {/* 3. Top thuốc + agent + việc cần làm */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.7fr_1fr]">
        <TopProducts
          data={data?.topProducts}
          threshold={data?.inventory.lowStockThreshold}
          loading={loading}
          error={error}
          onRetry={retry}
        />
        <div className="flex flex-col gap-4">
          <AgentHealthCard />

          <Card className="border-border">
            <CardHeader className="pb-2">
              <CardTitle className="text-base font-semibold">Việc cần làm</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 pt-0 text-sm">
              {/* Số "đang chờ" lấy từ /admin/stats/todo (không theo kỳ), cùng nguồn với số trên menu trái */}
              <TodoRow
                to="/admin/escalations"
                icon={MessageSquare}
                label="Ca chuyên gia cần xử lý"
                value={formatCount(expertUnread)}
                loading={false}
                attention={expertUnread > 0}
              />
              <TodoRow
                to="/admin/escalations"
                icon={UserCheck}
                label="Ca khám ảnh chờ thẩm định"
                value={todo ? formatCount(todo.pendingEscalations) : null}
                loading={todoLoading}
                attention={(todo?.pendingEscalations ?? 0) > 0}
              />
              <TodoRow
                to="/admin/orders"
                icon={ShoppingCart}
                label="Đơn chờ xác nhận"
                value={todo ? formatCount(todo.pendingOrders ?? 0) : null}
                loading={todoLoading}
                attention={(todo?.pendingOrders ?? 0) > 0}
              />
              <TodoRow
                to="/admin/inventory"
                icon={Package}
                label={`Thuốc sắp hết (tồn < ${todo?.lowStockThreshold ?? '…'})`}
                value={todo ? formatCount(todo.lowStockCount ?? 0) : null}
                loading={todoLoading}
                attention={(todo?.lowStockCount ?? 0) > 0}
              />
              <TodoRow
                to="/admin/inventory?tab=doses"
                icon={ClipboardCheck}
                label="Liều thuốc chờ duyệt"
                value={todo ? formatCount(todo.pendingDoseRules ?? 0) : null}
                loading={todoLoading}
                attention={(todo?.pendingDoseRules ?? 0) > 0}
              />
              <TodoRow
                to="/admin/inventory?tab=suggestions"
                icon={Sparkles}
                label="Gợi ý vật tư từ bài báo chờ xử lý"
                value={todo ? formatCount(todo.pendingProductSuggestions ?? 0) : null}
                loading={todoLoading}
                attention={(todo?.pendingProductSuggestions ?? 0) > 0}
              />
              <TodoRow
                to="/admin/knowledge"
                icon={ShieldCheck}
                label="Đoạn tri thức chờ duyệt"
                value={todo ? formatCount(todo.pendingKnowledgeSources) : null}
                loading={todoLoading}
                attention={(todo?.pendingKnowledgeSources ?? 0) > 0}
              />
              <TodoRow
                to="/admin/handbook"
                icon={BookOpen}
                label="Bài sổ tay cần rà soát"
                value={todo ? formatCount(todo.handbookNeedsReview) : null}
                loading={todoLoading}
                attention={(todo?.handbookNeedsReview ?? 0) > 0}
              />
              <div className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2">
                <span className="flex items-center gap-2 text-foreground">
                  <Database className="h-4 w-4 text-primary" aria-hidden="true" /> Chỉ mục tri thức của Lavi
                </span>
                {reindexLabel ? (
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span
                      className={cn(
                        'h-2 w-2 rounded-full',
                        reindexLabel.tone === 'ok' && 'bg-status-ok',
                        reindexLabel.tone === 'info' && 'animate-pulse bg-info',
                        reindexLabel.tone === 'warn' && 'bg-status-confusion'
                      )}
                      aria-hidden="true"
                    />
                    {reindexLabel.text}
                    {reindex.data?.last_success_at ? ` · ${formatDate(reindex.data.last_success_at)}` : ''}
                  </span>
                ) : (
                  <Skeleton className="h-4 w-24" />
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* 4. Chẩn đoán */}
      <DiagnosisPanel stats={data} loading={loading} error={error} onRetry={retry} />

      {/* 5. Lối tắt + thuốc sắp hết (giữ từ trang cũ) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="border-border">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-semibold">Thao tác nhanh</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2 pt-0">
            <QuickLink to="/admin/ingest" icon={FileText} label="Nhập bài báo khuyến nông mới" />
            <QuickLink to="/admin/knowledge" icon={ShieldCheck} label="Duyệt đoạn tri thức" />
            <QuickLink to="/admin/inventory" icon={Package} label="Cập nhật kho thuốc" />
            <QuickLink to="/admin/orders" icon={ShoppingCart} label="Quản lý đơn hàng đặt mua" />
          </CardContent>
        </Card>

        <Card className="border-border">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              <AlertTriangle className="h-4 w-4 text-status-confusion" aria-hidden="true" /> Sắp hết hàng
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            {loading ? (
              <div className="space-y-2">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-5 w-full" />
                ))}
              </div>
            ) : !data ? (
              <p className="py-4 text-center text-sm text-muted-foreground">Không tải được danh sách kho.</p>
            ) : data.inventory.lowStockItems.length === 0 ? (
              <p className="py-4 text-center text-sm text-muted-foreground">Không có thuốc nào sắp hết. Kho ổn!</p>
            ) : (
              <ul className="space-y-1.5 text-sm">
                {data.inventory.lowStockItems.slice(0, 6).map((m) => (
                  <li key={m.productId} className="flex justify-between gap-3">
                    <Link
                      to={`/admin/inventory/products/${m.productId}`}
                      className="truncate text-foreground hover:text-primary hover:underline"
                    >
                      {m.name}
                    </Link>
                    <span className="shrink-0 font-semibold tabular-nums text-status-confusion">còn {m.stockQuantity}</span>
                  </li>
                ))}
                {data.inventory.lowStockCount > 6 && (
                  <li className="pt-1 text-xs text-muted-foreground">
                    và {data.inventory.lowStockCount - 6} thuốc khác ·{' '}
                    <Link to="/admin/inventory" className="text-primary hover:underline">
                      xem kho
                    </Link>
                  </li>
                )}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

const TodoRow: React.FC<{
  to: string;
  icon: React.ElementType;
  label: string;
  value: string | null;
  loading: boolean;
  attention: boolean;
}> = ({ to, icon: Icon, label, value, loading, attention }) => (
  <Link
    to={to}
    className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
  >
    <span className="flex items-center gap-2 text-foreground">
      <Icon className="h-4 w-4 text-primary" aria-hidden="true" />
      {label}
    </span>
    {loading ? (
      <Skeleton className="h-5 w-8" />
    ) : (
      <span
        className={cn(
          'rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums',
          attention ? 'bg-status-confusion-bg text-status-confusion' : 'bg-muted text-muted-foreground'
        )}
      >
        {value ?? '—'}
      </span>
    )}
  </Link>
);

const QuickLink: React.FC<{ to: string; icon: React.ElementType; label: string }> = ({ to, icon: Icon, label }) => (
  <Link
    to={to}
    className="flex items-center justify-between rounded-lg border border-border px-3.5 py-2.5 text-sm font-medium text-foreground transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
  >
    <span className="flex items-center gap-2.5">
      <Icon className="h-4 w-4 text-primary" />
      {label}
    </span>
    <ArrowRight className="h-4 w-4 text-muted-foreground" />
  </Link>
);

export default AdminOverviewPage;
