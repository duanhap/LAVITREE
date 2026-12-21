import type { CarePlan, CarePlanProposal, CarePlanStepType, CareTimeOfDay } from './types';

const DAY_MS = 24 * 3600 * 1000;

export type CalendarSlot = CareTimeOfDay | 'ALL_DAY';

/** Phần sửa buổi gửi lên máy chủ khi thả việc vào hàng Sáng / Chiều / Cả ngày; không đổi buổi thì rỗng. */
export function slotPatch(slot: CalendarSlot | undefined): { time_of_day?: CareTimeOfDay; clear_time_of_day?: boolean } {
  if (!slot) return {};
  return slot === 'ALL_DAY' ? { clear_time_of_day: true } : { time_of_day: slot };
}

/** add: sẽ thêm; move: sẽ dời tới đây hoặc đổi nội dung; remove: sẽ bị bỏ hoặc dời đi. Không có: đã lưu trong kế hoạch. */
export type PendingKind = 'add' | 'move' | 'remove';

export interface CalendarItem {
  key: string;
  planId: string | null;
  planTitle: string;
  plantName: string | null;
  stepId: string | null;
  type: CarePlanStepType;
  title: string;
  date: string | null;
  slot: CalendarSlot;
  done: boolean;
  skipped: boolean;
  productName: string | null;
  pending?: PendingKind;
  /** TASK-69: có thẻ "dời vì dự báo mưa" đang chờ cho bước này */
  rainMove?: boolean;
  /** Việc đã làm hiện ở ngày làm thật; đây là ngày hẹn ban đầu nếu khác ngày làm */
  plannedDate?: string | null;
  /** Phun chưa làm mà ngày phun cộng thời gian cách ly của chính thuốc đó vượt quá ngày hái */
  unsafeSpray?: boolean;
}

export interface DayMarks {
  harvest: string[];
  lastSpray: string[];
}

export function addDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Thứ Hai của tuần chứa ngày đã cho. */
export function weekStart(iso: string): string {
  const weekday = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return addDays(iso, -((weekday + 6) % 7));
}

export function weekDays(monday: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

const day = (value: string | null | undefined) => (value ? value.slice(0, 10) : null);

/** Ngày theo giờ Việt Nam (UTC+7) của một mốc thời gian lưu theo UTC, ví dụ lúc bấm "Đã làm xong". */
export function vnDay(value: string | null | undefined): string | null {
  if (!value) return null;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return day(value);
  return new Date(ms + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

/** Bỏ chữ chung "Thuốc trừ bệnh" để thẻ lịch còn chỗ cho tên thuốc: "Phun Thuốc trừ bệnh Ortiva® 600SC" -> "Phun Ortiva® 600SC". */
export function chipTitle(title: string): string {
  const short = title.replace(/\s*(thuốc trừ (bệnh|sâu|nấm|cỏ)|thuốc bvtv)\s+/iu, ' ').trim();
  return short.length >= 3 ? short : title;
}

/** Gộp mọi kế hoạch vào một bảng chung, kèm các đề xuất chưa áp dụng để xem trước ngay trên lịch. */
export function buildCalendarItems(plans: CarePlan[], proposals: CarePlanProposal[]): CalendarItem[] {
  const items: CalendarItem[] = [];
  const byStep = new Map<string, CalendarItem>();

  for (const plan of plans) {
    for (const step of plan.steps) {
      const item: CalendarItem = {
        key: step.id,
        planId: plan.id,
        planTitle: plan.title,
        plantName: plan.plant_name,
        stepId: step.id,
        type: step.step_type,
        title: step.title,
        date: day(step.scheduled_date),
        slot: step.time_of_day ?? 'ALL_DAY',
        done: step.status === 'DONE',
        skipped: step.status === 'SKIPPED',
        productName: step.product_name,
      };
      // UAT 21/12: việc làm sớm vẫn nằm ở ngày hẹn trong tương lai, gạch ngang, trông như lịch sai. Hiện ở ngày làm thật.
      const doneDay = item.done ? vnDay(step.done_at) : null;
      if (doneDay && doneDay !== item.date) {
        item.plannedDate = item.date;
        item.date = doneDay;
      }
      // Hạn cuối phun trên đầu cột tính theo thuốc chờ lâu nhất; từng việc phun thì xét theo đúng thuốc của nó
      const harvest = day(plan.harvest_date);
      if (step.status === 'TODO' && step.step_type === 'SPRAY' && item.date && harvest && step.product_phi_days != null) {
        item.unsafeSpray = addDays(item.date, step.product_phi_days) > harvest;
      }
      items.push(item);
      byStep.set(step.id, item);
    }
  }

  for (const proposal of proposals) {
    const plan = plans.find((p) => p.id === proposal.care_plan_id) || null;
    const rainMove = Boolean(proposal.trace_id && proposal.trace_id.startsWith('rain-recheck:'));
    proposal.operations.forEach((op, opIndex) => {
      const base = {
        planId: plan?.id ?? null,
        planTitle: plan?.title ?? op.title ?? proposal.care_plan_title ?? 'Kế hoạch mới',
        plantName: plan?.plant_name ?? op.plant_name ?? null,
        stepId: null,
        done: false,
        skipped: false,
        productName: null,
      };
      const key = `${proposal.id}-${opIndex}`;
      if (op.op === 'create_plan') {
        (op.steps || []).forEach((step, stepIndex) =>
          items.push({
            ...base,
            key: `${key}-${stepIndex}`,
            type: step.step_type,
            title: step.title,
            date: day(step.scheduled_date),
            slot: step.time_of_day ?? 'ALL_DAY',
            pending: 'add',
          })
        );
      } else if (op.op === 'add_step') {
        items.push({
          ...base,
          key,
          type: op.step_type ?? 'CULTURAL',
          title: op.title ?? 'Bước mới',
          date: day(op.scheduled_date),
          slot: op.time_of_day ?? 'ALL_DAY',
          pending: 'add',
        });
      } else if (op.op === 'delete_step' || op.op === 'update_step') {
        const current = op.step_id ? byStep.get(op.step_id) : undefined;
        if (!current) return;
        if (op.op === 'delete_step') {
          current.pending = 'remove';
        } else if ((op.scheduled_date && day(op.scheduled_date) !== current.date) || op.product_id) {
          items.push({
            ...current,
            key,
            title: op.title ?? current.title,
            date: day(op.scheduled_date) ?? current.date,
            slot: op.time_of_day ?? current.slot,
            pending: 'move',
            ...(rainMove ? { rainMove: true } : {}),
          });
          current.pending = 'remove';
          if (rainMove) current.rainMove = true;
        }
      }
    });
  }
  return items;
}

/** Khoảng ngày của lịch chung: từ tuần trước tới khoảng 3 tháng sau (Core cho tối đa 92 ngày). */
export function calendarRange(today: string): { from: string; to: string } {
  const from = addDays(weekStart(today), -7);
  return { from, to: addDays(from, 90) };
}

/** TASK-70: mỗi kế hoạch một màu trên lịch chung. Lớp Tailwind viết đủ để không bị lược khi build. */
export const PLAN_COLORS = [
  { name: 'xanh lá', swatch: 'bg-emerald-500', chip: 'border-l-4 border-l-emerald-500' },
  { name: 'xanh dương', swatch: 'bg-sky-500', chip: 'border-l-4 border-l-sky-500' },
  { name: 'cam', swatch: 'bg-orange-500', chip: 'border-l-4 border-l-orange-500' },
  { name: 'tím', swatch: 'bg-violet-500', chip: 'border-l-4 border-l-violet-500' },
  { name: 'hồng', swatch: 'bg-pink-500', chip: 'border-l-4 border-l-pink-500' },
  { name: 'vàng', swatch: 'bg-yellow-500', chip: 'border-l-4 border-l-yellow-500' },
  { name: 'xanh ngọc', swatch: 'bg-teal-500', chip: 'border-l-4 border-l-teal-500' },
  { name: 'nâu', swatch: 'bg-amber-800', chip: 'border-l-4 border-l-amber-800' },
] as const;

export type PlanColor = (typeof PLAN_COLORS)[number];

/** Màu theo thứ tự tạo kế hoạch (cũ trước), để thêm kế hoạch mới không làm đổi màu các vườn đang có. */
export function planColorMap(plans: Array<{ id: string; created_at?: string }>): Record<string, PlanColor> {
  const sorted = [...plans].sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? '') || a.id.localeCompare(b.id));
  const map: Record<string, PlanColor> = {};
  sorted.forEach((p, i) => {
    map[p.id] = PLAN_COLORS[i % PLAN_COLORS.length];
  });
  return map;
}

/** Bước kế tiếp chưa làm (từ hôm nay), để hiện trong danh sách kế hoạch. */
export function nextTodoStep<S extends { status: string; scheduled_date: string | null; step_order?: number }>(
  steps: S[],
  today: string
): S | null {
  const todo = steps
    .filter((s) => s.status === 'TODO' && s.scheduled_date && s.scheduled_date.slice(0, 10) >= today)
    .sort((a, b) => (a.scheduled_date as string).localeCompare(b.scheduled_date as string) || (a.step_order ?? 0) - (b.step_order ?? 0));
  return todo[0] ?? null;
}

/** Ngày thu hoạch và hạn cuối phun thuốc của từng kế hoạch, để đánh dấu trên đầu cột ngày. */
export function buildDayMarks(plans: CarePlan[]): Record<string, DayMarks> {
  const marks: Record<string, DayMarks> = {};
  const at = (iso: string) => (marks[iso] ??= { harvest: [], lastSpray: [] });
  for (const plan of plans) {
    const harvest = day(plan.harvest_date);
    const lastSpray = day(plan.last_safe_spray_date);
    if (harvest) at(harvest).harvest.push(plan.title);
    if (lastSpray) at(lastSpray).lastSpray.push(plan.title);
  }
  return marks;
}

export function calendarSignatures(items: CalendarItem[]): Map<string, string> {
  return new Map(items.map((item) => [item.key, `${item.date}|${item.title}`]));
}

/** Việc vừa thêm, vừa dời hoặc vừa được đề xuất so với lần trước: lịch nhảy tới tuần có việc sớm nhất trong số này. */
export function firstChangedDate(before: Map<string, string>, items: CalendarItem[]): string | null {
  const changed = items
    .filter((item) => item.pending !== 'remove' && item.date && before.get(item.key) !== `${item.date}|${item.title}`)
    .map((item) => item.date as string)
    .sort();
  return changed[0] ?? null;
}
