import { useUnreadThreads } from '@/features/expert/useUnreadThreads';
import React, { useState, useEffect } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Database,
  UserCheck,
  Package,
  ShoppingCart,
  Activity,
  ChevronDown,
  Users,
  ArrowLeft,
  Menu,
  ShieldAlert,
  Pill,
  Sparkles,
  LogOut,
  FileText,
  BookOpen,
  PanelLeftClose,
  PanelLeftOpen,
  Moon,
  Sun,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useCurrentUser } from './RequireRole';
import { ROLE_LABELS, canOpenWorkPage } from '@/lib/roles';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import logoImg from '@/assets/brand/lavitree-logo-64.webp';
import { ErrorBoundary } from '@/components/common/ErrorBoundary';
import { orderNavGroups } from './adminNavOrder';
import { useAdminTheme } from './useAdminTheme';
import { AiAlertDot } from '@/features/admin/monitoring/AiAlertDot';
import { useAdminTodo, type AdminTodoCounts } from '@/features/admin/overview/useAdminTodo';

type BadgeKey = 'expert' | 'orders' | 'stock' | 'doses' | 'supplies' | 'knowledge' | 'handbook';

interface AdminNavItem {
  name: string;
  to: string;
  icon: React.ElementType;
  badge?: BadgeKey;
  /** Quản trị viên đã có mục này trong Kho thuốc nên không hiện hai lần. */
  expertOnly?: boolean;
}

interface AdminNavGroup {
  title?: string;
  items: AdminNavItem[];
}

/** Menu theo việc: việc hằng ngày lên đầu, tri thức theo đúng thứ tự làm, hệ thống cuối. */
const adminNavGroups: AdminNavGroup[] = [
  { items: [{ name: 'Tổng quan', to: '/admin', icon: LayoutDashboard }] },
  {
    title: 'Việc hằng ngày',
    items: [
      { name: 'Ca chuyên gia', to: '/admin/escalations', icon: UserCheck, badge: 'expert' },
      { name: 'Đơn hàng', to: '/admin/orders', icon: ShoppingCart, badge: 'orders' },
      { name: 'Kho thuốc & vật tư', to: '/admin/inventory', icon: Package, badge: 'stock' },
    ],
  },
  {
    title: 'Tri thức',
    items: [
      { name: 'Nhập bài báo', to: '/admin/ingest', icon: FileText },
      { name: 'Duyệt tri thức', to: '/admin/knowledge', icon: Database, badge: 'knowledge' },
      { name: 'Sổ tay bệnh', to: '/admin/handbook', icon: BookOpen, badge: 'handbook' },
      { name: 'Gợi ý vật tư', to: '/admin/supplies', icon: Sparkles, badge: 'supplies', expertOnly: true },
      { name: 'Duyệt liều thuốc', to: '/admin/doses', icon: Pill, badge: 'doses', expertOnly: true },
    ],
  },
  {
    title: 'Hệ thống',
    items: [
      { name: 'Sức khỏe AI', to: '/admin/traces', icon: Activity },
      { name: 'Người dùng & Quyền', to: '/admin/users', icon: Users },
    ],
  },
];

/** Đỏ = có người đang chờ (nông dân, đơn); vàng = việc nội bộ nên làm. */
/** Menu admin hiện số thật tới 99 để biết còn bao nhiêu việc; trên 99 ghi "99+". */
const adminBadgeText = (n: number) => (n > 99 ? '99+' : String(n));

const BADGE_STYLE: Record<BadgeKey, { tone: 'red' | 'amber'; label: (n: number, todo?: AdminTodoCounts) => string }> = {
  expert: { tone: 'red', label: (n) => `${n} ca chuyên gia cần xử lý` },
  orders: { tone: 'red', label: (n) => `${n} đơn chờ xác nhận` },
  stock: {
    tone: 'amber',
    label: (n, todo) =>
      todo
        ? [(todo.productRequests ?? 0) > 0 && `${todo.productRequests} thuốc chuyên gia nhờ thêm`, todo.pendingDoseRules > 0 && `${todo.pendingDoseRules} liều chờ duyệt`, (todo.lowStockCount ?? 0) > 0 && `${todo.lowStockCount} thuốc sắp hết hàng`]
            .filter(Boolean)
            .join(', ')
        : `${n} việc ở kho thuốc`,
  },
  supplies: { tone: 'amber', label: (n) => `${n} vật tư trong bài báo chờ gắn thuốc` },
  doses: { tone: 'amber', label: (n) => `${n} liều chờ duyệt` },
  knowledge: { tone: 'amber', label: (n) => `${n} đoạn tri thức chờ duyệt` },
  handbook: { tone: 'amber', label: (n) => `${n} bài sổ tay cần rà soát` },
};

export const AdminShell: React.FC = () => {
  const expertUnread = useUnreadThreads('expert');
  const { data: todo } = useAdminTodo();
  const badgeCount = (key?: BadgeKey): number => {
    if (!key) return 0;
    if (key === 'expert') return expertUnread;
    if (!todo) return 0;
    return {
      orders: todo.pendingOrders ?? 0,
      // Liều chờ duyệt quyết định lịch phun của nông dân nên tính chung vào số của Kho thuốc
      stock: (todo.lowStockCount ?? 0) + (todo.pendingDoseRules ?? 0) + (todo.productRequests ?? 0),
      supplies: todo.pendingProductSuggestions,
      doses: todo.pendingDoseRules ?? 0,
      knowledge: todo.pendingKnowledgeSources,
      handbook: todo.handbookNeedsReview,
    }[key];
  };
  const { user } = useCurrentUser();
  const role = user?.role ?? 'FARMER';
  const isAdmin = role === 'ADMIN';
  const navGroups = orderNavGroups(adminNavGroups, role)
    .map((g) => ({ ...g, items: g.items.filter((it) => canOpenWorkPage(role, it.to) && !(it.expertOnly && isAdmin)) }))
    .filter((g) => g.items.length > 0);
  const navigate = useNavigate();
  const location = useLocation();
  const fullBleed = location.pathname.startsWith('/admin/escalations');
  const [mobileOpen, setMobileOpen] = useState(false);
  const { theme, toggleTheme } = useAdminTheme();
  const themeLabel = theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối';
  const ThemeIcon = theme === 'dark' ? Sun : Moon;
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    return localStorage.getItem('lavitree_admin_sidebar_collapsed') === 'true';
  });

  // Nhóm gập: đang ở trang trong nhóm thì luôn mở
  const [unfolded, setUnfolded] = useState<boolean>(() => localStorage.getItem('lavitree_admin_knowledge_open') === 'true');
  const toggleFold = () => {
    localStorage.setItem('lavitree_admin_knowledge_open', String(!unfolded));
    setUnfolded(!unfolded);
  };

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem('lavitree_admin_sidebar_collapsed', String(next));
      return next;
    });
  };

  const handleLogout = () => {
    localStorage.removeItem('lavitree_token');
    localStorage.removeItem('lavitree_user');
    window.location.href = '/login';
  };

  const SidebarContent = ({ isMobile = false }: { isMobile?: boolean }) => {
    const isMini = collapsed && !isMobile;

    return (
      <div className="flex flex-col h-full bg-card border-r border-border transition-all duration-200">
        {/* Brand & Admin Badge + Nút thu nhỏ menu */}
        <div className={cn(
          'border-b border-border flex items-center transition-all duration-200',
          isMini ? 'p-3 flex-col gap-2 justify-center' : 'p-4 justify-between'
        )}>
          <div className="flex items-center space-x-2.5 min-w-0">
            <img src={logoImg} alt="Lavitree Logo" className="w-8 h-8 object-contain shrink-0" />
            {!isMini && (
              <div className="flex flex-col min-w-0">
                <div className="flex items-center space-x-1.5">
                  <span className="font-bold text-base text-primary tracking-tight">Lavitree</span>
                  {isAdmin && (
                    <span className="px-1.5 py-0.2 text-[9px] font-bold bg-secondary text-primary rounded uppercase">
                      Admin
                    </span>
                  )}
                </div>
                <span className="text-[11px] text-muted-foreground truncate">{isAdmin ? 'Quản trị vận hành' : 'Trang chuyên gia'}</span>
              </div>
            )}
          </div>

          {!isMobile && (
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleCollapsed}
              className="h-7 w-7 text-muted-foreground hover:text-foreground shrink-0"
              title={isMini ? 'Mở rộng menu (Ctrl+B)' : 'Thu nhỏ menu'}
            >
              {isMini ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
            </Button>
          )}
        </div>

        {/* Nav List */}
        <nav className="flex-1 px-2 py-3 overflow-y-auto" aria-label={isAdmin ? 'Menu quản trị' : 'Menu chuyên gia'}>
          {navGroups.map((group, gi) => {
            const inside = group.items.some((it) => location.pathname.startsWith(it.to));
            const folded = group.foldable && !isMini && !unfolded && !inside;
            const waiting = folded ? group.items.reduce((sum, it) => sum + badgeCount(it.badge), 0) : 0;
            return (
            <div key={group.title ?? gi} className={cn('space-y-1', gi > 0 && (isMini ? 'mt-2 border-t border-border pt-2' : 'mt-4'))}>
              {group.title && !isMini && group.foldable && (
                <button
                  type="button"
                  aria-expanded={!folded}
                  disabled={inside}
                  onClick={toggleFold}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-3 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/80 enabled:hover:bg-muted/60 enabled:hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {group.title}
                  {waiting > 0 && (
                    <span
                      aria-label={`${waiting} việc tri thức`}
                      className="min-w-4 rounded-full bg-amber-400 px-1.5 text-center font-bold leading-4 tracking-normal text-amber-950"
                    >
                      {adminBadgeText(waiting)}
                    </span>
                  )}
                  {!inside && <ChevronDown className={cn('ml-auto h-3.5 w-3.5 transition-transform', !folded && 'rotate-180')} aria-hidden="true" />}
                </button>
              )}
              {group.title && !isMini && !group.foldable && (
                <div className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/80">
                  {group.title}
                </div>
              )}
              {!folded && group.items.map((item) => {
                const Icon = item.icon;
                const count = badgeCount(item.badge);
                const style = item.badge ? BADGE_STYLE[item.badge] : null;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === '/admin'}
                    onClick={() => setMobileOpen(false)}
                    title={isMini ? item.name : undefined}
                    className={({ isActive }) =>
                      cn(
                        'relative flex items-center rounded-lg text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        isMini ? 'justify-center p-2.5' : 'space-x-3 px-3 py-2',
                        isActive
                          ? 'bg-secondary text-primary font-bold shadow-2xs'
                          : 'text-muted-foreground hover:text-foreground hover:bg-muted/60'
                      )
                    }
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    {!isMini && <span className="truncate">{item.name}</span>}
                    {item.to === '/admin/traces' && <AiAlertDot mini={isMini} />}
                    {style && count > 0 && (
                      <span
                        aria-label={style.label(count, todo)}
                        title={style.label(count, todo)}
                        className={cn(
                          'min-w-4 rounded-full px-1.5 text-center text-[10px] font-bold leading-4',
                          isMini ? 'absolute right-0.5 top-0.5' : '!ml-auto',
                          style.tone === 'red' ? 'bg-red-600 text-white' : 'bg-amber-400 text-amber-950'
                        )}
                      >
                        {adminBadgeText(count)}
                      </span>
                    )}
                  </NavLink>
                );
              })}
            </div>
            );
          })}
        </nav>

        {/* Back to User Portal & Profile */}
        <div className={cn(
          'border-t border-border bg-muted/20 transition-all duration-200',
          isMini ? 'p-2 space-y-2' : 'p-3 space-y-2.5'
        )}>
          {isAdmin && <Button
            variant="outline"
            size="sm"
            className={cn(
              'border-border bg-card hover:bg-muted text-xs',
              isMini ? 'w-full p-0 h-8 justify-center' : 'w-full justify-start gap-2'
            )}
            asChild
            title={isMini ? 'Về trang người dùng' : undefined}
          >
            <Link to="/">
              <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
              {!isMini && <span>Về Web người dùng</span>}
            </Link>
          </Button>}

          <div className={cn(
            'pt-2 border-t border-border flex items-center',
            isMini ? 'flex-col gap-2 justify-center' : 'justify-between'
          )}>
            {!isMini && (
              <div className="flex flex-col min-w-0 pr-2">
                <span className="text-xs font-semibold truncate text-foreground">
                  {user?.fullName || user?.email || ROLE_LABELS[role]}
                </span>
                <span className="text-[10px] text-muted-foreground">{ROLE_LABELS[role]}</span>
              </div>
            )}
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-muted-foreground hover:text-foreground shrink-0"
              onClick={toggleTheme}
              title={themeLabel}
              aria-label={themeLabel}
            >
              <ThemeIcon className="w-3.5 h-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-muted-foreground hover:text-destructive shrink-0"
              onClick={handleLogout}
              title="Đăng xuất"
            >
              <LogOut className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen flex bg-background text-foreground antialiased selection:bg-brand-mint/40 selection:text-primary relative isolate">
      {/* Background Tech Pattern: NẰM DƯỚI ĐÁY TẤT CẢ PHẦN TỬ UI (-z-10) */}
      <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden" aria-hidden="true">
        <div className="absolute inset-0 bg-tech-circuit opacity-35 [mask-image:radial-gradient(ellipse_95%_80%_at_50%_20%,#000_25%,transparent_90%)]" />
        <div className="absolute -top-36 left-1/2 -translate-x-1/2 w-[800px] h-[450px] rounded-full bg-[radial-gradient(ellipse_at_center,rgba(46,107,63,0.08),transparent_70%)] blur-2xl" />
      </div>

      {/* Desktop Sidebar (>= 1024px) */}
      <aside className={cn(
        'hidden lg:flex lg:flex-col lg:fixed lg:inset-y-0 z-30 transition-all duration-200',
        collapsed ? 'lg:w-16' : 'lg:w-60'
      )}>
        <SidebarContent />
      </aside>

      {/* Main Body: min-w-0 để nội dung rộng (bảng, dòng dài) không kéo cột flex tràn ngang trên mobile (TASK-44) */}
      <div className={cn(
        'relative z-10 flex-1 min-w-0 flex flex-col min-h-screen transition-all duration-200',
        collapsed ? 'lg:pl-16' : 'lg:pl-60'
      )}>
        {/* Mobile Header (< 1024px) */}
        <header className="lg:hidden sticky top-0 z-20 flex items-center justify-between h-14 px-4 border-b border-border bg-card/95 backdrop-blur-md">
          <div className="flex items-center space-x-2">
            <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" className="h-9 w-9">
                  <Menu className="w-5 h-5" />
                  <span className="sr-only">Mở menu</span>
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="p-0 w-72">
                <SheetHeader className="sr-only">
                  <SheetTitle>{isAdmin ? 'Menu quản trị' : 'Menu chuyên gia'}</SheetTitle>
                </SheetHeader>
                <SidebarContent isMobile />
              </SheetContent>
            </Sheet>

            <span className="font-bold text-base text-primary">Lavitree {isAdmin ? 'Admin' : ROLE_LABELS[role]}</span>
          </div>

          <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" className="h-9 w-9" onClick={toggleTheme} title={themeLabel} aria-label={themeLabel}>
            <ThemeIcon className="w-4 h-4" />
          </Button>
          {isAdmin && <Button variant="ghost" size="sm" asChild className="text-xs gap-1">
            <Link to="/">
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Về Web</span>
            </Link>
          </Button>}
          </div>
        </header>

        {/* Content area */}
        <main
          className={cn(
            'flex-1 min-w-0 w-full',
            // Trang Ca chuyên gia là màn chat: tràn hết cỡ, không lề (UAT 21/12)
            fullBleed ? 'p-0' : 'p-3 sm:p-5 lg:p-6 max-w-7xl mx-auto'
          )}
        >
          <ErrorBoundary resetKey={location.pathname}>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
};

export default AdminShell;
