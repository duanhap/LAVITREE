import React, { useCallback, useEffect, useState } from 'react';
import { CloudRain } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  applyCarePlanProposal,
  dismissCarePlanProposal,
  extractCarePlanError,
  fetchRainRecheck,
} from './carePlanApi';
import {
  describeNoSafeDate,
  describeRainMove,
  noSafeDateWarnings,
  pendingRainMoves,
  type RainRecheckItem,
  type RainRecheckPending,
} from './rainRecheck';
import { formatDateDdMm } from './scheduleText';

interface RainRecheckListProps {
  /** Đổi giá trị này để tải lại (vd. khi kế hoạch hoặc đề xuất ở nơi khác vừa đổi). */
  refreshKey?: string | number;
  /** Gọi sau khi người dùng bấm Dời / Giữ ngày cũ, để trang chứa tải lại kế hoạch. */
  onChanged?: () => void;
  /** Số thẻ dời + cảnh báo đang hiện (trang chứa dùng để hiện dòng "Không có việc cần xem"). */
  onCountChange?: (count: number) => void;
  className?: string;
}

/**
 * TASK-69: khung "Dời lịch vì dự báo mưa", tự tải dữ liệu từ GET /care-plans/rain-recheck (mọi kế hoạch của
 * người dùng). Dùng lại được ở khung chat và trang Tài khoản. "Dời" đi qua đường áp dụng đề xuất chung,
 * "Giữ ngày cũ" bỏ qua thẻ. Bước bị mưa mà không có ngày khô hợp lệ chỉ hiện cảnh báo.
 */
export const RainRecheckList: React.FC<RainRecheckListProps> = ({ refreshKey, onChanged, onCountChange, className }) => {
  const [moves, setMoves] = useState<RainRecheckPending[]>([]);
  const [warnings, setWarnings] = useState<RainRecheckItem[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const run = await fetchRainRecheck();
      setMoves(pendingRainMoves(run));
      setWarnings(noSafeDateWarnings(run));
    } catch {
      setMoves([]);
      setWarnings([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  useEffect(() => {
    onCountChange?.(moves.length + warnings.length);
  }, [moves.length, warnings.length, onCountChange]);

  if (moves.length === 0 && warnings.length === 0) return null;

  const act = async (proposalId: string, apply: boolean) => {
    setBusyId(proposalId);
    try {
      if (apply) {
        await applyCarePlanProposal(proposalId);
        toast.success('Đã dời lịch phun để tránh mưa.');
      } else {
        await dismissCarePlanProposal(proposalId);
        toast.info('Đã giữ ngày cũ.');
      }
    } catch (err) {
      toast.error(extractCarePlanError(err).detail);
    } finally {
      setBusyId(null);
      await load();
      onChanged?.();
    }
  };

  return (
    <section
      aria-label="Dời lịch vì dự báo mưa"
      className={cn('space-y-2 rounded-xl border border-red-200 bg-red-50/70 p-2.5 dark:border-red-900 dark:bg-red-950/20', className)}
    >
      <p className="flex items-center gap-1.5 text-[11px] font-bold text-red-800 dark:text-red-300">
        <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-red-500" />
        <CloudRain className="h-3.5 w-3.5" />
        Dời lịch vì dự báo mưa{moves.length > 0 ? ` (${moves.length})` : ''}
      </p>
      {moves.map((m) => (
        <div key={m.proposal_id} className="space-y-1.5 rounded-lg border border-red-100 bg-card p-2 dark:border-red-900/60">
          <div className="min-w-0">
            <p className="break-words text-[12px] font-semibold text-foreground">{m.step_title}</p>
            <p className="break-words text-[11px] text-muted-foreground">
              {m.plan_title} · {describeRainMove(m)}
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button
              type="button"
              size="sm"
              className="h-7 px-2 text-[11px]"
              disabled={busyId !== null}
              onClick={() => void act(m.proposal_id, true)}
            >
              Dời sang {formatDateDdMm(m.to_date).slice(0, 5)}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-2 text-[11px]"
              disabled={busyId !== null}
              onClick={() => void act(m.proposal_id, false)}
            >
              Giữ ngày cũ
            </Button>
          </div>
        </div>
      ))}
      {warnings.map((w) => (
        <p key={w.step_id} className="break-words rounded-lg bg-amber-50 px-2 py-1.5 text-[11px] text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
          ⚠️ {describeNoSafeDate(w)}
        </p>
      ))}
      <p className="text-[10px] text-muted-foreground">Lavi kiểm tra lại dự báo mỗi sáng, chỉ dời khi bạn bấm.</p>
    </section>
  );
};
