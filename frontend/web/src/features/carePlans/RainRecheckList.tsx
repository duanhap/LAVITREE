import React, { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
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
  type RainRecheckPending,
  type RainRecheckRun,
} from './rainRecheck';
import { withoutRainMove } from './planCache';
import type { CarePlan } from './types';
import { formatDateDdMm } from './scheduleText';

/** Thẻ vừa xử lý: applied = đã dời (kèm kế hoạch mới nếu máy chủ trả về), không thì giữ ngày cũ hoặc bị từ chối. */
export interface RainMoveResult {
  move: RainRecheckPending;
  applied: boolean;
  plan?: CarePlan | null;
}

const RAIN_KEY = ['carePlans', 'rain-recheck'];

interface RainRecheckListProps {
  /** Đổi giá trị này để tải lại (vd. khi kế hoạch hoặc đề xuất ở nơi khác vừa đổi). */
  refreshKey?: string | number;
  /** Gọi sau khi người dùng bấm Dời / Giữ ngày cũ, để trang chứa tải lại kế hoạch. */
  onChanged?: (result: RainMoveResult) => void;
  className?: string;
  /** Kế hoạch người dùng đã ẩn: không hiện thẻ của chúng */
  hiddenPlanIds?: ReadonlySet<string>;
}

/**
 * TASK-69: khung "Dời lịch vì dự báo mưa", tự tải dữ liệu từ GET /care-plans/rain-recheck (mọi kế hoạch của
 * người dùng). Dùng lại được ở khung chat và trang Tài khoản. "Dời" đi qua đường áp dụng đề xuất chung,
 * "Giữ ngày cũ" bỏ qua thẻ. Bước bị mưa mà không có ngày khô hợp lệ chỉ hiện cảnh báo.
 */
export const RainRecheckList: React.FC<RainRecheckListProps> = ({ refreshKey, onChanged, className, hiddenPlanIds }) => {
  const queryClient = useQueryClient();
  const [busyId, setBusyId] = useState<string | null>(null);
  // Cùng khóa với số đỏ ở menu nên chỉ tải một lần
  const { data } = useQuery({ queryKey: RAIN_KEY, queryFn: fetchRainRecheck, staleTime: 0 });
  const moves = pendingRainMoves(data).filter((m) => !hiddenPlanIds?.has(m.plan_id));
  const warnings = noSafeDateWarnings(data).filter((w) => !hiddenPlanIds?.has(w.plan_id));

  const lastKey = useRef(refreshKey);
  useEffect(() => {
    if (lastKey.current === refreshKey) return;
    lastKey.current = refreshKey;
    void queryClient.invalidateQueries({ queryKey: RAIN_KEY });
  }, [refreshKey, queryClient]);

  if (moves.length === 0 && warnings.length === 0) return null;

  const act = async (move: RainRecheckPending, apply: boolean) => {
    setBusyId(move.proposal_id);
    let result: RainMoveResult = { move, applied: false };
    try {
      if (apply) {
        const res = await applyCarePlanProposal(move.proposal_id);
        result = { move, applied: true, plan: res.plan };
        toast.success(`Đã dời "${move.step_title}" sang ${formatDateDdMm(move.to_date).slice(0, 5)}.`);
      } else {
        await dismissCarePlanProposal(move.proposal_id);
        toast.info('Đã giữ ngày cũ.');
      }
      // Bỏ thẻ ngay, không chờ máy chủ tính lại mưa của cả vườn (vài giây)
      await queryClient.cancelQueries({ queryKey: RAIN_KEY });
      queryClient.setQueryData<RainRecheckRun>(RAIN_KEY, (run) => withoutRainMove(run, move.proposal_id));
    } catch (err) {
      toast.error(extractCarePlanError(err).detail);
      void queryClient.invalidateQueries({ queryKey: RAIN_KEY });
    } finally {
      setBusyId(null);
      onChanged?.(result);
    }
  };

  return (
    <section
      aria-label="Dời lịch vì dự báo mưa"
      className={cn('space-y-2 rounded-xl border border-red-200 bg-red-50/70 p-2.5 dark:border-red-900 dark:bg-red-950/20', className)}
    >
      <p className="flex items-center gap-1.5 text-xs font-bold text-red-800 dark:text-red-300">
        <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-red-500" />
        <CloudRain className="h-3.5 w-3.5" />
        Dời lịch vì dự báo mưa{moves.length > 0 ? ` (${moves.length})` : ''}
      </p>
      {moves.map((m) => (
        <div key={m.proposal_id} className="space-y-1.5 rounded-lg border border-red-100 bg-card p-2 dark:border-red-900/60">
          <div className="min-w-0">
            <p className="break-words text-xs font-semibold text-foreground">{m.step_title}</p>
            <p className="break-words text-xs text-muted-foreground">
              {m.plan_title} · {describeRainMove(m)}
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button
              type="button"
              size="sm"
              className="h-8 px-2.5 text-xs"
              disabled={busyId !== null}
              onClick={() => void act(m, true)}
            >
              {busyId === m.proposal_id ? 'Đang lưu…' : `Dời sang ${formatDateDdMm(m.to_date).slice(0, 5)}`}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 px-2.5 text-xs"
              disabled={busyId !== null}
              onClick={() => void act(m, false)}
            >
              Giữ ngày cũ
            </Button>
          </div>
        </div>
      ))}
      {warnings.map((w) => (
        <p key={w.step_id} className="break-words rounded-lg bg-amber-50 px-2 py-1.5 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
          ⚠️ {describeNoSafeDate(w)}
        </p>
      ))}
      <p className="text-[11px] text-muted-foreground">Lavi kiểm tra lại dự báo mỗi sáng, chỉ dời khi bạn bấm.</p>
    </section>
  );
};
