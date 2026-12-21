import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { extractCarePlanError } from './carePlanApi';
import { doseForPlan, lastSprayDate, pickMedicines } from './medicineOptions';
import { TIME_OF_DAY_LABEL, formatDateDdMm, todayIso } from './scheduleText';
import { harvestPassedNote, pastDateQuestion } from './editorOptions';
import { STEP_TYPE_META } from './stepMeta';
import { EMPTY_STEP_FORM, stepChanges, stepToForm, usesProduct, type StepFormValues } from './stepForm';
import {
  SUPPLY_MEDICINE_TYPE,
  type CarePlan,
  type CarePlanApiError,
  type CarePlanDiseaseOption,
  type CarePlanMedicineOption,
  type CarePlanStep,
  type CarePlanStepType,
  type CareTimeOfDay,
  type CreateCarePlanStepPayload,
  type UpdateCarePlanStepPayload,
} from './types';

interface CarePlanStepDialogProps {
  /** null: thêm bước mới */
  step: CarePlanStep | null;
  medicines: CarePlanMedicineOption[];
  medicinesLoading: boolean;
  /** Cây, bệnh, ngày hái của kế hoạch: để lấy đúng liều, xếp thuốc trị đúng bệnh lên trước, báo sớm khi phun sát ngày hái */
  plan: Pick<CarePlan, 'plant_name' | 'disease_code' | 'harvest_date'>;
  diseases: CarePlanDiseaseOption[];
  onClose: () => void;
  onAdd: (payload: CreateCarePlanStepPayload) => Promise<unknown>;
  onUpdate: (stepId: string, payload: UpdateCarePlanStepPayload) => Promise<unknown>;
}

const SELECT_CLASS =
  'h-10 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm text-foreground focus:outline-hidden focus:ring-2 focus:ring-ring';
const MEDICINE_LIMIT = 40;

/** TASK-76: thêm hoặc sửa một bước. Chỉ dựng khi mở, nên mỗi lần mở là một form mới. */
export const CarePlanStepDialog: React.FC<CarePlanStepDialogProps> = ({
  step,
  medicines,
  medicinesLoading,
  plan,
  diseases,
  onClose,
  onAdd,
  onUpdate,
}) => {
  // Giữ bản lúc mở để chỉ gửi ô người dùng đổi, kể cả khi kế hoạch được tải lại giữa chừng
  const [initial] = useState<StepFormValues>(() => (step ? stepToForm(step) : EMPTY_STEP_FORM));
  const [form, setForm] = useState<StepFormValues>(initial);
  const [search, setSearch] = useState('');
  const [error, setError] = useState<CarePlanApiError | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<StepFormValues>) => setForm((prev) => ({ ...prev, ...patch }));

  const isSupplyStep = form.step_type === 'FERTILIZE';
  const matched = pickMedicines(medicines, { stepType: form.step_type, search, diseaseCode: plan.disease_code, diseases });
  const options = matched.slice(0, MEDICINE_LIMIT);
  const selected = medicines.find((m) => m.id === form.product_id) ?? null;
  const productLabel = isSupplyStep ? 'Vật tư' : 'Thuốc';
  const planContext = { plantName: plan.plant_name, diseaseCode: plan.disease_code };
  const suggested = doseForPlan(selected, planContext);
  const harvestPassed = form.step_type === 'SPRAY' && selected ? harvestPassedNote(plan.harvest_date, todayIso()) : null;
  const lastSpray = form.step_type === 'SPRAY' && !harvestPassed ? lastSprayDate(selected, plan.harvest_date) : null;
  const tooLate = Boolean(lastSpray && form.scheduled_date && form.scheduled_date > lastSpray);

  // Cửa sổ thấp thì câu báo lỗi nằm khuất dưới, bấm lưu tưởng máy đứng: tự cuộn tới chỗ báo
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ block: 'center' });
  }, [error]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!form.title.trim()) {
      setError({ status: 422, detail: 'Vui lòng nhập nội dung bước.', field: 'title' });
      return;
    }
    const changes = step ? stepChanges(initial, form) : null;
    if (step && !changes) {
      onClose();
      return;
    }
    const pastDay = pastDateQuestion('step', form.scheduled_date, step ? initial.scheduled_date : null, todayIso());
    if (pastDay && !window.confirm(pastDay)) return;
    setSaving(true);
    try {
      if (step) {
        await onUpdate(step.id, changes as UpdateCarePlanStepPayload);
      } else {
        const product = usesProduct(form.step_type);
        await onAdd({
          step_type: form.step_type as CarePlanStepType,
          title: form.title.trim(),
          scheduled_date: form.scheduled_date || null,
          time_of_day: (form.time_of_day || null) as CareTimeOfDay | null,
          product_id: product ? form.product_id : null,
          dosage_text: product ? form.dosage_text.trim() || null : null,
          notes: form.notes.trim() || null,
        });
      }
      onClose();
    } catch (err) {
      const parsed = extractCarePlanError(err);
      setError(
        parsed.status === 409
          ? { ...parsed, detail: 'Kế hoạch vừa được sửa ở nơi khác và đã được tải lại. Xem lại rồi bấm lưu lần nữa, phần bạn vừa nhập vẫn còn.' }
          : parsed
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto border-border bg-card sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-base font-bold text-foreground">{step ? 'Sửa bước' : 'Thêm bước mới'}</DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Bước phun thuốc sẽ được kiểm tra thời gian cách ly trước khi lưu.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="min-w-0 space-y-3.5 text-sm">
          <div className="space-y-1">
            <Label htmlFor="sd-title">Nội dung bước *</Label>
            <Input
              id="sd-title"
              value={form.title}
              maxLength={200}
              onChange={(e) => set({ title: e.target.value })}
              placeholder="VD: Phun phòng nấm đợt 1"
              aria-invalid={error?.field === 'title'}
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="sd-type">Loại việc</Label>
            <select
              id="sd-type"
              value={form.step_type}
              onChange={(e) => {
                const next = e.target.value;
                // Bước bón chỉ dùng vật tư canh tác: thuốc đang chọn không hợp thì bỏ chọn
                const keep = usesProduct(next) && (next !== 'FERTILIZE' || selected?.medicine_type === SUPPLY_MEDICINE_TYPE);
                set({ step_type: next, ...(keep ? {} : { product_id: null, dosage_text: '' }) });
                setSearch('');
              }}
              className={SELECT_CLASS}
            >
              {(Object.keys(STEP_TYPE_META) as CarePlanStepType[]).map((type) => (
                <option key={type} value={type}>
                  {STEP_TYPE_META[type].label}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="min-w-0 space-y-1">
              <Label htmlFor="sd-date">Ngày làm</Label>
              <Input
                id="sd-date"
                type="date"
                value={form.scheduled_date}
                onChange={(e) => set({ scheduled_date: e.target.value })}
                className="min-w-0"
              />
            </div>
            <div className="min-w-0 space-y-1">
              <Label htmlFor="sd-time">Buổi</Label>
              <select id="sd-time" value={form.time_of_day} onChange={(e) => set({ time_of_day: e.target.value })} className={SELECT_CLASS}>
                <option value="">Cả ngày</option>
                {(Object.keys(TIME_OF_DAY_LABEL) as CareTimeOfDay[]).map((t) => (
                  <option key={t} value={t}>
                    {TIME_OF_DAY_LABEL[t]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {usesProduct(form.step_type) && (
            <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3">
              <Label htmlFor="sd-product">{productLabel} {isSupplyStep ? '(không bắt buộc)' : '(nên chọn để tính ngày cách ly)'}</Label>
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  aria-label={`Lọc danh sách ${productLabel.toLowerCase()}`}
                  placeholder="Gõ tên thuốc, hoạt chất hoặc tên bệnh"
                  className="pl-8"
                />
              </div>
              <select
                id="sd-product"
                value={form.product_id ?? ''}
                onChange={(e) => {
                  const id = e.target.value ? Number(e.target.value) : null;
                  // Liều của thuốc cũ không dùng cho thuốc mới
                  set({ product_id: id, dosage_text: doseForPlan(medicines.find((m) => m.id === id), planContext).text });
                }}
                className={SELECT_CLASS}
              >
                <option value="">{medicinesLoading ? 'Đang tải danh mục...' : 'Không chọn'}</option>
                {form.product_id !== null && !options.some((m) => m.id === form.product_id) && (
                  <option value={form.product_id}>{selected?.name ?? step?.product_name ?? 'Sản phẩm đang chọn'}</option>
                )}
                {options.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                    {m.phi_days !== null ? ` (cách ly ${m.phi_days} ngày)` : ''}
                  </option>
                ))}
              </select>
              {!medicinesLoading && matched.length === 0 && <p className="text-xs text-muted-foreground">Không có sản phẩm nào khớp.</p>}
              {matched.length > MEDICINE_LIMIT && (
                <p className="text-xs text-muted-foreground">
                  Đang hiện {MEDICINE_LIMIT}/{matched.length} sản phẩm, gõ tên để tìm nhanh hơn.
                </p>
              )}
              {harvestPassed && (
                <p role="status" className="text-xs font-medium text-destructive">
                  {harvestPassed}
                </p>
              )}
              {lastSpray && (
                <p role="status" className={tooLate ? 'text-xs font-medium text-destructive' : 'text-xs text-muted-foreground'}>
                  {tooLate ? 'Ngày này quá gần ngày hái. ' : ''}Thuốc này phải chờ {selected?.phi_days} ngày mới được hái, nên phun trễ nhất là{' '}
                  {formatDateDdMm(lastSpray)} (hái {formatDateDdMm(plan.harvest_date)}).
                </p>
              )}
              <div className="space-y-1">
                <Label htmlFor="sd-dosage">Liều pha</Label>
                <Input
                  id="sd-dosage"
                  value={form.dosage_text}
                  maxLength={300}
                  onChange={(e) => set({ dosage_text: e.target.value })}
                  placeholder="VD: 50g cho bình 16L, theo nhãn"
                />
                {selected && !isSupplyStep && !form.dosage_text && (
                  <p className="text-xs text-muted-foreground">
                    Cửa hàng chưa có liều của thuốc này. Bạn xem nhãn trên gói rồi ghi vào.
                  </p>
                )}
                {selected && !isSupplyStep && suggested.general && form.dosage_text === suggested.text && (
                  <p className="text-xs font-medium text-status-confusion">
                    Đây là liều chung, chưa có liều riêng cho {plan.plant_name?.toLowerCase() || 'cây này'}. Bạn xem lại nhãn trên gói trước khi pha.
                  </p>
                )}
              </div>
            </div>
          )}

          <div className="space-y-1">
            <Label htmlFor="sd-notes">Ghi chú</Label>
            <Textarea id="sd-notes" rows={2} maxLength={500} value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
          </div>

          {error && (
            <p ref={errorRef} role="alert" className="flex items-start gap-1.5 rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 break-words">{error.detail}</span>
            </p>
          )}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              Hủy
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Đang lưu...' : step ? 'Lưu bước' : 'Thêm bước'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
