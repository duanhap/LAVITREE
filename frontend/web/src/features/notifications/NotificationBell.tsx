import React, { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { fetchCarePlanProposals, fetchCarePlans } from '@/features/carePlans/carePlanApi';
import { isRainRecheck } from '@/features/carePlans/rainRecheck';
import { todayIso } from '@/features/carePlans/scheduleText';
import { getOrderStatusMeta } from '@/features/orders/status';
import { fetchMyThreads } from '@/features/expert/threadApi';
import { useUnreadThreads } from '@/features/expert/useUnreadThreads';
import { CARE_PLANS_CHANGED_EVENT } from '@/features/carePlans/carePlanEvents';
import { openProposals } from '@/features/carePlans/hubFilter';
import { buildGroups, gardenNoticeItems, keepSeen, orderChanges, planItems, seenFrom, unseenCount, type NotifyOrder, type SeenOrders } from './notify';

const POLL_MS = 60_000;
const seenKey = (userId: string) => `lavitree_seen_orders_${userId}`;
const seenNoticesKey = (userId: string) => `lavitree_seen_notices_${userId}`;

function readSeenNotices(userId: string): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(seenNoticesKey(userId)) || '[]');
    return new Set(Array.isArray(raw) ? raw.filter((x) => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

function readSeen(userId: string): SeenOrders | null {
  try {
    const raw = localStorage.getItem(seenKey(userId));
    return raw ? (JSON.parse(raw) as SeenOrders) : null;
  } catch {
    return null;
  }
}

/** Chuông trên menu: việc vườn tới hạn, tin chuyên gia, đơn đổi trạng thái. Bấm dòng nào đi thẳng tới chỗ đó. */
export const NotificationBell: React.FC<{ userId: string; compact?: boolean }> = ({ userId, compact }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const expertUnread = useUnreadThreads();
  const plansQ = useQuery({ queryKey: ['notify-plans', userId], queryFn: () => fetchCarePlans('ACTIVE'), refetchInterval: POLL_MS, staleTime: 30_000 });
  const proposalsQ = useQuery({
    queryKey: ['notify-proposals', userId],
    queryFn: () => fetchCarePlanProposals('PENDING'),
    refetchInterval: POLL_MS,
    staleTime: 30_000,
  });
  const ordersQ = useQuery({
    queryKey: ['notify-orders', userId],
    queryFn: async () => (await apiClient.get<NotifyOrder[]>('/orders')).data,
    refetchInterval: POLL_MS,
    staleTime: 30_000,
  });
  // Chỉ hỏi chi tiết khi có tin mới, để dòng thông báo dẫn thẳng tới đúng ca
  const threadsQ = useQuery({
    queryKey: ['notify-threads', userId, expertUnread],
    queryFn: async () => (await fetchMyThreads(1, 10)).items,
    enabled: expertUnread > 0,
    refetchInterval: POLL_MS,
    staleTime: 15_000,
  });
  const [seen, setSeen] = useState<SeenOrders | null>(() => readSeen(userId));
  const orders = useMemo(() => ordersQ.data ?? [], [ordersQ.data]);

  const markOrdersSeen = React.useCallback(() => {
    if (!ordersQ.data) return;
    const next = seenFrom(ordersQ.data);
    localStorage.setItem(seenKey(userId), JSON.stringify(next));
    setSeen((prev) => keepSeen(prev, next));
  }, [ordersQ.data, userId]);

  // Lần đầu: coi mọi đơn hiện có là đã thấy. Đang ở trang Đơn hàng thì cũng là đã thấy.
  useEffect(() => {
    if (ordersQ.data && (seen === null || location.pathname.startsWith('/orders'))) markOrdersSeen();
  }, [ordersQ.data, seen, location.pathname, markOrdersSeen]);

  // Vừa cất, lấy ra lại hay sửa kế hoạch thì chuông đổi ngay, không đợi lượt tải định kỳ
  const { refetch: refetchPlans } = plansQ;
  const { refetch: refetchProposals } = proposalsQ;
  useEffect(() => {
    const reload = () => {
      void refetchPlans();
      void refetchProposals();
    };
    window.addEventListener(CARE_PLANS_CHANGED_EVENT, reload);
    return () => window.removeEventListener(CARE_PLANS_CHANGED_EVENT, reload);
  }, [refetchPlans, refetchProposals]);
  const [seenNotices, setSeenNotices] = useState(() => readSeenNotices(userId));

  const label = (s: string) => getOrderStatusMeta(s).label;
  const today = todayIso();
  const shownPlans = plansQ.data ?? [];
  const shownProposals = openProposals(proposalsQ.data ?? [], shownPlans).filter((x) => !isRainRecheck(x));
  const planNotices = [...gardenNoticeItems(shownPlans, shownProposals, today), ...planItems(shownPlans, today)];
  const groups = buildGroups(planNotices, expertUnread, orderChanges(orders, seen, label), threadsQ.data);
  const total = unseenCount(groups, expertUnread, seenNotices);

  /** Mở chuông = đã thấy mọi việc đang có. Chỉ giữ khóa còn hiện, để bộ nhớ không phình. */
  const markNoticesSeen = () => {
    const keys = groups.flatMap((g) => g.items.map((it) => it.key));
    const next = new Set(keys);
    localStorage.setItem(seenNoticesKey(userId), JSON.stringify(keys));
    setSeenNotices(next);
  };
  const badge = total > 99 ? '99+' : String(total);

  return (
    <DropdownMenu onOpenChange={(open) => open && markNoticesSeen()}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={cn('relative rounded-full', compact ? 'h-9 w-9' : 'h-10 w-10')}
          aria-label={total > 0 ? `Thông báo: ${total} việc mới` : 'Thông báo: không có gì mới'}
          title="Thông báo"
        >
          <Bell className="h-5 w-5" />
          {total > 0 && (
            <span className="absolute -top-0.5 -right-0.5 min-w-4 h-4 px-1 rounded-full bg-red-600 text-white text-[10px] font-bold leading-4 text-center">
              {badge}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 max-h-[70vh] overflow-y-auto">
        <DropdownMenuLabel className="text-sm">Thông báo</DropdownMenuLabel>
        {groups.length === 0 && <p className="px-2 pb-3 pt-1 text-sm text-muted-foreground">Chưa có gì cần bạn xem.</p>}
        {groups.map((g, gi) => (
          <React.Fragment key={g.name}>
            {gi > 0 && <DropdownMenuSeparator />}
            <p className="px-2 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{g.name}</p>
            {g.items.map((it) => (
              <DropdownMenuItem
                key={it.key}
                className="flex flex-col items-start gap-0.5 py-2"
                onClick={() => {
                  if (g.name === 'Đơn hàng') markOrdersSeen();
                  navigate(it.to);
                }}
              >
                <span className={cn('text-sm font-medium leading-snug', it.urgent && 'text-red-700 dark:text-red-400')}>{it.text}</span>
                {it.sub && <span className="text-xs text-muted-foreground">{it.sub}</span>}
              </DropdownMenuItem>
            ))}
          </React.Fragment>
        ))}
        {groups.some((g) => g.name === 'Kế hoạch') && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="justify-center text-sm font-semibold text-primary" onClick={() => navigate('/garden')}>
              Xem tất cả ở Vườn của tôi
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
