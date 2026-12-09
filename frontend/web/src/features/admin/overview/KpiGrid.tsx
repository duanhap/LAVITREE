import React from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Ban,
  Banknote,
  Microscope,
  Minus,
  Receipt,
  ShoppingBag,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  changeTone,
  formatChange,
  formatCount,
  formatMoney,
  formatPct,
  percentChange,
} from '@/components/charts/format';
import { cn } from '@/lib/utils';
import { adminOrdersHref, type OverviewKpis, type StatsPeriodRef } from './types';

interface KpiDef {
  key: string;
  label: string;
  icon: React.ElementType;
  value: string;
  /** null = không so được (kỳ trước bằng 0 / không có). */
  change: number | null;
  higherIsBetter?: boolean;
  /** Ẩn dòng so sánh (số đo tại thời điểm, không theo kỳ). */
  noCompare?: boolean;
  hint?: React.ReactNode;
  info: string;
  to?: string;
  highlight?: boolean;
}

function buildKpis(k: OverviewKpis, period?: StatsPeriodRef | null): KpiDef[] {
  return [
    {
      key: 'revenue',
      label: 'Doanh thu',
      icon: Banknote,
      value: formatMoney(k.revenue),
      change: percentChange(k.revenue, k.revenuePrev),
      hint: <>Doanh thu chờ: {formatMoney(k.pendingRevenue)}</>,
      info: 'Tổng tiền đơn Hoàn thành, tính theo ngày đặt hàng của đơn đã hoàn thành. Doanh thu chờ = đơn Đã xác nhận + Đang giao, không cộng vào doanh thu.',
      to: adminOrdersHref('COMPLETED', period),
    },
    {
      key: 'orders',
      label: 'Số đơn',
      icon: ShoppingBag,
      value: formatCount(k.orders),
      change: percentChange(k.orders, k.ordersPrev),
      hint: <>{formatCount(k.completedOrders)} đơn hoàn thành</>,
      info: 'Mọi đơn đặt trong kỳ, kể cả đơn đã hủy.',
      to: adminOrdersHref(undefined, period),
    },
    {
      key: 'aov',
      label: 'Giá trị TB/đơn',
      icon: Receipt,
      value: formatMoney(k.aov),
      change: percentChange(k.aov, k.aovPrev),
      hint: k.aov == null ? 'Chưa có đơn hoàn thành' : 'Doanh thu ÷ đơn hoàn thành',
      info: 'Doanh thu chia số đơn Hoàn thành. Không có đơn hoàn thành thì hiện "—".',
    },
    {
      key: 'cancel',
      label: 'Tỷ lệ hủy',
      icon: Ban,
      value: formatPct(k.cancelRatePct),
      change: percentChange(k.cancelRatePct, k.cancelRatePctPrev),
      higherIsBetter: false,
      hint: <>{formatCount(k.cancelledOrders)} đơn đã hủy</>,
      info: 'Số đơn Đã hủy chia số đơn trong kỳ. Tăng là xấu (mũi tên đỏ).',
      to: adminOrdersHref('CANCELLED', period),
    },
    {
      key: 'newFarmers',
      label: 'Nông dân mới',
      icon: UserPlus,
      value: formatCount(k.newFarmers),
      change: percentChange(k.newFarmers, k.newFarmersPrev),
      hint: 'Tài khoản nông dân đăng ký trong kỳ',
      info: 'Tài khoản vai trò Nông dân tạo trong kỳ.',
    },
    {
      key: 'activeFarmers',
      label: 'Nông dân hoạt động',
      icon: Activity,
      value: formatCount(k.activeFarmers),
      change: percentChange(k.activeFarmers, k.activeFarmersPrev),
      hint: 'Đặt đơn, chẩn đoán hoặc trò chuyện',
      info: 'Số nông dân khác nhau có đặt đơn, chẩn đoán, hoặc có tin nhắn cuối với Lavi trong kỳ.',
    },
    {
      key: 'diagnoses',
      label: 'Lượt chẩn đoán',
      icon: Microscope,
      value: formatCount(k.diagnoses),
      change: percentChange(k.diagnoses, k.diagnosesPrev),
      hint: <>Cần chuyên gia: {formatPct(k.expertRequiredPct)}</>,
      info: 'Lượt chẩn đoán đã lưu trong kỳ. Ảnh không phải lá cây (OOD) không được lưu nên không tính.',
    },
    {
      key: 'escalations',
      label: 'Ca chờ chuyên gia',
      icon: UserCheck,
      value: formatCount(k.pendingEscalations),
      change: null,
      noCompare: true,
      hint: 'Đang chờ, tính tại thời điểm xem',
      info: 'Ca cần chuyên gia mà chưa được duyệt, không phụ thuộc kỳ đang chọn.',
      to: '/admin/escalations',
      highlight: k.pendingEscalations > 0,
    },
  ];
}

const ChangeBadge: React.FC<{ change: number | null; higherIsBetter?: boolean }> = ({ change, higherIsBetter = true }) => {
  const tone = changeTone(change, higherIsBetter);
  const Icon = change == null || tone === 'neutral' ? Minus : change > 0 ? ArrowUpRight : ArrowDownRight;
  const text = formatChange(change);
  return (
    <span
      className={cn(
        'inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums',
        tone === 'good' && 'bg-status-ok-bg text-status-ok',
        tone === 'bad' && 'bg-status-uncertain-bg text-status-uncertain',
        tone === 'neutral' && 'bg-muted text-muted-foreground'
      )}
      title={change == null ? 'Kỳ trước không có dữ liệu để so sánh' : 'So với kỳ trước'}
    >
      <Icon className="h-3 w-3" aria-hidden="true" />
      {text}
      <span className="sr-only">
        {change == null ? ' (không so được với kỳ trước)' : tone === 'good' ? ' (tốt hơn kỳ trước)' : tone === 'bad' ? ' (xấu hơn kỳ trước)' : ''}
      </span>
    </span>
  );
};

const KpiCard: React.FC<{ def: KpiDef }> = ({ def }) => {
  const Icon = def.icon;
  const inner = (
    <Card className={cn('h-full border-border transition-colors', def.to && 'group-hover:border-primary/40', def.highlight && 'border-primary/40')}>
      <CardContent className="flex h-full flex-col gap-2 p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium text-muted-foreground" title={def.info}>
            {def.label}
          </span>
          <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </div>
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className={cn('text-2xl font-bold tabular-nums tracking-tight', def.highlight ? 'text-primary' : 'text-foreground')}>
            {def.value}
          </span>
          {!def.noCompare && <ChangeBadge change={def.change} higherIsBetter={def.higherIsBetter} />}
        </div>
        {def.hint && <p className="text-xs text-muted-foreground">{def.hint}</p>}
      </CardContent>
    </Card>
  );
  return def.to ? (
    <Link to={def.to} className="group rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {inner}
    </Link>
  ) : (
    inner
  );
};

export const KpiGrid: React.FC<{ kpis?: OverviewKpis; period?: StatsPeriodRef | null; loading: boolean }> = ({
  kpis,
  period,
  loading,
}) => {
  if (loading || !kpis) {
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <Skeleton key={i} className="h-[112px] rounded-xl" />
        ))}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {buildKpis(kpis, period).map((def) => (
        <KpiCard key={def.key} def={def} />
      ))}
    </div>
  );
};
