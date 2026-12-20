import React from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CalendarX, UserCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { CarePlanProposalCard } from '@/features/carePlans/CarePlanActionCards';
import { extractCarePlanError } from '@/features/carePlans/carePlanApi';
import { RainRecheckList, type RainMoveResult } from '@/features/carePlans/RainRecheckList';
import { formatDateDdMm } from '@/features/carePlans/scheduleText';
import type { ApplyCarePlanProposalResponse, CarePlan, CarePlanProposal } from '@/features/carePlans/types';
import type { OverdueStepItem } from '@/features/diagnose/recoveryHelpers';

interface Props {
  count: number;
  expertUnread: number;
  overdue: OverdueStepItem[];
  pastHarvest: CarePlan[];
  proposals: CarePlanProposal[];
  plans: CarePlan[];
  onMoveToToday: (item: OverdueStepItem) => Promise<unknown>;
  onRainChanged: (result: RainMoveResult) => void;
  onApply: (id: string) => Promise<ApplyCarePlanProposalResponse>;
  onDismiss: (id: string) => Promise<unknown>;
}

/** Trễ nhiều thì chỉ hiện chừng này việc, xử lý xong việc nào thì việc sau hiện lên. */
const OVERDUE_LIMIT = 5;

/** "Cần bạn xem": mọi thông báo của vườn, xử lý ngay tại chỗ. Xử lý xong thì thẻ tự mất. */
export const GardenNotices: React.FC<Props> = ({
  count,
  expertUnread,
  overdue,
  pastHarvest,
  proposals,
  plans,
  onMoveToToday,
  onRainChanged,
  onApply,
  onDismiss,
}) => (
  <section id="can-xem" aria-labelledby="garden-notices" className="scroll-mt-32 space-y-2">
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
    {overdue.length > 0 && (
      <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50/80 p-2.5 text-xs text-amber-950 dark:bg-amber-950/25 dark:text-amber-100">
        <p className="flex items-center gap-1.5 font-bold">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
          {overdue.length} việc quá hạn
        </p>
        <ul className="space-y-1.5">
          {overdue.slice(0, OVERDUE_LIMIT).map((item) => (
            <li
              key={`${item.planId}-${item.stepId}`}
              className="space-y-1.5 rounded-lg border border-amber-200/80 bg-card p-2 dark:border-amber-900"
            >
              <div className="min-w-0">
                <p className="break-words font-semibold text-foreground">{item.stepTitle}</p>
                <p className="break-words text-muted-foreground">
                  <Link to={`/garden/plans/${encodeURIComponent(item.planId)}`} className="hover:text-primary hover:underline">
                    {item.planTitle}
                  </Link>{' '}
                  · Hạn {formatDateDdMm(item.scheduledDate)}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                className="h-8 px-2.5 text-xs"
                onClick={() => {
                  // Thẻ mất và lịch đổi ngay khi bấm; máy chủ từ chối thì thẻ hiện lại kèm lý do
                  onMoveToToday(item).catch((err) => toast.error(extractCarePlanError(err).detail));
                }}
              >
                Dời sang hôm nay
              </Button>
            </li>
          ))}
        </ul>
        {overdue.length > OVERDUE_LIMIT && <p>Còn {overdue.length - OVERDUE_LIMIT} việc nữa. Xử lý xong các việc trên thì sẽ hiện tiếp.</p>}
      </div>
    )}
    <RainRecheckList onChanged={onRainChanged} />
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
