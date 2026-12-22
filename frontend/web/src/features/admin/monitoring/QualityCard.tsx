import React from 'react';
import { CheckCircle2, CircleHelp, TriangleAlert } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { InfoHint } from '@/components/common/InfoHint';
import { formatPct } from '@/components/charts';
import { cn } from '@/lib/utils';
import type { QualitySnapshot } from './types';
import { qualityRows } from './monitoringUtils';

/** Điểm chất lượng câu trả lời của lần chấm gần nhất, kèm mức cần đạt. */
export const QualityCard: React.FC<{ quality: QualitySnapshot | null | undefined }> = ({ quality }) => {
  if (!quality) {
    return (
      <Card className="border-border">
        <CardContent className="p-4 text-sm text-muted-foreground">Chưa có lần chấm chất lượng câu trả lời nào.</CardContent>
      </Card>
    );
  }
  const unreviewed = quality.questions - quality.reviewed_questions;
  return (
    <Card className="border-border">
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <h3 className="flex items-center gap-1 text-sm font-semibold text-foreground">
            Chất lượng câu trả lời
            <InfoHint
              term="Chất lượng câu trả lời"
              text={`Lavi trả lời ${quality.questions} câu hỏi mẫu, một AI khác (${quality.judge_model}) chấm. Không phải điểm của câu hỏi thật.`}
            />
          </h3>
          <span className="text-xs text-muted-foreground">
            Chấm ngày {quality.run_at.slice(8, 10)}/{quality.run_at.slice(5, 7)}/{quality.run_at.slice(0, 4)} · prompt {quality.prompt_version}
          </span>
        </div>
        <ul className="grid grid-cols-2 gap-2 lg:grid-cols-5">
          {qualityRows(quality).map((row) => {
            const Icon = row.ok === null ? CircleHelp : row.ok ? CheckCircle2 : TriangleAlert;
            const tone = row.ok === null ? 'text-muted-foreground' : row.ok ? 'text-status-ok' : 'text-destructive';
            return (
              <li key={row.key} className="rounded-lg border border-border bg-muted/30 p-3 last:col-span-2 lg:last:col-span-1">
                <div className="flex items-center gap-1 text-xs text-muted-foreground">
                  {row.label}
                  <InfoHint term={row.label} text={row.meaning} />
                </div>
                <div className={cn('mt-1 flex items-center gap-1.5 text-xl font-bold tabular-nums', tone)}>
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {formatPct(row.pct, 0)}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {row.ok === null ? 'Chưa đo' : `${row.ok ? 'Đạt' : 'Chưa đạt'} · cần ${row.target}%`}
                </div>
              </li>
            );
          })}
        </ul>
        {(!quality.is_current || unreviewed > 0) && (
          <p className="text-xs text-status-confusion">
            {!quality.is_current && 'Điểm này đã cũ: Lavi đã đổi prompt hoặc model sau lần chấm. '}
            {unreviewed > 0 && `${unreviewed}/${quality.questions} câu hỏi mẫu chưa có người duyệt, nên điểm chỉ để tham khảo.`}
          </p>
        )}
      </CardContent>
    </Card>
  );
};

export default QualityCard;
