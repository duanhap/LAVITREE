import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ChevronRight,
  History,
  LogIn,
  LogOut,
  Mail,
  MessageSquare,
  Package,
  Phone,
  CalendarDays,
  Shield,
  Sprout,
  UserCheck,
  UserPlus,
  ShoppingBag,
} from 'lucide-react';
import apiClient from '@/lib/api-client';
import { formatDate } from '@/lib/format';
import { ROLE_LABELS } from '@/lib/roles';
import { useAuth } from '@/context/AuthContext';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import laviHappyImg from '@/assets/brand/lavi-3d-happy-720.webp';
import { useUnreadThreads } from '@/features/expert/useUnreadThreads';

interface MeResponse {
  id: string;
  email: string;
  full_name: string;
  phone?: string | null;
  role: string;
  created_at?: string;
}

interface MenuItem {
  to: string;
  label: string;
  description: string;
  icon: React.ElementType;
  highlight?: boolean;
}

const GUEST_BENEFITS = [
  'Lưu lại lịch sử khám lá để theo dõi bệnh của cây',
  'Đặt mua vật tư và xem lại đơn hàng',
  'Trò chuyện với Lavi không giới hạn 5 lượt/ngày như khách',
];

/**
 * W-10: Tài khoản. Khách thấy lời mời đăng nhập.
 * TASK-70: người đã đăng nhập thấy trang tổng hợp: Cần bạn xem, lịch tuần chung mọi vườn, kế hoạch đang chạy,
 * rồi tới hồ sơ và lối tắt (gọn lại).
 */
export const AccountPage: React.FC = () => {
  const { user, isAuthenticated, logout } = useAuth();
  const expertReplies = useUnreadThreads();
  const navigate = useNavigate();

  // Thông tin trong JWT không có số điện thoại / ngày tạo; lấy bản đầy đủ từ Core
  const { data: me } = useQuery({
    queryKey: ['auth', 'me', user?.id],
    queryFn: async () => (await apiClient.get<MeResponse>('/auth/me')).data,
    enabled: isAuthenticated,
    staleTime: 5 * 60_000,
  });

  if (!isAuthenticated || !user) {
    return (
      <div className="mx-auto max-w-md py-6">
        <Card className="overflow-hidden border-border shadow-sm">
          <div className="bg-brand-mint-soft/60 px-6 pt-6 text-center">
            <img src={laviHappyImg} alt="" className="mx-auto h-28 w-28 object-contain" />
          </div>
          <CardContent className="space-y-5 p-6">
            <div className="space-y-1 text-center">
              <h1 className="text-xl font-bold text-foreground">Bạn chưa đăng nhập</h1>
              <p className="text-sm text-muted-foreground">
                Vẫn khám lá được như bình thường. Đăng nhập để Lavi nhớ vườn của bạn.
              </p>
            </div>
            <ul className="space-y-2 text-sm text-foreground">
              {GUEST_BENEFITS.map((text) => (
                <li key={text} className="flex gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                  <span>{text}</span>
                </li>
              ))}
            </ul>
            <div className="grid gap-2">
              <Button asChild className="h-11 font-semibold">
                <Link to="/login?next=%2Faccount">
                  <LogIn className="mr-2 h-4 w-4" /> Đăng nhập
                </Link>
              </Button>
              <Button asChild variant="outline" className="h-11">
                <Link to="/register?next=%2Faccount">
                  <UserPlus className="mr-2 h-4 w-4" /> Tạo tài khoản miễn phí
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  const fullName = me?.full_name || user.fullName || user.email.split('@')[0];
  const phone = me?.phone ?? user.phone;
  const createdAt = me?.created_at ?? user.createdAt;

  const menu: MenuItem[] = [
    {
      to: '/history',
      label: 'Lịch sử khám',
      description: 'Các lần khám lá đã lưu',
      icon: History,
    },
    {
      to: '/consultations',
      label: 'Chat với chuyên gia',
      description: expertReplies > 0 ? `${expertReplies} ca có tin mới` : 'Các ca bạn đã nhờ chuyên gia xem',
      icon: UserCheck,
      highlight: expertReplies > 0,
    },
    { to: '/orders', label: 'Đơn hàng của tôi', description: 'Theo dõi đơn vật tư', icon: Package },
    { to: '/chat', label: 'Trò chuyện với Lavi', description: 'Hỏi thêm về vườn của bạn', icon: MessageSquare },
    { to: '/store', label: 'Cửa hàng vật tư', description: 'Thuốc và vật tư theo bệnh', icon: ShoppingBag },
  ];
  if (user.role === 'EXPERT') {
    menu.push({ to: '/admin/escalations', label: 'Trang chuyên gia', description: 'Trả lời ca, duyệt tri thức và liều thuốc', icon: Shield });
  }
  if (user.role === 'ADMIN') {
    menu.push({ to: '/admin', label: 'Trang quản trị', description: 'Tri thức, kho, ca cần duyệt', icon: Shield });
  }

  const handleLogout = () => {
    logout();
    navigate('/');
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6 py-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-foreground">Chào {fullName}</h1>
        <Button asChild size="sm" variant="outline" className="gap-1.5 text-xs">
          <Link to="/garden">
            <Sprout className="h-3.5 w-3.5 text-primary" />
            <span>Mở Vườn của tôi &amp; Lịch tuần</span>
          </Link>
        </Button>
      </div>

      {/* Hồ sơ và lối tắt */}
      <section aria-labelledby="hub-profile" className="space-y-2">
        <h2 id="hub-profile" className="text-base font-bold text-foreground">Tài khoản và đơn hàng</h2>
        <Card className="border-border shadow-sm">
          <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center">
            <Avatar className="h-12 w-12 border border-border">
              <AvatarFallback className="bg-secondary text-lg font-bold text-primary">
                {fullName[0]?.toUpperCase()}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="truncate font-semibold text-foreground">{fullName}</p>
                <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-semibold text-primary">
                  {ROLE_LABELS[user.role]}
                </span>
              </div>
              <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <div className="flex min-w-0 items-center gap-1.5">
                  <Mail className="h-3.5 w-3.5 shrink-0" />
                  <dt className="sr-only">Email</dt>
                  <dd className="truncate">{user.email}</dd>
                </div>
                <div className="flex items-center gap-1.5">
                  <Phone className="h-3.5 w-3.5 shrink-0" />
                  <dt className="sr-only">Số điện thoại</dt>
                  <dd>{phone || 'Chưa có số điện thoại'}</dd>
                </div>
                {createdAt && (
                  <div className="flex items-center gap-1.5">
                    <CalendarDays className="h-3.5 w-3.5 shrink-0" />
                    <dt className="sr-only">Ngày tham gia</dt>
                    <dd>Tham gia từ {formatDate(createdAt, false)}</dd>
                  </div>
                )}
              </dl>
            </div>
          </CardContent>
          <nav aria-label="Lối tắt tài khoản" className="grid grid-cols-1 border-t border-border sm:grid-cols-2">
            {menu.map(({ to, label, description, icon: Icon, highlight }) => (
              <Link
                key={to}
                to={to}
                className="flex min-h-[52px] items-center gap-3 border-b border-border px-4 py-2 transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none sm:odd:border-r"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-secondary text-primary">
                  <Icon className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-foreground">{label}</span>
                  <span className={highlight ? 'block text-xs font-semibold text-red-600 dark:text-red-400' : 'block text-xs text-muted-foreground'}>
                    {description}
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              </Link>
            ))}
          </nav>
          <div className="p-3">
            <Button
              type="button"
              variant="outline"
              onClick={handleLogout}
              className="h-10 w-full border-destructive/40 text-destructive hover:bg-destructive/5 hover:text-destructive"
            >
              <LogOut className="mr-2 h-4 w-4" /> Đăng xuất
            </Button>
          </div>
        </Card>
      </section>
    </div>
  );
};

export default AccountPage;
