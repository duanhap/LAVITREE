import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { LogIn, Sprout, UserPlus } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { CarePlanHub } from '@/features/carePlans/CarePlanHub';
import type { GardenView } from '@/features/garden/gardenNav';
import { NewPlanButton } from '@/features/garden/NewPlanButton';
import laviHappyImg from '@/assets/brand/lavi-3d-happy-720.webp';

const GARDEN_GUEST_BENEFITS = [
  'Quản lý kế hoạch chăm sóc theo từng lô cây, ngày thu hoạch và hạn cách ly PHI',
  'Xem lịch tuần chung kèm dự báo mưa theo địa điểm canh tác',
  'Lưu các lần khám lá theo từng kế hoạch để theo dõi bệnh của cây qua từng tuần',
];

const VIEW_TEXT: Record<GardenView, { title: string; description: string }> = {
  today: { title: 'Hôm nay', description: 'Việc cần làm trong vườn hôm nay và mấy ngày tới.' },
  calendar: { title: 'Lịch tuần', description: 'Việc của mọi kế hoạch trên một lịch. Chọn địa điểm để xem dự báo mưa theo buổi.' },
  plans: { title: 'Kế hoạch', description: 'Các kế hoạch chăm vườn đang chạy, ngày thu hoạch và hạn phun của từng lô.' },
  alerts: { title: 'Thông báo', description: 'Những việc cần bạn xem. Xử lý xong thì thông báo tự hết.' },
};

/** TASK-73, TASK-75: các mục kế hoạch của "Vườn của tôi". Menu nằm ở GardenLayout. */
export const GardenPage: React.FC<{ view: GardenView }> = ({ view }) => {
  const { user, isAuthenticated } = useAuth();
  const { pathname } = useLocation();
  const next = encodeURIComponent(pathname);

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
                Đăng nhập để tạo kế hoạch chăm vườn, xem lịch tuần theo thời tiết và theo dõi bệnh của từng lô cây.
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
                <Link to={`/login?next=${next}`}>
                  <LogIn className="mr-2 h-4 w-4" /> Đăng nhập để mở Vườn của tôi
                </Link>
              </Button>
              <Button asChild variant="outline" className="h-11">
                <Link to={`/register?next=${next}`}>
                  <UserPlus className="mr-2 h-4 w-4" /> Tạo tài khoản miễn phí
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  const { title, description } = VIEW_TEXT[view];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-foreground sm:text-2xl">{title}</h1>
          <p className="text-xs text-muted-foreground sm:text-sm">{description}</p>
        </div>
        {view === 'plans' && <NewPlanButton />}
      </div>
      <CarePlanHub view={view} />
    </div>
  );
};

export default GardenPage;
