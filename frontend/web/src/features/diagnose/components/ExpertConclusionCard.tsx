import { useNavigate } from 'react-router-dom';
import { CalendarPlus, UserCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatDate } from '@/lib/format';
import { MedicineLinks } from '@/features/expert/MedicineCards';
import { splitMedicines } from '@/features/expert/medicineLinks';
import { conclusionHeadline, conclusionPlanUrl } from '../expertVerdict';
import type { DiagnoseResponse } from '../types';

/** Kết luận của chuyên gia, đứng đầu hồ sơ ca khám. Đã rõ bệnh thì có nút nhờ Lavi lập kế hoạch theo bệnh đó. */
export function ExpertConclusionCard({ data }: { data: DiagnoseResponse }) {
  const navigate = useNavigate();
  if (!data.expert_notes && !data.expert_verdict) return null;
  const { note, medicines } = splitMedicines(data.expert_notes ?? '');
  const planUrl = conclusionPlanUrl(data);
  return (
    <section
      data-testid="expert-conclusion"
      className="space-y-2 rounded-xl border border-emerald-300 bg-emerald-50/70 p-4 dark:border-emerald-800 dark:bg-emerald-950/40"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <h3 className="flex items-start gap-1.5 text-base font-bold text-emerald-900 dark:text-emerald-200">
          <UserCheck className="mt-0.5 h-5 w-5 shrink-0" />
          {conclusionHeadline(data)}
        </h3>
        {data.expert_reviewed_at && <span className="text-xs text-muted-foreground">{formatDate(data.expert_reviewed_at)}</span>}
      </div>
      {data.expert_disease_name && (
        <p className="text-sm text-foreground/80">
          Lavi đoán ban đầu: {data.predicted_disease_name ?? 'bệnh khác'}.
          {data.treatment_guidelines?.length > 0 && ' Hướng dẫn bên dưới đã đổi theo chuyên gia.'}
        </p>
      )}
      {note && <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">{note}</p>}
      <MedicineLinks medicines={medicines} />
      {planUrl && (
        <Button type="button" className="h-11 gap-1.5 px-5 text-sm font-semibold" onClick={() => navigate(planUrl)}>
          <CalendarPlus className="h-4 w-4" /> Lập kế hoạch
        </Button>
      )}
    </section>
  );
}

export default ExpertConclusionCard;
