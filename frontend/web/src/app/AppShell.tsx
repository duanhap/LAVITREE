import React from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  ChevronDown,
  Scan,
  Sprout,
  BookOpen,
  MessageSquare,
  ShoppingBag,
  User as UserIcon,
  LogOut,
  Shield,
  History,
  Package,
  UserCheck,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useCurrentUser } from './RequireRole';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import logoImg from '@/assets/brand/lavitree-logo-64.webp';
import { AppFooter } from '@/components/common/AppFooter';
import { LargeTextToggle } from '@/components/common/LargeTextToggle';
import { ErrorBoundary } from '@/components/common/ErrorBoundary';

interface NavItem {
  name: string;
  to: string;
  icon: React.ElementType;
}

const navItems: NavItem[] = [
  { name: 'Khám lá', to: '/', icon: Scan },
  { name: 'Vườn của tôi', to: '/garden', icon: Sprout },
  { name: 'Trợ lý', to: '/chat', icon: MessageSquare },
  { name: 'Sổ tay', to: '/handbook', icon: BookOpen },
  { name: 'Cửa hàng', to: '/store', icon: ShoppingBag },
];

import { useAuth } from '@/context/AuthContext';
import { useUnreadThreads } from '@/features/expert/useUnreadThreads';
import { CONSULTATION_THREAD_ACTIVE_EVENT } from '@/features/expert/thread';
import { isGardenPath } from '@/features/garden/gardenNav';
import { badgeText } from '@/features/diagnose/expertReplies';
import { useCartCount } from '@/features/orders/useCartCount';

// UAT2-7: không hiện mã vai trò tiếng Anh (FARMER...) cho người dùng
const ROLE_LABELS: Record<string, string> = {
  FARMER: 'Nhà vườn',
  EXPERT: 'Chuyên gia',
  ADMIN: 'Quản trị viên',
};

export const AppShell: React.FC = () => {
  const { user, isAuthenticated, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  const isChatRoute = location.pathname.startsWith('/chat');
  const isConsultationsRoute = location.pathname.startsWith('/consultations');
  const isFullHeightRoute = isChatRoute || isConsultationsRoute;
  // TASK-75: lịch sử khám và chat chuyên gia cũng nằm trong "Vườn của tôi"; khung GardenLayout tự lo lề
  const isGardenRoute = isGardenPath(location.pathname);
  const inGarden = (to: string) => to === '/garden' && isGardenRoute;
  const [isConsultationsThreadMobile, setIsConsultationsThreadMobile] = React.useState(false);

  React.useEffect(() => {
    const onThreadActive = (ev: Event) => {
      const active = Boolean((ev as CustomEvent<{ active?: boolean }>).detail?.active);
      setIsConsultationsThreadMobile(active);
    };
    window.addEventListener(CONSULTATION_THREAD_ACTIVE_EVENT, onThreadActive);
    return () => window.removeEventListener(CONSULTATION_THREAD_ACTIVE_EVENT, onThreadActive);
  }, []);
  // Báo trong ứng dụng khi chuyên gia đã trả lời ca khám ảnh hoặc câu hỏi trong chat (TASK-71)
  const expertReplies = useUnreadThreads();
  const expertBadge = badgeText(expertReplies);
  // UAT2-20: số món trong giỏ trên menu Cửa hàng, để biết đã cho vào giỏ chưa
  const cartCount = useCartCount(user?.id, location.pathname);
  const cartBadge = cartCount > 99 ? '99+' : String(cartCount);

  return (
    <div
      className={cn(
        'flex flex-col bg-background text-foreground antialiased selection:bg-brand-mint/40 selection:text-primary relative isolate',
        isFullHeightRoute ? 'h-dvh overflow-clip' : 'min-h-screen'
      )}
    >
      {/* ================= BACKGROUND TECH PATTERN & AMBIENT DECOR: NẰM DƯỚI ĐÁY TẤT CẢ PHẦN TỬ UI (-z-10) ================= */}
      <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden" aria-hidden="true">
        {/* Layer 1: Lưới khối vuông vi mạch + đường chéo xanh 45° (Tech Circuit Grid) */}
        <div className="absolute inset-0 bg-tech-circuit opacity-85 [mask-image:radial-gradient(ellipse_95%_80%_at_50%_25%,#000_30%,transparent_92%)]" />

        {/* Layer 2: Dải vạch chéo xanh nông nghiệp hai bên sườn màn hình */}
        <div className="hidden lg:block absolute top-0 bottom-0 left-0 w-28 xl:w-36 bg-tech-stripes opacity-40 [mask-image:linear-gradient(to_right,#000,transparent)]" />
        <div className="hidden lg:block absolute top-0 bottom-0 right-0 w-28 xl:w-36 bg-tech-stripes opacity-40 [mask-image:linear-gradient(to_left,#000,transparent)]" />

        {/* Layer 3: Luồng sáng hào quang sinh học đa sắc dịu nhẹ */}
        <div className="absolute -top-36 left-1/2 -translate-x-1/2 w-[950px] h-[550px] rounded-full bg-[radial-gradient(ellipse_at_center,rgba(46,107,63,0.12),transparent_70%)] blur-2xl" />
        <div className="absolute top-[28%] -right-24 w-[500px] h-[500px] rounded-full bg-[radial-gradient(circle_at_center,rgba(166,227,204,0.22),transparent_65%)] blur-3xl" />
        <div className="absolute top-[65%] -left-24 w-[550px] h-[550px] rounded-full bg-[radial-gradient(circle_at_center,rgba(46,107,63,0.08),transparent_65%)] blur-3xl" />
      </div>

      {/* ================= DESKTOP HEADER (>= 768px) ================= */}
      {/* Trang chat trên máy tính: tự ẩn để nhường chỗ, đưa chuột lên mép trên (hoặc bấm Tab) thì hiện (xem .auto-hide-header) */}
      {isChatRoute && <div className="auto-hide-header-edge" aria-hidden="true">Menu <ChevronDown className="h-3.5 w-3.5" /></div>}
      <header
        className={cn(
          'sticky top-0 z-40 w-full shrink-0 border-b border-border bg-card/90 backdrop-blur-md',
          isChatRoute && 'auto-hide-header'
        )}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          {/* Logo & Brand */}
          <Link
            to="/"
            className="hidden md:flex items-center space-x-3 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-lg p-1"
          >
            <img
              src={logoImg}
              alt="Lavitree Logo"
              className="w-9 h-9 object-contain group-hover:scale-105 transition-transform"
            />
            <div className="flex flex-col">
              <span className="font-bold text-xl tracking-tight text-primary font-sans leading-none">
                Lavitree
              </span>
              <span className="hidden text-[11px] text-muted-foreground font-medium mt-0.5 lg:block">
                Bác sĩ cây trồng
              </span>
            </div>
          </Link>

          {/* Desktop Navigation Links */}
          <nav className="hidden md:flex items-center space-x-1 lg:space-x-2">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) =>
                    cn(
                      'flex items-center whitespace-nowrap px-2 lg:space-x-2 lg:px-3.5 py-2 rounded-lg text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      isActive || inGarden(item.to)
                        ? 'bg-secondary text-primary shadow-2xs font-semibold'
                        : 'text-muted-foreground hover:text-foreground hover:bg-muted/60'
                    )
                  }
                >
                  <Icon className="hidden w-4 h-4 lg:block" />
                  <span>{item.name}</span>
                  {item.to === '/garden' && expertBadge && (
                    <span
                      aria-label={`${expertReplies} ca có tin mới của chuyên gia`}
                      className="ml-1 min-w-4 h-4 px-1 rounded-full bg-red-600 text-white text-[10px] font-bold leading-4 text-center"
                    >
                      {expertBadge}
                    </span>
                  )}
                  {item.to === '/store' && cartCount > 0 && (
                    <span
                      aria-label={`Giỏ hàng có ${cartCount} món`}
                      title={`Giỏ hàng có ${cartCount} món`}
                      className="ml-1 min-w-5 h-5 px-1.5 rounded-full bg-primary text-white text-xs font-bold leading-5 text-center"
                    >
                      {cartBadge}
                    </span>
                  )}
                </NavLink>
              );
            })}
          </nav>

          {/* Desktop Auth / User Action */}
          <div className="hidden md:flex items-center space-x-3">
            <LargeTextToggle />
            {isAuthenticated && user ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    className="relative flex items-center gap-2.5 h-10 px-2 rounded-full hover:bg-muted"
                  >
                    <span className="relative">
                      <Avatar className="h-8 w-8 border border-border">
                        <AvatarFallback className="bg-secondary text-primary font-bold text-xs">
                          {user.fullName ? user.fullName[0].toUpperCase() : user.email[0].toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                      {expertBadge && (
                      <span
                        aria-label={`${expertReplies} ca có tin mới của chuyên gia`}
                        className="absolute -top-0.5 -right-0.5 min-w-4 h-4 px-1 rounded-full bg-red-600 text-white text-[10px] font-bold leading-4 text-center"
                      >
                        {expertBadge}
                      </span>
                    )}
                    </span>
                    <span className="hidden text-sm font-medium max-w-[120px] truncate text-foreground lg:inline">
                      {user.fullName || user.email.split('@')[0]}
                    </span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuLabel className="font-normal">
                    <div className="flex flex-col space-y-1">
                      <p className="text-sm font-semibold leading-none">{user.fullName || 'Người dùng'}</p>
                      <p className="text-xs leading-none text-muted-foreground">{user.email}</p>
                      <span className="inline-block mt-1 px-2 py-0.5 text-[10px] font-semibold bg-secondary text-primary rounded-full w-fit">
                        {ROLE_LABELS[user.role] ?? user.role}
                      </span>
                    </div>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => navigate('/account')}>
                    <UserIcon className="mr-2 h-4 w-4" />
                    <span>Tài khoản của tôi</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => navigate('/history')}>
                    <History className="mr-2 h-4 w-4" />
                    <span>Lịch sử khám</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => navigate('/consultations')}>
                    <UserCheck className="mr-2 h-4 w-4" />
                    <span>Chat với chuyên gia</span>
                    {expertBadge && (
                      <span className="ml-auto whitespace-nowrap rounded-full bg-red-600 px-1.5 text-[10px] font-bold text-white">
                        {expertBadge} mới
                      </span>
                    )}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => navigate('/orders')}>
                    <Package className="mr-2 h-4 w-4" />
                    <span>Đơn hàng của tôi</span>
                  </DropdownMenuItem>
                  {user.role === 'ADMIN' && (
                    <DropdownMenuItem onClick={() => navigate('/admin')}>
                      <Shield className="mr-2 h-4 w-4 text-primary" />
                      <span className="font-medium text-primary">Trang Quản trị</span>
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={handleLogout} className="text-destructive focus:text-destructive">
                    <LogOut className="mr-2 h-4 w-4" />
                    <span>Đăng xuất</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <Button asChild size="sm" className="font-medium">
                <Link to="/login">Đăng nhập</Link>
              </Button>
            )}
          </div>

          {/* Mobile Top Brand Bar (Visible only on mobile < 768px) */}
          <div className="flex md:hidden items-center justify-between w-full">
            <Link to="/" className="flex min-w-0 items-center space-x-2">
              <img src={logoImg} alt="Lavitree Logo" className="w-8 h-8 shrink-0 object-contain" />
              <span className="hidden truncate font-bold text-lg tracking-tight text-primary font-sans phone:inline">Lavitree</span>
            </Link>
            {/* Cửa sổ hẹp trên máy tính: đủ 5 mục, chỉ hiện biểu tượng, rê chuột thấy tên */}
            <nav aria-label="Điều hướng chính" className="flex min-w-0 items-center overflow-x-auto no-scrollbar phone:hidden">
              {navItems.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  title={item.name}
                  aria-label={item.name}
                  className={({ isActive }) =>
                    cn(
                      'relative flex h-9 w-9 items-center justify-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      isActive || inGarden(item.to) ? 'bg-secondary text-primary' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                    )
                  }
                >
                  <item.icon className="h-4.5 w-4.5" aria-hidden="true" />
                  {((item.to === '/garden' && expertBadge) || (item.to === '/store' && cartCount > 0)) && (
                    <span
                      aria-hidden="true"
                      className={cn('absolute right-1 top-1 h-2 w-2 rounded-full', item.to === '/garden' ? 'bg-red-600' : 'bg-primary')}
                    />
                  )}
                </NavLink>
              ))}
            </nav>
            <div className="flex shrink-0 items-center gap-2">
            <LargeTextToggle compact className="h-8 px-2.5" />
            {isAuthenticated ? (
              <Button
                variant="ghost"
                size="icon"
                className="rounded-full h-9 w-9"
                onClick={() => navigate('/account')}
                aria-label="Mở trang Tài khoản"
              >
                <span className="relative">
                  <Avatar className="h-7 w-7 border border-border">
                    <AvatarFallback className="bg-secondary text-primary font-bold text-xs">
                      {(user?.fullName || user?.email || 'U')[0].toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                  {expertBadge && (
                      <span
                        aria-label={`${expertReplies} ca có tin mới của chuyên gia`}
                        className="absolute -top-0.5 -right-0.5 min-w-4 h-4 px-1 rounded-full bg-red-600 text-white text-[10px] font-bold leading-4 text-center"
                      >
                        {expertBadge}
                      </span>
                    )}
                </span>
              </Button>
            ) : (
              <Button asChild variant="outline" size="sm" className="h-8 text-xs px-3">
                <Link to="/login">Đăng nhập</Link>
              </Button>
            )}
            </div>
          </div>
        </div>
      </header>

      {/* ================= MAIN CONTENT AREA ================= */}
      {/* Khi ở trang /chat: Bung full màn hình như Messenger / ChatGPT (không giới hạn max-w) */}
      <main
        className={cn(
          "relative z-10 flex-1 w-full",
          isFullHeightRoute
            ? cn(
                "flex-1 min-h-0 p-0 m-0 max-w-none overflow-hidden",
                isConsultationsThreadMobile ? "pb-0" : "phone:pb-16"
              )
            : isGardenRoute
              ? 'max-w-none'
              : "max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-6"
        )}
      >
        <ErrorBoundary resetKey={location.pathname}>
          <Outlet />
        </ErrorBoundary>
      </main>

      {/* ================= CHÂN TRANG (FOOTER) ================= */}
      {/* Trong "Vườn của tôi" (đã đăng nhập) không hiện chân trang, giống trang quản trị */}
      {!isFullHeightRoute && !(isGardenRoute && isAuthenticated) && <AppFooter />}

      {/* ================= THANH MENU DƯỚI: CHỈ ĐIỆN THOẠI (màn cảm ứng < 768px) ================= */}
      {/* Cửa sổ trình duyệt thu hẹp trên máy tính không hiện thanh này: menu nằm trên đầu trang */}
      {/* Fixed at bottom, 5 items matching screens.md section 3; ẩn khi đang mở đoạn chat chuyên gia để ô nhập không bị che */}
      <nav
        aria-label="Điều hướng chính di động"
        className={cn(
          "hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-card/95 backdrop-blur-md border-t border-border items-center justify-around px-1 shadow-lg",
          !isConsultationsThreadMobile && "phone:flex"
        )}
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                cn(
                  'flex flex-col items-center justify-center flex-1 min-w-0 h-full py-1 px-0.5 text-[10.5px] font-medium transition-colors select-none focus-visible:outline-none',
                  isActive || inGarden(item.to)
                    ? 'text-primary font-semibold'
                    : 'text-muted-foreground hover:text-foreground'
                )
              }
            >
              {({ isActive }) => (
                <>
                  <div
                    className={cn(
                      'relative p-1 rounded-full transition-transform',
                      isActive || inGarden(item.to) ? 'bg-secondary text-primary scale-105' : ''
                    )}
                  >
                    <Icon className="w-4.5 h-4.5" />
                    {item.to === '/garden' && expertBadge && (
                      <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-red-600" aria-label="Có tin mới của chuyên gia" />
                    )}
                    {item.to === '/store' && cartCount > 0 && (
                      <span
                        className="absolute -top-1 -right-2 min-w-4 h-4 px-1 rounded-full bg-primary text-white text-[10px] font-bold leading-4 text-center"
                        aria-label={`Giỏ hàng có ${cartCount} món`}
                      >
                        {cartBadge}
                      </span>
                    )}
                  </div>
                  <span className="mt-0.5 tracking-tight truncate max-w-full">
                    {item.name}
                  </span>
                </>
              )}
            </NavLink>
          );
        })}
      </nav>
    </div>
  );
};

export default AppShell;
