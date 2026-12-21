import React, { useEffect, useMemo, useState } from 'react';
import { displayMedicineType } from '@/lib/medicineType';
import { AlertCircle, Plus, Search, Trash2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { LocationSelect } from '@/components/common/LocationSelect';
import { diseasesForPlant, harvestDateWarning, isoDateToVn, keepDiseaseForPlant, pastDateQuestion } from './editorOptions';
import { doseForPlan, pickMedicines } from './medicineOptions';
import { STEP_TYPE_META } from './stepMeta';
import { todayIso } from './scheduleText';
import { extractCarePlanError } from './carePlanApi';
import type {
  CarePlan,
  CarePlanApiError,
  CarePlanDiseaseOption,
  CarePlanMedicineOption,
  CarePlanPlantOption,
  CarePlanStepType,
  CreateCarePlanPayload,
  CreateCarePlanStepPayload,
  UpdateCarePlanPayload,
} from './types';

interface CarePlanEditorProps {
  open: boolean;
  editingPlan: CarePlan | null;
  plants: CarePlanPlantOption[];
  diseases: CarePlanDiseaseOption[];
  medicines: CarePlanMedicineOption[];
  onClose: () => void;
  onCreatePlan: (payload: CreateCarePlanPayload) => Promise<CarePlan>;
  onUpdatePlan: (id: string, payload: UpdateCarePlanPayload) => Promise<CarePlan>;
  onAddStep: (planId: string, payload: CreateCarePlanStepPayload) => Promise<CarePlan>;
  onDeleteStep: (planId: string, stepId: string) => Promise<CarePlan>;
  /** TASK-76: trang chi tiết đã có danh sách bước riêng, hộp này chỉ sửa thông tin chung */
  hideSteps?: boolean;
  /** Mở bằng dòng nhắc "còn thiếu ngày thu hoạch": đưa con trỏ vào đúng ô đó */
  focusField?: 'harvest_date' | 'location' | 'plant';
}

const STEP_TYPE_OPTIONS: Array<{ value: CarePlanStepType; label: string }> = [
  { value: 'SPRAY', label: 'Phun thuốc (kiểm tra thời gian cách ly)' },
  { value: 'FERTILIZE', label: 'Bón phân / vật tư canh tác' },
  { value: 'CULTURAL', label: 'Biện pháp canh tác' },
  { value: 'RECHECK', label: 'Kiểm tra lại vườn' },
  { value: 'HARVEST', label: 'Thu hoạch' },
  { value: 'NOTE', label: 'Ghi chú' },
];

export const CarePlanEditor: React.FC<CarePlanEditorProps> = ({
  open,
  editingPlan,
  plants,
  diseases,
  medicines,
  onClose,
  onCreatePlan,
  onUpdatePlan,
  onAddStep,
  onDeleteStep,
  hideSteps = false,
  focusField,
}) => {
  const [title, setTitle] = useState('');
  const [plantId, setPlantId] = useState<string>('');
  const [diseaseCode, setDiseaseCode] = useState<string>('');
  const [location, setLocation] = useState('');
  const [harvestDate, setHarvestDate] = useState('');
  // TASK-68 đợt 2: chọn cây thì chỉ hiện bệnh của cây đó; ngày thu hoạch đã qua thì nhắc
  const selectedPlantName = plants.find((p) => String(p.id) === plantId)?.name ?? '';
  const plantDiseases = diseasesForPlant(diseases, selectedPlantName);
  const harvestWarning = harvestDateWarning(harvestDate, todayIso());
  const [notes, setNotes] = useState('');
  const [planError, setPlanError] = useState<CarePlanApiError | null>(null);
  const [savingPlan, setSavingPlan] = useState(false);

  // Phần thêm bước nhanh (dùng ngay khi đang sửa kế hoạch đã lưu)
  const [stepType, setStepType] = useState<CarePlanStepType>('SPRAY');
  const [stepTitle, setStepTitle] = useState('');
  const [stepDate, setStepDate] = useState('');
  const [stepMedicineSearch, setStepMedicineSearch] = useState('');
  const [selectedProductId, setSelectedProductId] = useState<number | null>(null);
  const [stepDosage, setStepDosage] = useState('');
  const [stepError, setStepError] = useState<CarePlanApiError | null>(null);
  const [savingStep, setSavingStep] = useState(false);

  // Giữ bản kế hoạch mới nhất khi thêm/xóa bước ngay trong modal
  const [livePlan, setLivePlan] = useState<CarePlan | null>(editingPlan);

  useEffect(() => {
    setLivePlan(editingPlan);
    setPlanError(null);
    setStepError(null);
    setStepTitle('');
    setStepDate('');
    setStepMedicineSearch('');
    setSelectedProductId(null);
    setStepDosage('');

    if (editingPlan) {
      setTitle(editingPlan.title);
      setPlantId(editingPlan.plant_id ? String(editingPlan.plant_id) : '');
      setDiseaseCode(editingPlan.disease_code || '');
      setLocation(editingPlan.location || '');
      setHarvestDate(editingPlan.harvest_date || '');
      setNotes(editingPlan.notes || '');
    } else {
      setTitle('');
      setPlantId('');
      setDiseaseCode('');
      setLocation('');
      setHarvestDate('');
      setNotes('');
    }
  }, [editingPlan, open]);

  const filteredMedicines = useMemo(() => {
    return pickMedicines(medicines, { stepType, search: stepMedicineSearch, diseaseCode, diseases }).slice(0, 30);
  }, [medicines, stepMedicineSearch, stepType, diseaseCode, diseases]);

  const selectedMedicine = useMemo(
    () => medicines.find((m) => m.id === selectedProductId) || null,
    [medicines, selectedProductId]
  );
  const suggestedDose = doseForPlan(selectedMedicine, { plantName: selectedPlantName, diseaseCode });

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setPlanError(null);
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setPlanError({ status: 422, detail: 'Vui lòng nhập tên kế hoạch chăm vườn.', field: 'title' });
      return;
    }
    const pastHarvest = pastDateQuestion('harvest', harvestDate, livePlan?.harvest_date, todayIso());
    if (pastHarvest && !window.confirm(pastHarvest)) return;

    setSavingPlan(true);
    try {
      const parsedPlantId = plantId ? Number(plantId) : null;
      if (livePlan) {
        const updated = await onUpdatePlan(livePlan.id, {
          title: trimmedTitle,
          plant_id: parsedPlantId,
          clear_plant_id: !parsedPlantId,
          disease_code: diseaseCode || null,
          clear_disease_code: !diseaseCode,
          location: location.trim() || null,
          clear_location: !location.trim(),
          harvest_date: harvestDate || null,
          clear_harvest_date: !harvestDate,
          // Chuỗi rỗng mới xóa được ghi chú cũ (server bỏ qua null)
          notes: notes.trim(),
          row_version: livePlan.row_version,
        });
        setLivePlan(updated);
        onClose();
      } else {
        const created = await onCreatePlan({
          title: trimmedTitle,
          plant_id: parsedPlantId,
          disease_code: diseaseCode || null,
          location: location.trim() || null,
          harvest_date: harvestDate || null,
          notes: notes.trim() || null,
        });
        setLivePlan(created);
        onClose();
      }
    } catch (err) {
      const parsed = extractCarePlanError(err);
      setPlanError(parsed);
      if (parsed.status === 409) {
        onClose();
      }
    } finally {
      setSavingPlan(false);
    }
  };

  const handleAddStepSubmit = async () => {
    if (!livePlan) return;
    setStepError(null);
    const trimmed = stepTitle.trim();
    if (!trimmed) {
      setStepError({ status: 422, detail: 'Vui lòng nhập tên bước thực hiện.', field: 'title' });
      return;
    }
    const pastDay = pastDateQuestion('step', stepDate, null, todayIso());
    if (pastDay && !window.confirm(pastDay)) return;
    setSavingStep(true);
    try {
      const updated = await onAddStep(livePlan.id, {
        step_type: stepType,
        title: trimmed,
        scheduled_date: stepDate || null,
        product_id: stepType === 'SPRAY' || stepType === 'FERTILIZE' ? selectedProductId : null,
        dosage_text: stepDosage.trim() || null,
      });
      setLivePlan(updated);
      setStepTitle('');
      setStepDate('');
      setSelectedProductId(null);
      setStepMedicineSearch('');
      setStepDosage('');
    } catch (err) {
      setStepError(extractCarePlanError(err));
    } finally {
      setSavingStep(false);
    }
  };

  const handleRemoveStep = async (stepId: string) => {
    if (!livePlan) return;
    try {
      const updated = await onDeleteStep(livePlan.id, stepId);
      setLivePlan(updated);
    } catch (err) {
      setStepError(extractCarePlanError(err));
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        className="sm:max-w-lg max-h-[90vh] overflow-y-auto bg-card border-border"
        onOpenAutoFocus={(e) => {
          if (!focusField) return;
          const target = document.getElementById({ harvest_date: 'cp-harvest', location: 'cp-location', plant: 'cp-plant' }[focusField]);
          if (!target) return;
          e.preventDefault();
          target.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle className="text-base font-bold text-foreground">
            {livePlan ? 'Chỉnh sửa kế hoạch chăm vườn' : 'Tạo kế hoạch chăm vườn mới'}
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Lưu ngày thu hoạch cụ thể để Lavitree tự tính ngày cuối được phun thuốc an toàn.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSavePlan} className="space-y-3 text-xs">
          <div className="space-y-1">
            <Label htmlFor="cp-title" className="text-xs font-medium">
              Tên kế hoạch / Lô cây *
            </Label>
            <Input
              id="cp-title"
              value={title}
              maxLength={120}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="VD: Cà chua lô A, Khoai tây ruộng sau..."
              className="h-8 text-xs"
            />
            {planError?.field === 'title' && (
              <p className="text-[11px] text-destructive flex items-center gap-1">
                <AlertCircle className="w-3 h-3 shrink-0" />
                {planError.detail}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="cp-plant" className="text-xs font-medium">
                Loài cây trồng
              </Label>
              <select
                id="cp-plant"
                value={plantId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setPlantId(nextId);
                  const nextName = plants.find((p) => String(p.id) === nextId)?.name;
                  setDiseaseCode((prev) => keepDiseaseForPlant(prev, diseases, nextName));
                }}
                aria-label="Chọn loài cây trồng"
                className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground focus:outline-hidden focus:ring-2 focus:ring-ring"
              >
                <option value="">-- Chưa chọn --</option>
                {plants.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="cp-disease" className="text-xs font-medium">
                Bệnh đang theo dõi
              </Label>
              <select
                id="cp-disease"
                value={diseaseCode}
                onChange={(e) => setDiseaseCode(e.target.value)}
                aria-label="Chọn bệnh đang theo dõi"
                className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground focus:outline-hidden focus:ring-2 focus:ring-ring"
              >
                <option value="">-- Chưa chọn --</option>
                {plantDiseases.map((d) => (
                  <option key={d.classCode} value={d.classCode}>
                    {selectedPlantName || !d.plantName ? d.commonNameVi : `${d.plantName} – ${d.commonNameVi}`}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="cp-location" className="text-xs font-medium">
                Địa điểm vườn
              </Label>
              <LocationSelect id="cp-location" value={location} onChange={setLocation} />
            </div>

            <div className="space-y-1">
              <Label htmlFor="cp-harvest" className="text-xs font-medium">
                Ngày thu hoạch dự kiến
              </Label>
              <Input
                id="cp-harvest"
                type="date"
                value={harvestDate}
                onChange={(e) => setHarvestDate(e.target.value)}
                aria-describedby={harvestWarning ? 'cp-harvest-warning' : undefined}
                className="h-8 text-xs"
              />
              {harvestWarning && (
                <p id="cp-harvest-warning" role="status" className="flex items-start gap-1 text-[11px] text-amber-700 dark:text-amber-300">
                  <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" /> {harvestWarning}
                </p>
              )}
            </div>
          </div>

          {/* Lỗi 422 về ngày thu hoạch PHI từ server hiện nguyên văn */}
          {planError && planError.field !== 'title' && (
            <div
              role="alert"
              className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-[11px] text-destructive space-y-1"
            >
              <div className="flex items-start gap-1.5 font-medium">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{planError.detail}</span>
              </div>
              {planError.conflicting_steps && planError.conflicting_steps.length > 0 && (
                <ul className="list-disc pl-5 space-y-0.5">
                  {planError.conflicting_steps.map((c) => (
                    <li key={c.step_id}>
                      {c.title} ({c.product_name}, cách ly {c.phi_days} ngày, hạn cuối {isoDateToVn(c.last_safe_spray_date)})
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="space-y-1">
            <Label htmlFor="cp-notes" className="text-xs font-medium">
              Ghi chú vườn
            </Label>
            <Textarea
              id="cp-notes"
              rows={2}
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ghi chú diện tích, giống cây, lưu ý tưới tiêu..."
              className="text-xs"
            />
          </div>

          <DialogFooter className="pt-1 gap-2 sm:gap-0">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Đóng
            </Button>
            <Button type="submit" size="sm" disabled={savingPlan}>
              {savingPlan ? 'Đang lưu...' : livePlan ? 'Lưu thông tin kế hoạch' : 'Tạo kế hoạch'}
            </Button>
          </DialogFooter>
        </form>

        {/* Quản lý từng bước của kế hoạch (hiện ngay sau khi kế hoạch đã được tạo) */}
        {livePlan && !hideSteps && (
          <div className="border-t border-border pt-3 mt-2 space-y-3 text-xs">
            <div className="font-semibold text-foreground">
              Các bước thực hiện ({livePlan.steps.length}/40)
            </div>

            {livePlan.steps.length > 0 && (
              <ul className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                {livePlan.steps.map((s) => (
                  <li
                    key={s.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-2.5 py-1.5"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-foreground truncate" title={s.title}>{s.title}</div>
                      <div className="text-[10px] text-muted-foreground break-words">
                        {STEP_TYPE_META[s.step_type]?.label ?? 'Việc khác'}
                        {s.scheduled_date ? ` · ${isoDateToVn(s.scheduled_date)}` : ''}
                        {s.product_name ? ` · ${s.product_name}` : ''}
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={`Xóa bước ${s.title}`}
                      onClick={() => handleRemoveStep(s.id)}
                      className="h-6 w-6 text-muted-foreground hover:text-destructive shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}

            <div className="rounded-lg border border-border bg-muted/20 p-3 space-y-2.5">
              <div className="font-medium text-foreground">Thêm bước mới</div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label htmlFor="cp-step-type" className="text-[11px]">
                    Loại bước
                  </Label>
                  <select
                    id="cp-step-type"
                    value={stepType}
                    onChange={(e) => {
                      const next = e.target.value as CarePlanStepType;
                      setStepType(next);
                      if (next !== 'SPRAY' && next !== 'FERTILIZE') setSelectedProductId(null);
                      else if (next !== stepType) setSelectedProductId(null);
                    }}
                    className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
                  >
                    {STEP_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="cp-step-date" className="text-[11px]">
                    Ngày dự kiến
                  </Label>
                  <Input
                    id="cp-step-date"
                    type="date"
                    value={stepDate}
                    onChange={(e) => setStepDate(e.target.value)}
                    className="h-8 text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <Label htmlFor="cp-step-title" className="text-[11px]">
                  Nội dung bước *
                </Label>
                <Input
                  id="cp-step-title"
                  value={stepTitle}
                  maxLength={200}
                  onChange={(e) => setStepTitle(e.target.value)}
                  placeholder="VD: Phun phòng nấm đợt 1 lúc chiều mát"
                  className="h-8 text-xs"
                />
              </div>

              {(stepType === 'SPRAY' || stepType === 'FERTILIZE') && (
                <div className="space-y-1.5">
                  <Label htmlFor="cp-med-search" className="text-[11px]">
                    Chọn thuốc từ danh mục cho phép (không nhập mã tự do)
                  </Label>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-2.5" />
                    <Input
                      id="cp-med-search"
                      value={stepMedicineSearch}
                      onChange={(e) => setStepMedicineSearch(e.target.value)}
                      placeholder="Tìm theo tên thuốc, hoạt chất hoặc tên bệnh..."
                      className="h-8 pl-8 text-xs"
                    />
                  </div>
                  <select
                    aria-label="Danh sách thuốc cho phép"
                    value={selectedProductId ? String(selectedProductId) : ''}
                    onChange={(e) => {
                      const id = e.target.value ? Number(e.target.value) : null;
                      setSelectedProductId(id);
                      const med = medicines.find((m) => m.id === id);
                      const dose = doseForPlan(med, { plantName: selectedPlantName, diseaseCode });
                      if (dose.text && !stepDosage) {
                        setStepDosage(dose.text);
                      }
                    }}
                    className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
                  >
                    <option value="">-- Chọn thuốc BVTV (tùy chọn) --</option>
                    {filteredMedicines.map((m) => (
                      <option key={m.id} value={String(m.id)}>
                        {m.name} {m.phi_days !== null ? `(cách ly ${m.phi_days} ngày)` : ''} · {displayMedicineType(m.medicine_type, m.name)}
                      </option>
                    ))}
                  </select>
                  {selectedMedicine && (
                    <p className="text-[10px] text-muted-foreground">
                      Hoạt chất: {selectedMedicine.active_ingredient || 'Không rõ'} · Thời gian cách ly:{' '}
                      {selectedMedicine.phi_days ?? 0} ngày
                    </p>
                  )}
                  <Input
                    value={stepDosage}
                    maxLength={300}
                    onChange={(e) => setStepDosage(e.target.value)}
                    placeholder="Liều pha tham khảo (VD: 50g/bình 16L)"
                    className="h-8 text-xs"
                  />
                  {suggestedDose.general && stepDosage === suggestedDose.text && (
                    <p className="text-xs font-medium text-status-confusion">
                      Đây là liều chung, chưa có liều riêng cho {selectedPlantName?.toLowerCase() || 'cây này'}. Bạn xem lại nhãn trên gói trước khi pha.
                    </p>
                  )}
                </div>
              )}

              {stepError && (
                <div
                  role="alert"
                  className="rounded-lg border border-destructive/40 bg-destructive/10 p-2 text-[11px] text-destructive flex items-start gap-1.5"
                >
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{stepError.detail}</span>
                </div>
              )}

              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={savingStep}
                onClick={handleAddStepSubmit}
                className="w-full h-8 text-xs gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{savingStep ? 'Đang kiểm tra thời gian cách ly và thêm...' : 'Thêm bước vào kế hoạch'}</span>
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};
