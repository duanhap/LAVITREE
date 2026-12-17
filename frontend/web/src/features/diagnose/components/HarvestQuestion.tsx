import React, { useEffect, useState } from 'react';
import { CalendarClock, ClipboardList } from 'lucide-react';
import { fetchCarePlans } from '@/features/carePlans/carePlanApi';
import type { CarePlan } from '@/features/carePlans/types';
import { todayIso } from '@/features/carePlans/scheduleText';
import { HARVEST_BUCKETS, daysUntilIso, samePlant } from '../harvestRule';
import { cn } from '@/lib/utils';

/** Câu trả lời "bao lâu nữa hái" trên trang kết quả khám (B3). days = null nghĩa là người dùng chưa biết. */
export interface HarvestChoice {
  source: 'plan' | 'bucket' | 'date';
  days: number | null;
  label: string;
  planId?: string;
  bucketKey?: string;
  date?: string;
}

const STORAGE_PREFIX = 'lavitree_diag_harvest_';

export function readSavedHarvestChoice(key: string): HarvestChoice | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_PREFIX + key);
    return raw ? (JSON.parse(raw) as HarvestChoice) : null;
  } catch {
    return null;
  }
}

function saveHarvestChoice(key: string, value: HarvestChoice | null) {
  try {
    if (value) sessionStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
    else sessionStorage.removeItem(STORAGE_PREFIX + key);
  } catch {
    // Trình duyệt chặn sessionStorage: chỉ giữ trong trang
  }
}

function formatDmy(iso: string): string {
  const [y, m, d] = iso.split('-');
  return y && m && d ? `${d}/${m}/${y}` : iso;
}

function formatDm(iso: string): string {
  const [y, m, d] = iso.split('-');
  return d && m && y ? `${d}/${m}/${y}` : iso;
}

function planChoice(plan: CarePlan, today: string): HarvestChoice {
  const days = plan.harvest_date ? daysUntilIso(plan.harvest_date, today) : null;
  return {
    source: 'plan',
    planId: plan.id,
    days,
    label: plan.harvest_date
      ? `Theo kế hoạch "${plan.title}": hái ngày ${formatDm(plan.harvest_date)}${days !== null ? ` (còn ${days} ngày)` : ''}`
      : `Kế hoạch "${plan.title}" chưa có ngày thu hoạch`,
  };
}

export function harvestSummary(choice: HarvestChoice): string {
  if (choice.source === 'plan') return choice.label;
  if (choice.days === null) return 'Bạn chưa biết ngày hái';
  if (choice.source === 'date' && choice.date) return `Hái ngày ${formatDm(choice.date)} (còn ${choice.days} ngày)`;
  return `Còn ${choice.label.toLowerCase()} nữa mới hái`;
}

interface HarvestQuestionProps {
  /** Khóa lưu câu trả lời trong phiên (mã lần khám) */
  storageKey: string;
  plantName: string;
  preferredPlanId?: string | null;
  isAuthenticated: boolean;
  value: HarvestChoice | null;
  onChange: (value: HarvestChoice | null) => void;
}

export const HarvestQuestion: React.FC<HarvestQuestionProps> = ({
  storageKey,
  plantName,
  preferredPlanId,
  isAuthenticated,
  value,
  onChange,
}) => {
  const [plans, setPlans] = useState<CarePlan[]>([]);
  const [editing, setEditing] = useState(false);
  const today = todayIso();

  const choose = (next: HarvestChoice | null) => {
    saveHarvestChoice(storageKey, next);
    onChange(next);
    setEditing(false);
  };

  // Kế hoạch đang theo dõi cùng loại cây: 1 kế hoạch thì tự lấy ngày hái, nhiều kế hoạch thì cho chọn
  useEffect(() => {
    if (!isAuthenticated) return;
    let alive = true;
    fetchCarePlans('ACTIVE')
      .then(items => {
        if (!alive) return;
        const matching = items.filter(p => samePlant(p.plant_name, plantName));
        setPlans(matching);
        const preferred = preferredPlanId ? items.find(p => p.id === preferredPlanId) : undefined;
        if (preferred && !readSavedHarvestChoice(storageKey)) {
          const auto = planChoice(preferred, todayIso());
          saveHarvestChoice(storageKey, auto);
          onChange(auto);
        } else if (matching.length === 1 && !readSavedHarvestChoice(storageKey)) {
          const auto = planChoice(matching[0], todayIso());
          saveHarvestChoice(storageKey, auto);
          onChange(auto);
        }
      })
      .catch(() => {
        // Không đọc được kế hoạch thì vẫn hỏi bằng các lựa chọn nhanh
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, plantName, preferredPlanId, storageKey]);

  const showForm = !value || editing;

  return (
    <section
      aria-labelledby="harvest-question-title"
      className="rounded-xl border border-primary/30 bg-primary/5 p-4 space-y-3"
    >
      <div className="flex items-start gap-2.5">
        <CalendarClock className="h-5 w-5 text-primary shrink-0 mt-0.5" />
        <div className="min-w-0 flex-1 space-y-0.5">
          <h3 id="harvest-question-title" className="text-sm font-bold text-foreground">
            Bao lâu nữa bạn hái?
          </h3>
          <p className="text-xs text-muted-foreground">
            Thuốc hóa học phải phun trước ngày hái đủ thời gian cách ly. Lavi dựa vào câu trả lời để chỉ gợi ý thuốc dùng được.
          </p>
        </div>
      </div>

      {value && !editing && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-card border border-border px-3 py-2">
          <p className="text-sm font-medium text-foreground min-w-0 break-words" role="status">
            {value.source === 'plan' && <ClipboardList className="inline h-4 w-4 mr-1 text-primary align-text-bottom" />}
            {harvestSummary(value)}
          </p>
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="text-xs font-semibold text-primary underline underline-offset-2 hover:text-primary-hover"
          >
            Đổi
          </button>
        </div>
      )}

      {showForm && (
        <div className="space-y-3">
          {plans.length > 1 && (
            <div className="space-y-1">
              <label htmlFor="harvest-plan-select" className="text-xs font-semibold text-foreground">
                Lô này thuộc kế hoạch nào?
              </label>
              <select
                id="harvest-plan-select"
                className="w-full h-10 rounded-md border border-border bg-card px-2 text-sm"
                value={value?.source === 'plan' ? value.planId : ''}
                onChange={e => {
                  const plan = plans.find(p => p.id === e.target.value);
                  if (plan) choose(planChoice(plan, today));
                }}
              >
                <option value="">-- Chọn kế hoạch --</option>
                {plans.map(p => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                    {p.harvest_date ? ` (hái ${formatDm(p.harvest_date)})` : ' (chưa có ngày hái)'}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">Hoặc chọn nhanh bên dưới.</p>
            </div>
          )}

          <div className="flex flex-wrap gap-2" role="group" aria-label="Bao lâu nữa bạn hái">
            {HARVEST_BUCKETS.map(b => {
              const active = value?.source === 'bucket' && value.bucketKey === b.key;
              return (
                <button
                  key={b.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => choose({ source: 'bucket', bucketKey: b.key, days: b.days, label: b.label })}
                  className={cn(
                    'h-9 rounded-full border px-3.5 text-xs font-semibold transition-colors',
                    active
                      ? 'border-primary bg-primary text-white'
                      : 'border-border bg-card text-foreground hover:border-primary/50 hover:bg-primary/5'
                  )}
                >
                  {b.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="harvest-exact-date" className="text-xs font-medium text-muted-foreground">
              Hoặc chọn ngày hái:
            </label>
            {/* UAT2-22: ô ngày của trình duyệt tiếng Anh hiện "mm/dd/yyyy"; phủ ô ngày trong suốt lên một nút ghi ngày kiểu Việt */}
            <div className="relative">
              <span
                aria-hidden="true"
                className="flex h-9 items-center rounded-md border border-border bg-card px-3 text-sm text-foreground"
              >
                {value?.source === 'date' && value.date ? `Ngày ${formatDmy(value.date)}` : 'Bấm để chọn ngày trên lịch'}
              </span>
              <input
                id="harvest-exact-date"
                type="date"
                lang="vi"
                min={today}
                defaultValue={value?.source === 'date' ? value.date : undefined}
                onClick={e => {
                  try {
                    e.currentTarget.showPicker?.();
                  } catch {
                    // trình duyệt cũ: vẫn gõ được vào ô
                  }
                }}
                onChange={e => {
                  const date = e.target.value;
                  const days = date ? daysUntilIso(date, today) : null;
                  if (date && days !== null) choose({ source: 'date', date, days, label: formatDm(date) });
                }}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              />
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

export default HarvestQuestion;
