/** TASK-76: phần thuần của trang chi tiết kế hoạch (chia nhóm bước, tính phần đã sửa), để test bằng node --test. */

export interface StepFormValues {
  step_type: string;
  title: string;
  scheduled_date: string;
  time_of_day: string;
  product_id: number | null;
  dosage_text: string;
  notes: string;
}

interface StepSource {
  step_type: string;
  title: string;
  scheduled_date: string | null;
  time_of_day?: string | null;
  product_id: number | null;
  dosage_text: string | null;
  notes: string | null;
}

export const usesProduct = (type: string) => type === 'SPRAY' || type === 'FERTILIZE';

export const EMPTY_STEP_FORM: StepFormValues = {
  step_type: 'SPRAY',
  title: '',
  scheduled_date: '',
  time_of_day: '',
  product_id: null,
  dosage_text: '',
  notes: '',
};

export function stepToForm(step: StepSource): StepFormValues {
  return {
    step_type: step.step_type,
    title: step.title,
    scheduled_date: step.scheduled_date?.slice(0, 10) ?? '',
    time_of_day: step.time_of_day ?? '',
    product_id: step.product_id,
    dosage_text: step.dosage_text ?? '',
    notes: step.notes ?? '',
  };
}

/** Chỉ gửi những ô người dùng thật sự đổi, để không đè phần vừa được sửa ở nơi khác. Không đổi gì thì trả về null. */
export function stepChanges(before: StepFormValues, form: StepFormValues): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  if (form.title.trim() !== before.title) out.title = form.title.trim();
  if (form.step_type !== before.step_type) out.step_type = form.step_type;
  if (form.scheduled_date !== before.scheduled_date) {
    if (form.scheduled_date) out.scheduled_date = form.scheduled_date;
    else out.clear_scheduled_date = true;
  }
  if (form.time_of_day !== before.time_of_day) {
    if (form.time_of_day) out.time_of_day = form.time_of_day;
    else out.clear_time_of_day = true;
  }
  const product = usesProduct(form.step_type) ? form.product_id : null;
  if (product !== before.product_id) {
    if (product) out.product_id = product;
    else out.clear_product_id = true;
  } else if (product && out.step_type) {
    // Đổi loại bước mà giữ thuốc thì phải gửi kèm, nếu không server tự bỏ thuốc
    out.product_id = product;
  }
  const dosage = usesProduct(form.step_type) ? form.dosage_text.trim() : '';
  if (dosage !== before.dosage_text) out.dosage_text = dosage;
  if (form.notes.trim() !== before.notes) out.notes = form.notes.trim();
  return Object.keys(out).length > 0 ? out : null;
}

interface StepRow {
  status: string;
  scheduled_date: string | null;
  step_order: number;
}

/** Việc còn phải làm (quá hạn và gần nhất đứng trước), việc chưa có ngày, rồi việc đã xong hoặc bỏ qua. */
export function groupPlanSteps<S extends StepRow>(steps: ReadonlyArray<S>): { todo: S[]; undated: S[]; closed: S[] } {
  const byDate = (a: S, b: S) =>
    (a.scheduled_date ?? '9999').localeCompare(b.scheduled_date ?? '9999') || a.step_order - b.step_order;
  const open = steps.filter((s) => s.status === 'TODO');
  return {
    todo: open.filter((s) => s.scheduled_date).sort(byDate),
    undated: open.filter((s) => !s.scheduled_date).sort(byDate),
    closed: steps.filter((s) => s.status !== 'TODO').sort(byDate),
  };
}
