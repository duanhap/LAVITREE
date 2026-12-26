import type { CarePlanOperation } from './types';
import { doseLine } from './stepHow.ts';

/** Góp ý 22/12: thẻ đề xuất dồn hết vào một dòng, ngày không kèm việc nên không ai đọc. Tách thành thông tin + danh sách "ngày – việc". */

export interface ProposalStepView {
  /** "24/12"; rỗng khi việc chưa có ngày */
  date: string;
  title: string;
  /** Ngày của việc đã qua so với hôm nay */
  past: boolean;
  /** "Dời từ 25/12 vì ngày bận", Core ghi ở đầu ghi chú; rỗng khi không dời */
  moved: string;
  /** "Liều pha: 50 g / bình 16 lít"; rỗng khi việc không có liều */
  dose: string;
}

export interface NewPlanView {
  title: string;
  facts: { label: string; value: string }[];
  steps: ProposalStepView[];
}

const parts = (iso: string | null | undefined) => {
  const p = (iso ?? '').slice(0, 10).split('-');
  return p.length === 3 ? p : null;
};

const movedText = (notes: string | null | undefined) => {
  const m = /^\s*(Dời từ \d{2}\/\d{2})\/\d{4} ((?:vì|cho|để) [^.]+)\./.exec(notes ?? '');
  return m ? `${m[1]} ${m[2]}` : '';
};

/** Thông tin để vẽ thẻ "kế hoạch mới"; null khi đề xuất không phải tạo kế hoạch. */
export function newPlanView(operations: readonly CarePlanOperation[] | null | undefined, today: string): NewPlanView | null {
  const op = operations?.length === 1 && operations[0].op === 'create_plan' ? operations[0] : null;
  if (!op) return null;
  const harvest = parts(op.harvest_date);
  const facts = [
    { label: 'Cây', value: op.plant_name ?? '' },
    { label: 'Bệnh', value: op.disease_name_vi ?? '' },
    { label: 'Nơi trồng', value: op.location ?? '' },
    { label: 'Ngày hái', value: harvest ? `${harvest[2]}/${harvest[1]}/${harvest[0]}` : '' },
  ].filter((f) => f.value.trim());
  const steps = [...(op.steps ?? [])]
    // Việc chưa có ngày xếp cuối
    .sort((a, b) => (a.scheduled_date ?? '9999').localeCompare(b.scheduled_date ?? '9999'))
    .map((s) => {
      const d = parts(s.scheduled_date);
      return { date: d ? `${d[2]}/${d[1]}` : '', title: s.title, past: !!d && d.join('-') < today, moved: movedText(s.notes), dose: doseLine(s.step_type, s.dosage_text) };
    });
  return { title: op.title?.trim() || 'Kế hoạch chưa đặt tên', facts, steps };
}
