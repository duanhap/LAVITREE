import React from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BookOpen, CheckCircle2, ChevronRight, Clock, Database, Pill, Sparkles, UserCheck, Users } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  BAR_RADIUS_TOP,
  ChartCard,
  ChartLegend,
  ChartTooltipBox,
  axisProps,
  chartColors,
  formatCount,
  formatDayFull,
  formatDayShort,
  gridProps,
} from '@/components/charts';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useCurrentUser } from '@/app/RequireRole';
import apiClient from '@/lib/api-client';
import { cn } from '@/lib/utils';
import type { EscalationItem } from '@/features/admin/types';
import { useAdminTodo } from '@/features/admin/overview/useAdminTodo';
import { dailyCases, topDiseases, type DayPoint } from '@/features/admin/expertHome/caseStats';
import { fetchExpertThreads, fetchFarmerQueue } from '@/features/expert/threadApi';
import { formatThreadTime } from '@/features/expert/thread';

/** Trang đầu của chuyên gia: ai đang chờ trả lời, còn việc tri thức nào, ca khám gần đây ra sao. */

const DAYS = 14;
const SENT_COLOR = chartColors.muted;
const DONE_COLOR = chartColors.primary;
const POLL = { refetchInterval: 60_000, refetchIntervalInBackground: false, retry: 1 } as const;

const Stat: React.FC<{ to: string; icon: React.ElementType; label: string; value?: number; loading: boolean; attention?: boolean }> = ({
  to,
  icon: Icon,
  label,
  value,
  loading,
  attention,
}) => (
  <Link to={to} className="rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
    <Card className="h-full border-border transition-colors hover:border-primary/40">
      <CardContent className="flex items-center gap-4 p-5">
        <span
          className={cn(
            'flex h-11 w-11 shrink-0 items-center justify-center rounded-xl',
            attention && (value ?? 0) > 0 ? 'bg-status-confusion-bg text-status-confusion' : 'bg-primary/10 text-primary'
          )}
        >
          <Icon className="h-5 w-5" aria-hidden="true" />
        </span>
        <span className="min-w-0">
          {loading ? <Skeleton className="h-8 w-12" /> : <span className="block text-3xl font-bold leading-none tabular-nums text-foreground">{formatCount(value)}</span>}
          <span className="mt-1.5 block text-sm text-muted-foreground">{label}</span>
        </span>
      </CardContent>
    </Card>
  </Link>
);

const WorkRow: React.FC<{ to: string; icon: React.ElementType; label: string; value?: number | null; loading: boolean }> = ({ to, icon: Icon, label, value, loading }) => (
  <Link
    to={to}
    className="flex min-h-12 items-center gap-3 rounded-lg px-2 text-sm text-foreground transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
  >
    <Icon className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
    <span className="min-w-0 flex-1 truncate">{label}</span>
    {loading ? <Skeleton className="h-5 w-8" /> : <span className="font-semibold tabular-nums">{formatCount(value)}</span>}
    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
  </Link>
);

const CaseTooltip = ({ active, payload }: { active?: boolean; payload?: ReadonlyArray<{ payload?: DayPoint }> }) => {
  const p = active ? payload?.[0]?.payload : undefined;
  if (!p) return null;
  return (
    <ChartTooltipBox
      title={formatDayFull(p.date)}
      rows={[
        { label: 'Nông dân gửi', value: formatCount(p.sent), color: SENT_COLOR },
        { label: 'Đã kết luận', value: formatCount(p.concluded), color: DONE_COLOR },
      ]}
    />
  );
};

export const ExpertHomePage: React.FC = () => {
  const { user } = useCurrentUser();
  const threads = useQuery({ queryKey: ['expert-home', 'threads'], queryFn: () => fetchExpertThreads({ page_size: 1 }), ...POLL });
  const queue = useQuery({ queryKey: ['expert-home', 'queue'], queryFn: () => fetchFarmerQueue({ view: 'pending' }), ...POLL });
  const cases = useQuery({
    queryKey: ['expert-home', 'cases'],
    queryFn: async () => (await apiClient.get<EscalationItem[]>('/diagnose/escalations')).data ?? [],
    ...POLL,
  });
  const { data: todo, isLoading: todoLoading } = useAdminTodo();

  const open = threads.data ? (threads.data.unassigned_open ?? 0) + (threads.data.mine_open ?? 0) : undefined;
  const farmers = queue.data?.items.slice(0, 5) ?? [];
  const points = dailyCases(cases.data ?? [], DAYS);
  const diseases = topDiseases(cases.data ?? [], DAYS);
  const sent = points.reduce((sum, p) => sum + p.sent, 0);
  const concluded = points.reduce((sum, p) => sum + p.concluded, 0);
  const maxDisease = Math.max(1, ...diseases.map((d) => d.count));
  const caseError = cases.isError && !cases.data ? 'Chưa tải được danh sách ca khám.' : null;

  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm text-muted-foreground">Xin chào{user?.fullName ? `, ${user.fullName}` : ''}</p>
        <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">Tổng quan</h1>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Stat to="/admin/escalations?view=pending" icon={Users} label="Nông dân đang chờ" value={queue.data?.counts.farmers_pending ?? queue.data?.total} loading={queue.isLoading} attention />
        <Stat to="/admin/escalations?view=pending" icon={UserCheck} label="Ca cần xử lý" value={open} loading={threads.isLoading} attention />
        <Stat to="/admin/escalations" icon={CheckCircle2} label="Ca đã xong" value={threads.data?.status_counts.closed} loading={threads.isLoading} />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.6fr_1fr]">
        <Card className="border-border">
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-semibold">Đang chờ bạn trả lời</CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            {queue.isLoading ? (
              <Skeleton className="h-40 w-full rounded-lg" />
            ) : queue.isError && !queue.data ? (
              <p className="py-10 text-center text-sm text-muted-foreground">Chưa tải được danh sách. Trang sẽ tự thử lại.</p>
            ) : farmers.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">Không còn nông dân nào đang chờ.</p>
            ) : (
              <ul className="divide-y divide-border">
                {farmers.map((f) => {
                  const next = f.cases.find((c) => c.status !== 'CLOSED') ?? f.cases[0];
                  return (
                    <li key={f.farmer_id}>
                      <Link
                        to={`/admin/escalations?view=pending&farmer=${f.farmer_id}${next ? `&case=${next.id}` : ''}`}
                        className="flex min-h-14 items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold text-foreground">{f.farmer_name || 'Nông dân'}</span>
                          <span className="block truncate text-xs text-muted-foreground">{next?.title ?? ''}</span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                          <Clock className="h-3.5 w-3.5" aria-hidden="true" /> {formatThreadTime(next?.last_activity_at)}
                        </span>
                        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card className="border-border">
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-semibold">Việc tri thức</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 pt-0">
            <WorkRow to="/admin/knowledge" icon={Database} label="Tri thức chờ duyệt" value={todo?.pendingKnowledgeSources} loading={todoLoading} />
            <WorkRow to="/admin/handbook" icon={BookOpen} label="Bài sổ tay cần rà soát" value={todo?.handbookNeedsReview} loading={todoLoading} />
            <WorkRow to="/admin/supplies" icon={Sparkles} label="Vật tư chờ gắn thuốc" value={todo?.pendingProductSuggestions} loading={todoLoading} />
            <WorkRow to="/admin/doses" icon={Pill} label="Thuốc cần ghi liều" value={todo?.productsNeedingDose} loading={todoLoading} />
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.6fr_1fr]">
        <ChartCard
          title={`Ca khám lá trong ${DAYS} ngày`}
          info="Ca khám lá nông dân nhờ chuyên gia xem, tính theo ngày khám và ngày có kết luận (giờ Việt Nam). Không gồm câu hỏi trong chat."
          ariaLabel={`Biểu đồ cột mỗi ngày: nông dân gửi ${sent} ca, chuyên gia kết luận ${concluded} ca.`}
          loading={cases.isLoading}
          error={caseError}
          onRetry={() => void cases.refetch()}
          isEmpty={sent + concluded === 0}
          emptyText="Chưa có ca khám nào trong hai tuần qua"
          height={240}
          actions={<ChartLegend items={[{ label: 'Nông dân gửi', color: SENT_COLOR }, { label: 'Đã kết luận', color: DONE_COLOR }]} />}
        >
          <div className="h-[240px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={points} margin={{ top: 4, right: 4, bottom: 0, left: 0 }} barGap={2}>
                <CartesianGrid {...gridProps} />
                <XAxis dataKey="date" tickFormatter={formatDayShort} minTickGap={16} {...axisProps} />
                <YAxis width={28} allowDecimals={false} {...axisProps} />
                <Tooltip content={<CaseTooltip />} cursor={{ fill: chartColors.cursor }} />
                <Bar dataKey="sent" fill={SENT_COLOR} radius={BAR_RADIUS_TOP} maxBarSize={18} isAnimationActive={false} />
                <Bar dataKey="concluded" fill={DONE_COLOR} radius={BAR_RADIUS_TOP} maxBarSize={18} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartCard>

        <ChartCard
          title="Bệnh gặp nhiều"
          info={`Bệnh trong các ca khám lá nông dân gửi ${DAYS} ngày qua. Chuyên gia đã sửa bệnh thì tính theo chuyên gia.`}
          ariaLabel="Danh sách bệnh gặp nhiều trong các ca nông dân gửi."
          loading={cases.isLoading}
          error={caseError}
          onRetry={() => void cases.refetch()}
          isEmpty={diseases.length === 0}
          emptyText="Chưa có ca khám nào trong hai tuần qua"
          height={240}
        >
          <ul className="space-y-4">
            {diseases.map((d) => (
              <li key={d.name}>
                <span className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="truncate text-foreground" title={d.name}>{d.name}</span>
                  <span className="shrink-0 font-semibold tabular-nums">{formatCount(d.count)}</span>
                </span>
                <span className="mt-1.5 block h-1.5 rounded-full bg-muted">
                  <span className="block h-full rounded-full bg-primary" style={{ width: `${(d.count / maxDisease) * 100}%` }} />
                </span>
              </li>
            ))}
          </ul>
        </ChartCard>
      </div>
    </div>
  );
};

export default ExpertHomePage;
