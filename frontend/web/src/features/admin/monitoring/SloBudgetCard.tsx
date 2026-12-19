import React from 'react';
import { GLOSSARY } from '@/features/admin/glossary/glossary';
import { InfoHint } from '@/components/common/InfoHint';
import { AlertTriangle, Flame, Target } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import type { SloResponse } from './types';
import { formatPct } from '@/components/charts';
import { burnRateTone, computeBudgetView, formatMs } from './monitoringUtils';

const FAST_BURN_1H = 14.4;
const FAST_BURN_6H = 6;

/** Định nghĩa request tốt, giữ như TASK-11. */
const SLO_NOTE =
  'Request tốt = không lỗi (status ≠ error, không có error_code) VÀ chữ đầu tiên hiện trong ngưỡng (không đòi trả lời xong). ' +
  'Câu trả lời bằng chế độ dự phòng offline (hết quota Gemini, 429, circuit mở) luôn kèm mã lỗi nên được TÍNH LÀ REQUEST XẤU: ' +
  'nông dân vẫn nhận được trả lời nhưng chất lượng kém hơn. Lượt bị chặn vì PHI không tính là lỗi.';

const TONE_BAR: Record<string, string> = {
  ok: 'bg-status-ok',
  warning: 'bg-status-confusion',
  critical: 'bg-destructive',
  none: 'bg-muted-foreground/40',
};
const TONE_TEXT: Record<string, string> = {
  ok: 'text-foreground',
  warning: 'text-status-confusion',
  critical: 'text-destructive',
};

interface SloBudgetCardProps {
  slo: SloResponse | undefined;
  loading: boolean;
  error: boolean;
}

/** Thẻ SLO / error budget: thanh "còn X% ngân sách lỗi", burn rate 1h/6h, cảnh báo thiếu cửa sổ. */
export const SloBudgetCard: React.FC<SloBudgetCardProps> = ({ slo, loading, error }) => {
  if (loading && !slo) return <Skeleton className="h-[132px] w-full rounded-xl" />;
  if (error || !slo) {
    return (
      <Card className="border-border">
        <CardContent className="p-4 text-sm text-muted-foreground">Không tải được trạng thái SLO.</CardContent>
      </Card>
    );
  }
  const budget = computeBudgetView(slo.error_budget_remaining_pct, slo.window_days);
  const tone1h = burnRateTone(slo.burn_rate_1h, FAST_BURN_1H);
  const tone6h = burnRateTone(slo.burn_rate_6h, FAST_BURN_6H);
  const burn = (v: number | null) => (v === null ? '—' : `${String(v).replace('.', ',')}×`);

  return (
    <Card className="border-border">
      <CardContent className="grid gap-4 p-4 md:grid-cols-[1.6fr_1fr]">
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Target className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            <span>
              SLO {formatPct(slo.target_success_rate_pct)} lượt tốt (thấy chữ đầu trong {formatMs(slo.target_latency_ms)}) trong {slo.window_days} ngày
            </span>
            <InfoHint term="SLO" text={`${GLOSSARY.slo} ${SLO_NOTE}`} />
          </div>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className={cn('text-2xl font-bold tabular-nums', budget.tone === 'none' ? 'text-muted-foreground' : TONE_TEXT[budget.tone] ?? '')}>
              {budget.remainingPct === null ? '—' : formatPct(budget.remainingPct, 0)}
            </span>
            <span className="text-sm text-foreground">{budget.label}</span>
            <InfoHint term="ngân sách lỗi" text={GLOSSARY.errorBudget} />
          </div>
          <div
            className="h-2.5 w-full overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(budget.barPct)}
            aria-label={budget.label}
          >
            <div className={cn('h-full rounded-full transition-all', TONE_BAR[budget.tone])} style={{ width: `${budget.barPct}%` }} />
          </div>
          <p className="text-[11px] text-muted-foreground tabular-nums">
            <InfoHint term="SLI" text={GLOSSARY.sli} className="mr-1" />
            SLI {formatPct(slo.sli_pct, 2)} · {slo.good.toLocaleString('vi-VN')}/{slo.requests.toLocaleString('vi-VN')} request tốt · đã dùng{' '}
            {slo.error_budget_used.toLocaleString('vi-VN')}/{String(slo.error_budget_total).replace('.', ',')} lượt xấu được phép
          </p>
          {slo.window_truncated && (
            <p className="flex items-start gap-1.5 rounded-md bg-status-confusion-bg px-2 py-1 text-[11px] text-status-confusion">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
              Kho trace chưa phủ đủ {slo.window_days} ngày ({slo.trace_coverage_note}), số liệu SLO chỉ tính trên phần đang có.
            </p>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3">
          {[
            { label: 'Burn rate 1 giờ', value: slo.burn_rate_1h, tone: tone1h, limit: FAST_BURN_1H },
            { label: 'Burn rate 6 giờ', value: slo.burn_rate_6h, tone: tone6h, limit: FAST_BURN_6H },
          ].map((b) => (
            <div key={b.label} className="rounded-lg border border-border bg-muted/30 p-3">
              <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                <Flame className="h-3 w-3" aria-hidden="true" /> {b.label}
                <InfoHint term={b.label} text={GLOSSARY.burnRate} />
              </div>
              <div className={cn('mt-1 text-xl font-bold tabular-nums', TONE_TEXT[b.tone])}>{burn(b.value)}</div>
              <div className="text-[10px] text-muted-foreground">báo động khi &gt; {String(b.limit).replace('.', ',')}×</div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
};

export default SloBudgetCard;
