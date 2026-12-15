import React from 'react';
import { Link } from 'react-router-dom';
import { History, LogIn, Sprout, UserCheck, UserPlus } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { CarePlanHub } from '@/features/carePlans/CarePlanHub';
import { useUnreadThreads } from '@/features/expert/useUnreadThreads';
import { badgeText } from '@/features/diagnose/expertReplies';
import laviHappyImg from '@/assets/brand/lavi-3d-happy-720.webp';

const GARDEN_GUEST_BENEFITS = [
  'Quản lý kế hoạch chăm sóc theo từng lô cây, ngày thu hoạch và hạn cách ly PHI',
  'Xem lịch tuần chung kèm dự báo mưa theo địa điểm canh tác',
  'Lưu các lần khám lá theo từng kế hoạch để theo dõi cây hồi phục qua từng tuần',
];

/**
 * TASK-73 Phần 1: Trang "Vườn của tôi" (/garden) đưa CarePlanHub ra mặt tiền
 * cùng lối vào Lịch sử khám và Tư vấn từ chuyên gia.
 */
export const GardenPage: React.FC = () => {
  const { user, isAuthenticated } = useAuth();
  const expertReplies = useUnreadThreads();
  const expertBadge = badgeText(expertReplies);

  if (!isAuthenticated || !user) {
    return (
      <div className="mx-auto max-w-md py-6">
        <Card className="overflow-hidden border-border shadow-sm">
          <div className="bg-brand-mint-soft/60 px-6 pt-6 text-center">
            <img src={laviHappyImg} alt="" className="mx-auto h-28 w-28 object-contain" />
          </div>
          <CardContent className="space-y-5 p-6">
            <div className="space-y-1.5 text-center">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1 text-xs font-semibold text-primary">
                <Sprout className="h-3.5 w-3.5" />
                Vườn của tôi
              </div>
              <h1 className="text-xl font-bold text-foreground">Theo dõi vườn suốt mùa vụ</h1>
              <p className="text-sm text-muted-foreground">
                Đăng nhập để tạo kế hoạch chăm vườn, xem lịch tuần theo thời tiết và lưu tiến trình hồi phục của từng lô cây.
              </p>
            </div>
            <ul className="space-y-2 text-sm text-foreground">
              {GARDEN_GUEST_BENEFITS.map((text) => (
                <li key={text} className="flex gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                  <span>{text}</span>
                </li>
              ))}
            </ul>
            <div className="grid gap-2">
              <Button asChild className="h-11 font-semibold">
                <Link to="/login?next=%2Fgarden">
                  <LogIn className="mr-2 h-4 w-4" /> Đăng nhập để mở Vườn của tôi
                </Link>
              </Button>
              <Button asChild variant="outline" className="h-11">
                <Link to="/register?next=%2Fgarden">
                  <UserPlus className="mr-2 h-4 w-4" /> Tạo tài khoản miễn phí
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6 py-2">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold text-foreground sm:text-2xl">
            <Sprout className="h-5 w-5 text-primary" />
            <span>Vườn của tôi</span>
          </h1>
          <p className="text-xs text-muted-foreground sm:text-sm">
            Theo dõi việc cần làm theo thời tiết, lịch tuần chung và tiến trình hồi phục của từng kế hoạch.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm" className="h-9 gap-1.5 text-xs">
            <Link to="/history">
              <History className="h-3.5 w-3.5 text-primary" />
              <span>Lịch sử khám</span>
            </Link>
          </Button>
          <Button
            asChild
            variant={expertBadge ? 'default' : 'outline'}
            size="sm"
            className="h-9 gap-1.5 text-xs"
          >
            <Link to="/consultations">
              <UserCheck className="h-3.5 w-3.5" />
              <span>Tư vấn từ chuyên gia</span>
              {expertBadge && (
                <span className="ml-0.5 rounded-full bg-red-600 px-1.5 py-0 text-[10px] font-bold text-white">
                  {expertBadge} mới
                </span>
              )}
            </Link>
          </Button>
        </div>
      </div>

      <CarePlanHub />
    </div>
  );
};

export default GardenPage;
