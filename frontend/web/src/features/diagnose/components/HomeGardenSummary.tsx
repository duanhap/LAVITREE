import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, BookOpen, CalendarDays, Sprout, UserCheck } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { fetchCareCalendar } from '@/features/carePlans/carePlanApi';
import { HUB_FILTER_EVENT, hiddenPlanIds } from '@/features/carePlans/hubFilter';
import { useAuth } from '@/context/AuthContext';
import { formatDateDdMm, todayIso } from '@/features/carePlans/scheduleText';
import { fetchMyThreads } from '@/features/expert/threadApi';
import { useUnreadThreads } from '@/features/expert/useUnreadThreads';
import {
  countOverdueSteps,
  selectHandbookDiseases,
} from '../recoveryHelpers';

/**
 * TASK-73 Phần 1: 3 khối tóm tắt gọn trên Trang chủ cho người đã đăng nhập:
 * 1. Việc hôm nay của vườn (tối đa 3 việc + ngày hái gần nhất)
 * 2. Ca chuyên gia (số ca chờ / tin mới, không hứa thời gian trả lời)
 * 3. 3 bệnh trong Sổ tay đúng cây đang trồng
 */
export const HomeGardenSummary: React.FC = () => {
  const today = todayIso();
  const thirtyDaysAgo = useMemo(() => {
    const d = new Date(`${today}T00:00:00`);
    d.setDate(d.getDate() - 30);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }, [today]);
  const unreadCount = useUnreadThreads();

  const calendarQuery = useQuery({
    queryKey: ['home', 'care-calendar', thirtyDaysAgo, today],
    queryFn: () => fetchCareCalendar(thirtyDaysAgo, today),
    staleTime: 60_000,
  });

  const threadsQuery = useQuery({
    queryKey: ['home', 'expert-threads'],
    queryFn: () => fetchMyThreads(1, 1),
    staleTime: 60_000,
  });

  const diseasesQuery = useQuery({
    queryKey: ['home', 'diseases'],
    queryFn: async () => {
      const res = await apiClient.get<
        Array<{ classCode?: string; plantName?: string; commonNameVi?: string }>
      >('/diseases');
      return (res.data || [])
        .filter((d) => Boolean(d.classCode) && !d.classCode!.endsWith('___healthy'))
        .map((d) => ({
          classCode: d.classCode!,
          plantName: d.plantName || '',
          commonNameVi: d.commonNameVi || d.classCode!,
        }));
    },
    staleTime: 10 * 60_000,
  });

  // Kế hoạch đã bấm ẩn (con mắt) ở Vườn của tôi thì Trang chủ cũng bỏ qua: không tính việc hôm nay, quá hạn, ngày hái
  // (UAT 21/12: ẩn rồi mà Trang chủ vẫn báo "4 việc quá hạn")
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [hidden, setHidden] = useState(() => hiddenPlanIds(localStorage, userId));
  useEffect(() => {
    const reload = () => setHidden(hiddenPlanIds(localStorage, userId));
    reload();
    window.addEventListener(HUB_FILTER_EVENT, reload);
    window.addEventListener('storage', reload);
    return () => {
      window.removeEventListener(HUB_FILTER_EVENT, reload);
      window.removeEventListener('storage', reload);
    };
  }, [userId]);
  const plans = useMemo(() => (calendarQuery.data?.plans ?? []).filter((p) => !hidden.has(p.id)), [calendarQuery.data, hidden]);

  // Tối đa 3 việc hôm nay (ưu tiên bước scheduled_date == today, sau đó là việc TODO sắp tới)
  const todayTasks = useMemo(() => {
    const items: Array<{ planId: string; planTitle: string; stepId: string; title: string; date: string | null }> = [];
    for (const plan of plans) {
      for (const step of plan.steps || []) {
        if (step.status !== 'TODO') continue;
        if (step.scheduled_date === today) {
          items.push({
            planId: plan.id,
            planTitle: plan.title,
            stepId: step.id,
            title: step.title,
            date: step.scheduled_date,
          });
        }
      }
    }
    if (items.length < 3) {
      for (const plan of plans) {
        for (const step of plan.steps || []) {
          if (step.status !== 'TODO' || step.scheduled_date === today) continue;
          if (!step.scheduled_date || step.scheduled_date < today) continue;
          items.push({
            planId: plan.id,
            planTitle: plan.title,
            stepId: step.id,
            title: step.title,
            date: step.scheduled_date,
          });
        }
      }
    }
    return items.slice(0, 3);
  }, [plans, today]);

  const overdueCount = useMemo(() => countOverdueSteps(plans, today), [plans, today]);

  const nearestHarvest = useMemo(() => {
    const withHarvest = plans
      .filter((p) => p.harvest_date && p.days_to_harvest !== null && p.days_to_harvest !== undefined && p.days_to_harvest >= 0)
      .sort((a, b) => (a.days_to_harvest ?? 9999) - (b.days_to_harvest ?? 9999));
    return withHarvest[0] ?? null;
  }, [plans]);
  // UAT 21/12 (rà UX): kế hoạch đã qua ngày hái từng hiện "Hái sau -20 ngày"; giờ báo rõ và mở kế hoạch để sửa
  const pastHarvest = useMemo(
    () => plans.find((p) => p.harvest_date && typeof p.days_to_harvest === 'number' && p.days_to_harvest < 0) ?? null,
    [plans]
  );

  const activeThreads = useMemo(() => threadsQuery.data?.items ?? [], [threadsQuery.data]);
  const totalThreadCount = threadsQuery.data?.total ?? activeThreads.length;
  const pendingThreadCount =
    (threadsQuery.data?.status_counts?.waiting ?? 0) +
    (threadsQuery.data?.status_counts?.discussing ?? 0);

  // 3 bệnh trong Sổ tay đúng cây đang trồng (73-6: không trộn cây khác nếu ít hơn 3)
  const { hasOwnedPlants, items: matchedDiseases } = useMemo(
    () =>
      selectHandbookDiseases(
        diseasesQuery.data ?? [],
        plans.map((p) => p.plant_name)
      ),
    [diseasesQuery.data, plans]
  );

  return (
    <section aria-labelledby="home-garden-hub" className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 id="home-garden-hub" className="text-base sm:text-lg font-bold text-foreground">
          Tổng quan vườn của bạn
        </h2>
        <Link
          to="/garden"
          className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
        >
          <span>Mở Vườn của tôi</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Khối 1: Việc hôm nay của vườn */}
        <Card className="border-border bg-card shadow-2xs flex flex-col">
          <CardHeader className="pb-2 pt-4 px-4">
            <CardTitle className="flex items-center justify-between gap-2 text-sm font-bold">
              <span className="flex items-center gap-2">
                <Sprout className="h-4 w-4 text-primary shrink-0" />
                <span>Việc hôm nay của vườn</span>
              </span>
              {pastHarvest ? (
                <Link
                  to={`/garden/plans/${pastHarvest.id}`}
                  className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-800 hover:bg-red-200"
                >
                  Đã quá ngày hái {Math.abs(pastHarvest.days_to_harvest as number)} ngày, bấm để sửa
                </Link>
              ) : nearestHarvest && (
                <Badge variant="secondary" className="text-[10px] font-semibold">
                  {nearestHarvest.days_to_harvest === 0 ? 'Hái hôm nay' : `Hái sau ${nearestHarvest.days_to_harvest} ngày`}
                </Badge>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="px-4 pb-4 flex-1 flex flex-col justify-between space-y-3 text-xs">
            {calendarQuery.isLoading ? (
              <div className="h-20 rounded-xl bg-muted/50 animate-pulse" />
            ) : plans.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border bg-muted/20 p-3 space-y-2">
                <p className="text-muted-foreground leading-relaxed">
                  Bạn chưa có kế hoạch chăm vườn nào. Lập kế hoạch để Lavi nhắc việc theo thời tiết và giữ an toàn ngày thu hoạch.
                </p>
                <Button asChild size="sm" variant="outline" className="h-8 text-xs w-full">
                  <Link to="/garden/plans">Tạo kế hoạch đầu tiên</Link>
                </Button>
              </div>
            ) : (
              <>
                <div className="space-y-1.5">
                  {overdueCount > 0 && (
                    <p className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-2.5 py-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-200">
                      {overdueCount} việc quá hạn
                    </p>
                  )}
                  {todayTasks.length > 0 ? (
                    <ul className="space-y-1.5">
                      {todayTasks.map((t) => (
                        <li
                          key={t.stepId}
                          className="flex items-start justify-between gap-2 rounded-lg bg-muted/40 px-2.5 py-1.5"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-foreground truncate">{t.title}</p>
                            <p className="text-[11px] text-muted-foreground truncate">{t.planTitle}</p>
                          </div>
                          {t.date && (
                            <span className="shrink-0 text-[10px] font-medium text-primary">
                              {t.date === today ? 'Hôm nay' : formatDateDdMm(t.date).slice(0, 5)}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-muted-foreground">
                      Hôm nay chưa có việc đến hạn. Đang theo dõi {plans.length} kế hoạch.
                    </p>
                  )}
                  {nearestHarvest?.harvest_date && (
                    <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground pt-1">
                      <CalendarDays className="h-3.5 w-3.5 text-primary shrink-0" />
                      <span>
                        Thu hoạch gần nhất: <strong className="text-foreground">{nearestHarvest.title}</strong> ({formatDateDdMm(nearestHarvest.harvest_date)})
                      </span>
                    </p>
                  )}
                </div>
                <Button asChild size="sm" variant="outline" className="h-8 text-xs w-full">
                  <Link to="/garden/plans">Xem lịch chăm vườn</Link>
                </Button>
              </>
            )}
          </CardContent>
        </Card>

        {/* Khối 2: Ca chuyên gia */}
        <Card className="border-border bg-card shadow-2xs flex flex-col">
          <CardHeader className="pb-2 pt-4 px-4">
            <CardTitle className="flex items-center justify-between gap-2 text-sm font-bold">
              <span className="flex items-center gap-2">
                <UserCheck className="h-4 w-4 text-primary shrink-0" />
                <span>Tư vấn cùng Chuyên gia</span>
              </span>
              {unreadCount > 0 && (
                <Badge className="bg-red-600 text-white text-[10px] px-1.5 py-0">
                  {unreadCount} tin mới
                </Badge>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="px-4 pb-4 flex-1 flex flex-col justify-between space-y-3 text-xs">
            <div className="space-y-2">
              {threadsQuery.isLoading ? (
                <div className="h-16 rounded-xl bg-muted/50 animate-pulse" />
              ) : totalThreadCount === 0 ? (
                <p className="text-muted-foreground leading-relaxed">
                  Chưa có ca nào gửi chuyên gia. Khi ảnh khó nhận diện hoặc cần rà phác đồ, bạn có thể gửi ca để kỹ sư xem xét.
                </p>
              ) : (
                <div className="rounded-xl bg-muted/40 px-3 py-2.5 space-y-1">
                  <p className="font-medium text-foreground">
                    {pendingThreadCount > 0
                      ? `${pendingThreadCount} ca đang chờ chuyên gia xem`
                      : `Đã có ${totalThreadCount} ca trao đổi cùng chuyên gia`}
                  </p>
                  {unreadCount > 0 && (
                    <p className="text-[11px] font-semibold text-red-600 dark:text-red-400">
                      Có {unreadCount} phản hồi mới chưa đọc.
                    </p>
                  )}
                </div>
              )}
              <p className="text-[11px] text-muted-foreground leading-snug">
                Chuyên gia trả lời khi nhận ca, không phải hỗ trợ khẩn cấp.
              </p>
            </div>
            <Button asChild size="sm" variant={unreadCount > 0 ? 'default' : 'outline'} className="h-8 text-xs w-full">
              <Link to="/consultations">Chat với chuyên gia</Link>
            </Button>
          </CardContent>
        </Card>

        {/* Khối 3: 3 bệnh trong Sổ tay đúng cây đang trồng */}
        <Card className="border-border bg-card shadow-2xs flex flex-col">
          <CardHeader className="pb-2 pt-4 px-4">
            <CardTitle className="flex items-center justify-between gap-2 text-sm font-bold">
              <span className="flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-primary shrink-0" />
                <span>{hasOwnedPlants ? 'Sổ tay theo cây của bạn' : 'Sổ tay bệnh cây'}</span>
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="px-4 pb-4 flex-1 flex flex-col justify-between space-y-3 text-xs">
            {diseasesQuery.isLoading ? (
              <div className="h-20 rounded-xl bg-muted/50 animate-pulse" />
            ) : matchedDiseases.length === 0 ? (
              <p className="text-muted-foreground">
                Tra cứu triệu chứng và cách phòng trừ theo khuyến nông trong Sổ tay bệnh học.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {matchedDiseases.map((d) => (
                  <li key={d.classCode}>
                    <Link
                      to={`/handbook/${encodeURIComponent(d.classCode)}`}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/30 px-2.5 py-1.5 hover:border-primary/40 hover:bg-muted/60 transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-foreground truncate">{d.commonNameVi}</p>
                        <p className="text-[10.5px] text-muted-foreground truncate">{d.plantName}</p>
                      </div>
                      <ArrowRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <Button asChild size="sm" variant="outline" className="h-8 text-xs w-full">
              <Link to="/handbook">Mở toàn bộ Sổ tay</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    </section>
  );
};
