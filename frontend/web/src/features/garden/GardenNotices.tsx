import React from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CalendarX, UserCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { CarePlanProposalCard } from '@/features/carePlans/CarePlanActionCards';
import { extractCarePlanError } from '@/features/carePlans/carePlanApi';
import { RainRecheckList, type RainMoveResult } from '@/features/carePlans/RainRecheckList';
import { formatDateDdMm } from '@/features/carePlans/scheduleText';
import { STALE_AFTER_DAYS, splitOverdue } from './gardenNav';
import type { ApplyCarePlanProposalResponse, CarePlan, CarePlanProposal } from '@/features/carePlans/types';
import type { OverdueStepItem } from '@/features/diagnose/recoveryHelpers';

interface Props {
  count: number;
  expertUnread: number;
  overdue: OverdueStepItem[];
  pastHarvest: CarePlan[];
  proposals: CarePlanProposal[];
  plans: CarePlan[];
  /** Kế hoạch đang ẩn: bỏ cả thẻ dời vì mưa của chúng */
  hiddenPlanIds?: ReadonlySet<string>;
  today: string;
  onMoveToToday: (item: OverdueStepItem) => Promise<unknown>;
  onMarkDone: (item: OverdueStepItem) => Promise<unknown>;
  onRainChanged: (result: RainMoveResult) => void;
  onApply: (id: string) => Promise<ApplyCarePlanProposalResponse>;
  onDismiss: (id: string) => Promise<unknown>;
}

/** Trễ nhiều thì chỉ hiện chừng này việc, xử lý xong việc nào thì việc sau hiện lên. */
const OVERDUE_LIMIT = 5;

/** Việc quá hạn theo mức ưu tiên: mới trễ ở trên, trễ lâu gom lại ở cuối vì thường là quên đánh dấu. */
const OverdueNotices: React.FC<Pick<Props, 'overdue' | 'today' | 'onMoveToToday' | 'onMarkDone'>> = ({ overdue, today, onMoveToToday, onMarkDone }) => {
  const { recent, stale } = splitOverdue(overdue, today);
  // Thẻ mất và lịch đổi ngay khi bấm; máy chủ từ chối thì thẻ hiện lại kèm lý do
  const run = (action: Promise<unknown>) => void action.catch((err) => toast.error(extractCarePlanError(err).detail));
  const list = (items: OverdueStepItem[], staleList: boolean) => (
    <>
      <ul className="space-y-1.5">
        {items.slice(0, OVERDUE_LIMIT).map((item) => (
          <li key={`${item.planId}-${item.stepId}`} className="space-y-1.5 rounded-lg border border-border bg-card p-2">
            <div className="min-w-0">
              <p className="break-words font-semibold text-foreground">{item.stepTitle}</p>
              <p className="break-words text-muted-foreground">
                <Link to={`/garden/plans/${encodeURIComponent(item.planId)}`} className="hover:text-primary hover:underline">
                  {item.planTitle}
                </Link>{' '}
                · Hạn {formatDateDdMm(item.scheduledDate)}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Button type="button" size="sm" variant={staleList ? 'default' : 'outline'} className="h-8 px-2.5 text-xs" onClick={() => run(onMarkDone(item))}>
                Đã làm rồi
              </Button>
              <Button type="button" size="sm" variant={staleList ? 'outline' : 'default'} className="h-8 px-2.5 text-xs" onClick={() => run(onMoveToToday(item))}>
                Dời sang hôm nay
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {items.length > OVERDUE_LIMIT && <p>Còn {items.length - OVERDUE_LIMIT} việc nữa. Xử lý xong các việc trên thì sẽ hiện tiếp.</p>}
    </>
  );
  return (
    <>
      {recent.length > 0 && (
        <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50/80 p-2.5 text-xs text-amber-950 dark:bg-amber-950/25 dark:text-amber-100">
          <p className="flex items-center gap-1.5 font-bold">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
            Ưu tiên: {recent.length} việc vừa quá hạn
          </p>
          {list(recent, false)}
        </div>
      )}
      {stale.length > 0 && (
        <details className="order-last rounded-xl border border-border bg-card p-2.5 text-xs text-muted-foreground">
          <summary className="min-h-8 cursor-pointer font-semibold text-foreground">
            {stale.length} việc trễ hơn {STALE_AFTER_DAYS} ngày, có thể bạn quên đánh dấu
          </summary>
          <div className="mt-2 space-y-2">{list(stale, true)}</div>
        </details>
      )}
    </>
  );
};

/** "Cần bạn xem": mọi thông báo của vườn, xử lý ngay tại chỗ. Xử lý xong thì thẻ tự mất. */
export const GardenNotices: React.FC<Props> = ({
  count,
  expertUnread,
  overdue,
  pastHarvest,
  proposals,
  plans,
  hiddenPlanIds,
  today,
  onMoveToToday,
  onMarkDone,
  onRainChanged,
  onApply,
  onDismiss,
}) => (
  <section id="can-xem" aria-labelledby="garden-notices" className="flex scroll-mt-32 flex-col gap-2">
    <h2 id="garden-notices" className="flex items-center gap-2 text-base font-bold text-foreground">
      Cần bạn xem
      {count > 0 && (
        <span className="min-w-5 rounded-full bg-red-600 px-1.5 text-center text-[11px] leading-5 text-white">{count}</span>
      )}
    </h2>
    {count === 0 && (
      <p className="rounded-xl border border-border bg-card px-3.5 py-3 text-sm text-muted-foreground">
        Không có gì cần xem. Vườn đang ổn.
      </p>
    )}
    {expertUnread > 0 && (
      <Link
        to="/consultations"
        className="flex min-h-11 items-center gap-2.5 rounded-xl border border-primary/40 bg-card px-3.5 py-2.5 text-sm font-medium text-foreground hover:border-primary"
      >
        <UserCheck className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <span className="min-w-0 flex-1">{expertUnread} ca có tin mới của chuyên gia</span>
        <span className="shrink-0 text-xs font-semibold text-primary">Mở chat</span>
      </Link>
    )}
    {pastHarvest.map((plan) => (
      <div key={plan.id} className="space-y-1.5 rounded-xl border border-amber-300 bg-amber-50/80 p-2.5 text-xs text-amber-950 dark:bg-amber-950/25 dark:text-amber-100">
        <p className="flex items-start gap-1.5 font-bold">
          <CalendarX className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
          <span className="min-w-0 break-words">{plan.title}: đã qua ngày hái {formatDateDdMm(plan.harvest_date as string)}</span>
        </p>
        <p>Nếu chưa hái, hãy sửa lại ngày hái. Nếu hái rồi, hãy kết thúc kế hoạch.</p>
        <Button asChild size="sm" className="h-8 px-2.5 text-xs">
          <Link to={`/garden/plans/${encodeURIComponent(plan.id)}`}>Mở kế hoạch</Link>
        </Button>
      </div>
    ))}
    <OverdueNotices overdue={overdue} today={today} onMoveToToday={onMoveToToday} onMarkDone={onMarkDone} />
    <RainRecheckList onChanged={onRainChanged} hiddenPlanIds={hiddenPlanIds} />
    {proposals.map((prop) => (
      <CarePlanProposalCard
        key={prop.id}
        proposalId={prop.id}
        carePlanId={prop.care_plan_id}
        carePlanTitle={prop.care_plan_title}
        summary={prop.summary}
        operations={prop.operations}
        previewLastSafeSprayDate={prop.preview_last_safe_spray_date}
        liveProposal={prop}
        currentPlan={plans.find((p) => p.id === prop.care_plan_id) || null}
        compact
        onApply={onApply}
        onDismiss={onDismiss}
      />
    ))}
  </section>
);
