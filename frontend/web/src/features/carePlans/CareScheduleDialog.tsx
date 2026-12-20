import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CalendarClock, CloudRain, Loader2, Search, Settings2, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import {
  applyCareSchedule,
  extractCarePlanError,
  fetchSchedulePreferences,
  previewCareSchedule,
  saveSchedulePreferences,
} from './carePlanApi';
import type {
  CarePlan,
  CarePlanMedicineOption,
  CareSchedulePreferences,
  CareTimeOfDay,
  SchedulePreview,
  ScheduleStep,
} from './types';
import { SUPPLY_MEDICINE_TYPE } from './types';
import { canSchedule, pickMedicines } from './medicineOptions';
import {
  describeScheduleReason,
  describeScheduleWarning,
  formatDateDdMm,
  TIME_OF_DAY_LABEL,
  todayIso,
} from './scheduleText';

interface CareScheduleDialogProps {
  open: boolean;
  plan: CarePlan | null;
  medicines: CarePlanMedicineOption[];
  onClose: () => void;
  onApplied: (plan: CarePlan) => void;
}

const MAX_PRODUCTS = 10;

const WEEKDAYS: Array<{ value: number; label: string }> = [
  { value: 1, label: 'T2' },
  { value: 2, label: 'T3' },
  { value: 3, label: 'T4' },
  { value: 4, label: 'T5' },
  { value: 5, label: 'T6' },
  { value: 6, label: 'T7' },
  { value: 7, label: 'CN' },
];

const STEP_LABEL: Record<string, string> = {
  SPRAY: 'Phun',
  FERTILIZE: 'Bón',
  NOTE: 'Ghi chú',
  HARVEST: 'Thu hoạch',
};

export const CareScheduleDialog: React.FC<CareScheduleDialogProps> = ({
  open,
  plan,
  medicines,
  onClose,
  onApplied,
}) => {
  const [tab, setTab] = useState<'plan' | 'settings'>('plan');
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [search, setSearch] = useState('');
  const [startDate, setStartDate] = useState(todayIso());
  const [preview, setPreview] = useState<SchedulePreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [staleNotice, setStaleNotice] = useState(false);

  const [prefs, setPrefs] = useState<CareSchedulePreferences | null>(null);
  const [prefsLoading, setPrefsLoading] = useState(false);
  const [prefsSaving, setPrefsSaving] = useState(false);
  const [newBusyDate, setNewBusyDate] = useState('');
  const [newBusyNote, setNewBusyNote] = useState('');

  useEffect(() => {
    if (!open) return;
    setTab('plan');
    setSelectedIds([]);
    setSearch('');
    setStartDate(todayIso());
    setPreview(null);
    setError(null);
    setStaleNotice(false);
  }, [open, plan?.id]);

  useEffect(() => {
    if (!open || tab !== 'settings' || prefs) return;
    setPrefsLoading(true);
    fetchSchedulePreferences()
      .then(setPrefs)
      .catch((err) => toast.error(extractCarePlanError(err).detail))
      .finally(() => setPrefsLoading(false));
  }, [open, tab, prefs]);

  const filtered = useMemo(() => {
    const ctx = { plantName: plan?.plant_name, diseaseCode: plan?.disease_code };
    // Món xếp được lịch đứng trước; món chưa đủ liều đã duyệt thì khóa lại, khỏi chọn rồi mới báo
    return pickMedicines(medicines, { stepType: '', search, diseaseCode: plan?.disease_code })
      .map((m) => ({ m, ready: canSchedule(m, ctx) }))
      .sort((a, b) => Number(b.ready) - Number(a.ready))
      .slice(0, 40);
  }, [medicines, search, plan?.plant_name, plan?.disease_code]);

  const selectedMeds = useMemo(
    () => selectedIds.map((id) => medicines.find((m) => m.id === id)).filter(Boolean) as CarePlanMedicineOption[],
    [selectedIds, medicines]
  );

  const toggleProduct = (id: number) => {
    setPreview(null);
    setSelectedIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= MAX_PRODUCTS) {
        toast.error(`Chọn tối đa ${MAX_PRODUCTS} sản phẩm.`);
        return prev;
      }
      return [...prev, id];
    });
  };

  const runPreview = async () => {
    if (!plan || selectedIds.length === 0) return;
    setPreviewing(true);
    setError(null);
    setStaleNotice(false);
    try {
      setPreview(await previewCareSchedule(plan.id, selectedIds, startDate));
    } catch (err) {
      setPreview(null);
      setError(extractCarePlanError(err).detail);
    } finally {
      setPreviewing(false);
    }
  };

  const runApply = async () => {
    if (!plan || !preview) return;
    setApplying(true);
    setError(null);
    try {
      const res = await applyCareSchedule(
        plan.id,
        selectedIds,
        startDate,
        preview.fingerprint,
        preview.row_version
      );
      toast.success(`Đã thêm ${res.added_step_count} bước vào kế hoạch.`);
      onApplied(res.plan);
      onClose();
    } catch (err) {
      const parsed = extractCarePlanError(err);
      if (parsed.status === 409 && parsed.error_code === 'SCHEDULE_STALE' && parsed.preview) {
        // Dữ liệu đã đổi (thời tiết / kế hoạch khác / quy tắc): cho xem lại bản nháp mới trước khi áp dụng
        setPreview(parsed.preview);
        setStaleNotice(true);
      } else {
        setError(parsed.detail);
      }
    } finally {
      setApplying(false);
    }
  };

  const savePrefs = async () => {
    if (!prefs) return;
    setPrefsSaving(true);
    try {
      setPrefs(await saveSchedulePreferences(prefs));
      setPreview(null);
      toast.success('Đã lưu cài đặt lịch.');
    } catch (err) {
      toast.error(extractCarePlanError(err).detail);
    } finally {
      setPrefsSaving(false);
    }
  };

  const toggleWeekday = (d: number) => {
    if (!prefs) return;
    const has = prefs.busy_weekdays.includes(d);
    setPrefs({
      ...prefs,
      busy_weekdays: has ? prefs.busy_weekdays.filter((x) => x !== d) : [...prefs.busy_weekdays, d].sort(),
    });
  };

  const addBusyDate = () => {
    if (!prefs || !newBusyDate) return;
    if (prefs.busy_dates.some((b) => b.date === newBusyDate)) return;
    setPrefs({
      ...prefs,
      busy_dates: [...prefs.busy_dates, { date: newBusyDate, note: newBusyNote.trim() || null }].sort((a, b) =>
        a.date.localeCompare(b.date)
      ),
    });
    setNewBusyDate('');
    setNewBusyNote('');
  };

  const renderStep = (s: ScheduleStep, idx: number) => (
    <tr key={`${s.scheduled_date}-${s.step_type}-${idx}`} className="border-t border-border/60 align-top">
      <td className="py-1.5 pr-2 whitespace-nowrap font-medium">{formatDateDdMm(s.scheduled_date)}</td>
      <td className="py-1.5 pr-2 whitespace-nowrap text-muted-foreground">
        {s.time_of_day ? TIME_OF_DAY_LABEL[s.time_of_day as CareTimeOfDay] : '—'}
      </td>
      <td className="py-1.5 pr-2 whitespace-nowrap">{STEP_LABEL[s.step_type] || s.step_type}</td>
      <td className="py-1.5 pr-2">
        <div className="font-medium text-foreground">{s.product_name || s.title}</div>
        {s.dosage_text && <div className="text-[10px] text-muted-foreground">{s.dosage_text}</div>}
        {s.reasons.length > 0 && (
          <div className="flex flex-wrap gap-1 mt-1">
            {s.reasons.map((r) => (
              <span
                key={r}
                className="rounded-md border border-amber-300/80 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-1.5 text-[9.5px] text-amber-900 dark:text-amber-200"
              >
                {describeScheduleReason(r)}
              </span>
            ))}
          </div>
        )}
      </td>
    </tr>
  );

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto text-xs">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-sm">
            <CalendarClock className="w-4 h-4 text-primary" />
            Gợi ý lịch {plan ? `· ${plan.title}` : ''}
          </DialogTitle>
          <DialogDescription className="text-[11px]">
            Hệ thống tính ngày theo liều đã duyệt, thời gian cách ly, dự báo mưa, ngày bận và lịch phun ở các kế hoạch khác.
            Bạn xem trước rồi bấm Áp dụng mới lưu.
          </DialogDescription>
        </DialogHeader>

        <div className="flex gap-1.5 border-b border-border pb-2">
          <Button
            type="button"
            size="sm"
            variant={tab === 'plan' ? 'default' : 'ghost'}
            className="h-7 text-[11px] rounded-lg"
            onClick={() => setTab('plan')}
          >
            Lập lịch
          </Button>
          <Button
            type="button"
            size="sm"
            variant={tab === 'settings' ? 'default' : 'ghost'}
            className="h-7 text-[11px] rounded-lg gap-1"
            onClick={() => setTab('settings')}
          >
            <Settings2 className="w-3.5 h-3.5" />
            Ngày bận & cài đặt
          </Button>
        </div>

        {tab === 'plan' ? (
          <div className="space-y-3">
            {!plan?.harvest_date && (
              <p className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-2.5 py-1.5 text-[11px] text-amber-900 dark:text-amber-200">
                Kế hoạch chưa có ngày thu hoạch nên chưa thể lập lịch phun thuốc (cần để tính thời gian cách ly). Vẫn lập được lịch bón vật tư.
              </p>
            )}

            <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
              <div className="space-y-1">
                <Label htmlFor="sched-search" className="text-[11px]">
                  Chọn thuốc / vật tư (tối đa {MAX_PRODUCTS})
                </Label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-2.5" />
                  <Input
                    id="sched-search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Tìm theo tên hoặc hoạt chất..."
                    className="h-8 pl-8 text-xs"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <Label htmlFor="sched-start" className="text-[11px]">
                  Bắt đầu từ
                </Label>
                <Input
                  id="sched-start"
                  type="date"
                  value={startDate}
                  min={todayIso()}
                  onChange={(e) => {
                    setStartDate(e.target.value);
                    setPreview(null);
                  }}
                  className="h-8 text-xs"
                />
              </div>
            </div>

            {selectedMeds.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {selectedMeds.map((m) => (
                  <span
                    key={m.id}
                    className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-[10.5px]"
                  >
                    {m.name}
                    <button
                      type="button"
                      onClick={() => toggleProduct(m.id)}
                      aria-label={`Bỏ chọn ${m.name}`}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <ul className="max-h-40 overflow-y-auto rounded-lg border border-border divide-y divide-border/60">
              {filtered.map(({ m, ready }) => (
                <li key={m.id}>
                  <label className={cn('flex items-center gap-2 px-2.5 py-1.5', ready ? 'cursor-pointer hover:bg-muted/50' : 'opacity-60')}>
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(m.id)}
                      disabled={!ready}
                      onChange={() => toggleProduct(m.id)}
                    />
                    <span className="flex-1 min-w-0 truncate">{m.name}</span>
                    <span className="text-[10px] text-muted-foreground shrink-0">
                      {!ready
                        ? 'chưa có đủ liều để xếp lịch'
                        : m.medicine_type === SUPPLY_MEDICINE_TYPE
                        ? 'Vật tư'
                        : m.phi_days !== null
                          ? `cách ly ${m.phi_days} ngày`
                          : 'Chưa rõ thời gian cách ly'}
                    </span>
                  </label>
                </li>
              ))}
              {filtered.length === 0 && (
                <li className="px-2.5 py-2 text-muted-foreground">Không tìm thấy sản phẩm.</li>
              )}
            </ul>

            <p className="text-[11px] text-muted-foreground">
              Món mờ là chưa có đủ liều đã duyệt (mấy ngày dùng một lần, tối đa mấy lần). Muốn dùng thì bấm "Thêm bước" rồi tự chọn ngày theo nhãn.
            </p>

            <div className="flex justify-end">
              <Button
                type="button"
                size="sm"
                onClick={runPreview}
                disabled={!plan || selectedIds.length === 0 || previewing}
                className="h-8 text-[11px] rounded-lg gap-1.5"
              >
                {previewing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Xem trước lịch
              </Button>
            </div>

            {error && (
              <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-destructive">
                {error}
              </p>
            )}

            {preview && (
              <div className="space-y-2.5 border-t border-border pt-3">
                {staleNotice && (
                  <p className="rounded-lg border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/30 px-2.5 py-1.5 text-sky-900 dark:text-sky-200">
                    Lịch vừa thay đổi (dự báo thời tiết, kế hoạch khác hoặc quy tắc liều). Đây là bản mới, vui lòng xem lại rồi bấm Áp dụng.
                  </p>
                )}

                <div className="flex flex-wrap gap-1.5 text-[10.5px]">
                  {preview.weather.is_simulated && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 dark:bg-amber-950/30 px-2 py-0.5 text-amber-900 dark:text-amber-200">
                      <CloudRain className="w-3 h-3" /> Dữ liệu mô phỏng: chưa xét mưa
                    </span>
                  )}
                  {preview.weather.missing_location && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 text-muted-foreground">
                      <CloudRain className="w-3 h-3" /> Kế hoạch chưa có địa điểm nên không xét dự báo mưa
                    </span>
                  )}
                  {preview.weather.available && !preview.weather.is_simulated && preview.weather.forecast_until && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 text-muted-foreground">
                      <CloudRain className="w-3 h-3" /> Có dự báo mưa đến {formatDateDdMm(preview.weather.forecast_until)}
                    </span>
                  )}
                  {preview.weather.available && preview.weather.provider === 'openmeteo' && (
                    <a
                      href="https://open-meteo.com/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="self-center text-muted-foreground underline underline-offset-2 hover:text-foreground"
                    >
                      Weather data by Open-Meteo.com
                    </a>
                  )}
                  {preview.last_safe_spray_date && (
                    <span className="rounded-full border border-amber-300 bg-amber-50 dark:bg-amber-950/30 px-2 py-0.5 text-amber-900 dark:text-amber-200">
                      Hạn cuối phun: {formatDateDdMm(preview.last_safe_spray_date)}
                    </span>
                  )}
                </div>

                {preview.warnings.length > 0 && (
                  <ul className="space-y-1">
                    {preview.warnings.map((w, i) => (
                      <li
                        key={`${w.code}-${w.product_id ?? i}`}
                        className="flex items-start gap-1.5 rounded-lg border border-amber-300/80 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/30 px-2.5 py-1.5 text-amber-950 dark:text-amber-100"
                      >
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{describeScheduleWarning(w)}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {preview.steps.length === 0 ? (
                  <p className="text-muted-foreground">
                    {preview.warnings.length > 0
                      ? 'Không có bước nào lập được. Xem các cảnh báo ở trên.'
                      : 'Không có bước mới nào để thêm với các sản phẩm đã chọn. Thử chọn sản phẩm khác hoặc ngày bắt đầu khác.'}
                  </p>
                ) : (
                  <table className="w-full text-[11px]">
                    <thead>
                      <tr className="text-left text-[10px] uppercase tracking-wider text-muted-foreground">
                        <th className="pb-1 pr-2">Ngày</th>
                        <th className="pb-1 pr-2">Buổi</th>
                        <th className="pb-1 pr-2">Việc</th>
                        <th className="pb-1">Sản phẩm / lý do</th>
                      </tr>
                    </thead>
                    <tbody>{preview.steps.map(renderStep)}</tbody>
                  </table>
                )}

                <div className="flex justify-end gap-2">
                  <Button type="button" size="sm" variant="ghost" className="h-8 text-[11px]" onClick={onClose}>
                    Hủy
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={runApply}
                    disabled={applying || preview.steps.length === 0}
                    className="h-8 text-[11px] rounded-lg gap-1.5"
                  >
                    {applying && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Áp dụng {preview.steps.length} bước
                  </Button>
                </div>
              </div>
            )}
          </div>
        ) : prefsLoading || !prefs ? (
          <div className="py-6 flex justify-center">
            <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <div className="space-y-3.5">
            <div className="space-y-1.5">
              <Label className="text-[11px]">Thứ bận hằng tuần (không xếp lịch vào những ngày này)</Label>
              <div className="flex flex-wrap gap-1.5">
                {WEEKDAYS.map((d) => {
                  const on = prefs.busy_weekdays.includes(d.value);
                  return (
                    <button
                      key={d.value}
                      type="button"
                      aria-pressed={on}
                      onClick={() => toggleWeekday(d.value)}
                      className={cn(
                        'h-7 min-w-9 rounded-full border px-2 text-[11px] font-medium transition-colors',
                        on
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border bg-muted/40 text-foreground hover:bg-muted'
                      )}
                    >
                      {d.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-[11px]">Ngày bận cụ thể</Label>
              <div className="flex flex-wrap gap-1.5">
                {prefs.busy_dates.map((b) => (
                  <span
                    key={b.date}
                    className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[10.5px]"
                  >
                    {formatDateDdMm(b.date)}
                    {b.note ? ` · ${b.note}` : ''}
                    <button
                      type="button"
                      aria-label={`Bỏ ngày bận ${formatDateDdMm(b.date)}`}
                      onClick={() =>
                        setPrefs({ ...prefs, busy_dates: prefs.busy_dates.filter((x) => x.date !== b.date) })
                      }
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
                {prefs.busy_dates.length === 0 && <span className="text-muted-foreground">Chưa có.</span>}
              </div>
              <div className="flex gap-1.5">
                <Input
                  type="date"
                  aria-label="Ngày bận mới"
                  value={newBusyDate}
                  min={todayIso()}
                  onChange={(e) => setNewBusyDate(e.target.value)}
                  className="h-8 text-xs w-40"
                />
                <Input
                  aria-label="Ghi chú ngày bận"
                  value={newBusyNote}
                  maxLength={100}
                  onChange={(e) => setNewBusyNote(e.target.value)}
                  placeholder="Ghi chú (tùy chọn)"
                  className="h-8 text-xs flex-1"
                />
                <Button type="button" size="sm" variant="outline" className="h-8 text-[11px]" onClick={addBusyDate}>
                  Thêm
                </Button>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="sched-max" className="text-[11px]">
                  Số lần phun tối đa mỗi ngày (mọi kế hoạch)
                </Label>
                <select
                  id="sched-max"
                  value={prefs.max_sprays_per_day}
                  onChange={(e) => setPrefs({ ...prefs, max_sprays_per_day: Number(e.target.value) })}
                  className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs"
                >
                  {[1, 2, 3].map((n) => (
                    <option key={n} value={n}>
                      {n} lần
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="sched-time" className="text-[11px]">
                  Buổi ưu tiên
                </Label>
                <select
                  id="sched-time"
                  value={prefs.preferred_time_of_day ?? ''}
                  onChange={(e) =>
                    setPrefs({
                      ...prefs,
                      preferred_time_of_day: (e.target.value || null) as CareTimeOfDay | null,
                    })
                  }
                  className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs"
                >
                  <option value="">Theo nhãn thuốc</option>
                  <option value="SANG_SOM">Sáng sớm</option>
                  <option value="CHIEU_MAT">Chiều mát</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end">
              <Button
                type="button"
                size="sm"
                onClick={savePrefs}
                disabled={prefsSaving}
                className="h-8 text-[11px] rounded-lg gap-1.5"
              >
                {prefsSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Lưu cài đặt
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};
