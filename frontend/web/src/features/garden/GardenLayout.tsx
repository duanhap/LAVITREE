import React, { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { Bell, CalendarDays, History, PanelLeftClose, PanelLeftOpen, Sprout, Sun, UserCheck } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { Button } from '@/components/ui/button';
import { badgeText } from '@/features/diagnose/expertReplies';
import { CONSULTATION_THREAD_ACTIVE_EVENT } from '@/features/expert/thread';
import { useUnreadThreads } from '@/features/expert/useUnreadThreads';
import { cn } from '@/lib/utils';
import { useGardenAlerts } from './useGardenAlerts';

interface GardenNavItem {
  to: string;
  label: string;
  /** Tên ngắn cho thanh tab trên điện thoại */
  short: string;
  icon: React.ElementType;
  badge?: 'alerts' | 'expert';
}

const GROUPS: Array<{ title: string; items: GardenNavItem[] }> = [
  {
    title: 'Chăm vườn',
    items: [
      { to: '/garden', label: 'Hôm nay', short: 'Hôm nay', icon: Sun },
      { to: '/garden/calendar', label: 'Lịch tuần', short: 'Lịch', icon: CalendarDays },
      { to: '/garden/plans', label: 'Kế hoạch', short: 'Kế hoạch', icon: Sprout },
      { to: '/history', label: 'Lịch sử khám', short: 'Lịch sử', icon: History },
    ],
  },
  {
    title: 'Trao đổi',
    items: [
      { to: '/garden/alerts', label: 'Thông báo', short: 'Thông báo', icon: Bell, badge: 'alerts' },
      { to: '/consultations', label: 'Chat chuyên gia', short: 'Chuyên gia', icon: UserCheck, badge: 'expert' },
    ],
  },
];
const ITEMS = GROUPS.flatMap((g) => g.items);
const COLLAPSED_KEY = 'lavitree_garden_sidebar_collapsed';

const readCollapsed = () => {
  try {
    return window.localStorage.getItem(COLLAPSED_KEY) === 'true';
  } catch {
    return false;
  }
};

/** TASK-75: khung chung của "Vườn của tôi". Máy tính: menu trái. Màn hẹp: thanh tab ngang. */
export const GardenLayout: React.FC = () => {
  const { user, isAuthenticated } = useAuth();
  const signedIn = Boolean(isAuthenticated && user);
  const { pathname } = useLocation();
  const isChat = pathname.startsWith('/consultations');
  const expertUnread = useUnreadThreads();
  const gardenAlerts = useGardenAlerts(signedIn);

  const [collapsed, setCollapsed] = useState(readCollapsed);
  // Ở mục Chat, menu thu nhỏ sẵn để khung chat đủ rộng; lựa chọn mở ra không ghi đè lựa chọn của các mục khác
  const [chatExpanded, setChatExpanded] = useState(false);
  const mini = isChat ? !chatExpanded : collapsed;
  const [threadOpen, setThreadOpen] = useState(false);
  const tabs = useRef<HTMLElement>(null);

  useEffect(() => {
    const onActive = (ev: Event) =>
      setThreadOpen(Boolean((ev as CustomEvent<{ active?: boolean }>).detail?.active));
    window.addEventListener(CONSULTATION_THREAD_ACTIVE_EVENT, onActive);
    return () => window.removeEventListener(CONSULTATION_THREAD_ACTIVE_EVENT, onActive);
  }, []);

  // Tab đang chọn luôn nằm trong phần nhìn thấy của thanh tab ngang
  useEffect(() => {
    const bar = tabs.current;
    const active = bar?.querySelector<HTMLElement>('[aria-current="page"]');
    if (bar && active) bar.scrollLeft = active.offsetLeft - (bar.clientWidth - active.offsetWidth) / 2;
  }, [pathname, threadOpen]);

  if (!signedIn) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6 sm:py-6 lg:px-8">
        <Outlet />
      </div>
    );
  }

  const counts = { alerts: gardenAlerts + expertUnread, expert: expertUnread };
  const badgeOf = (item: GardenNavItem) => (item.badge ? badgeText(counts[item.badge]) : null);
  const badgeLabel = (item: GardenNavItem) =>
    item.badge === 'expert' ? `${counts.expert} ca có tin mới` : `${counts.alerts} thông báo cần xem`;

  const toggle = () => {
    if (isChat) {
      setChatExpanded((v) => !v);
      return;
    }
    const next = !collapsed;
    setCollapsed(next);
    try {
      window.localStorage.setItem(COLLAPSED_KEY, String(next));
    } catch {
      // Trình duyệt chặn bộ nhớ: chỉ không nhớ lựa chọn
    }
  };
  const toggleLabel = mini ? 'Mở rộng menu vườn' : 'Thu nhỏ menu vườn';

  return (
    <div className={cn('flex min-w-0 flex-col lg:flex-row', isChat && 'h-full min-h-0')}>
      {/* Máy tính (>= 1024px): menu trái cùng kiểu trang quản trị */}
      <aside
        className={cn(
          'hidden shrink-0 flex-col border-r border-border bg-card transition-[width] duration-200 lg:flex',
          isChat ? 'h-full' : 'sticky top-16 h-[calc(100dvh-4rem)] self-start',
          mini ? 'w-16' : 'w-56'
        )}
      >
        <div className={cn('flex items-center border-b border-border', mini ? 'justify-center p-3' : 'justify-between px-4 py-3')}>
          {!mini && <span className="truncate text-sm font-bold text-foreground">Vườn của tôi</span>}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={toggle}
            aria-label={toggleLabel}
            title={toggleLabel}
            className="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground"
          >
            {mini ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </Button>
        </div>
        <nav aria-label="Menu Vườn của tôi" className="flex-1 space-y-4 overflow-y-auto px-2 py-3">
          {GROUPS.map((group) => (
            <div key={group.title} className="space-y-1">
              {!mini && <p className="px-3 text-[11px] font-medium text-muted-foreground">{group.title}</p>}
              {group.items.map((item) => {
                const badge = badgeOf(item);
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === '/garden'}
                    title={mini ? item.label : undefined}
                    className={({ isActive }) =>
                      cn(
                        'relative flex items-center rounded-lg text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        mini ? 'justify-center p-2.5' : 'gap-3 px-3 py-2',
                        isActive
                          ? 'bg-secondary font-bold text-primary'
                          : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                      )
                    }
                  >
                    <item.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className={mini ? 'sr-only' : 'truncate'}>{item.label}</span>
                    {badge && (
                      <span
                        aria-label={badgeLabel(item)}
                        className={cn(
                          'min-w-4 rounded-full bg-red-600 px-1 text-center text-[10px] font-bold leading-4 text-white',
                          mini ? 'absolute right-0.5 top-0.5' : 'ml-auto'
                        )}
                      >
                        {badge}
                      </span>
                    )}
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>
      </aside>

      {/* Màn hẹp (< 1024px): thanh tab ngang. Đang mở đoạn chat trên điện thoại thì nhường chỗ cho ô nhập */}
      <nav
        ref={tabs}
        aria-label="Các mục Vườn của tôi"
        className={cn(
          'z-20 flex shrink-0 gap-1 overflow-x-auto border-b border-border bg-card px-2 [scrollbar-width:none] lg:hidden [&::-webkit-scrollbar]:hidden',
          isChat ? 'relative' : 'sticky top-16',
          isChat && threadOpen && 'max-md:hidden'
        )}
      >
        {ITEMS.map((item) => {
          const badge = badgeOf(item);
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/garden'}
              className={({ isActive }) =>
                cn(
                  'flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-2.5 text-[13px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                  isActive ? 'border-primary font-bold text-primary' : 'border-transparent text-muted-foreground'
                )
              }
            >
              {item.short}
              {badge && (
                <span
                  aria-label={badgeLabel(item)}
                  className="min-w-4 rounded-full bg-red-600 px-1 text-center text-[10px] font-bold leading-4 text-white"
                >
                  {badge}
                </span>
              )}
            </NavLink>
          );
        })}
      </nav>

      <div className={cn('min-w-0 flex-1', isChat ? 'min-h-0' : 'px-4 pb-24 pt-4 sm:px-6 sm:pt-6 md:pb-8 lg:px-8')}>
        <div className={isChat ? 'h-full' : 'mx-auto max-w-6xl'}>
          <Outlet />
        </div>
      </div>
    </div>
  );
};

export default GardenLayout;
