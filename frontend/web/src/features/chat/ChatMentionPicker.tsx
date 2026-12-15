import React from 'react';
import { BookOpen, CalendarCheck2, ListTodo, Sprout, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { plantEmoji } from '@/features/carePlans/plantEmoji';
import { formatDateDdMm } from '@/features/carePlans/scheduleText';
import { STEP_TYPE_META } from '@/features/carePlans/stepMeta';
import type { CarePlan, CarePlanDiseaseOption, CarePlanStep } from '@/features/carePlans/types';
import type { ChatContextAttachment } from './types';

function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

export function attachmentFromPlan(plan: CarePlan): ChatContextAttachment {
  const parts: string[] = [];
  if (plan.plant_name) parts.push(plan.plant_name);
  if (plan.days_to_harvest !== null && plan.days_to_harvest !== undefined) {
    parts.push(plan.days_to_harvest > 0 ? `thu hoạch còn ${plan.days_to_harvest} ngày` : 'thu hoạch hôm nay');
  }
  if (plan.last_safe_spray_date) {
    parts.push(`hạn phun ${formatDateDdMm(plan.last_safe_spray_date)}`);
  }
  if (plan.location) parts.push(plan.location);
  return {
    id: `plan:${plan.id}`,
    kind: 'plan',
    label: plan.title,
    note: parts.join(' · ') || null,
    plan_id: plan.id,
    disease_code: plan.disease_code || null,
    harvest_days_left: plan.harvest_date ? plan.days_to_harvest ?? null : null,
  };
}

export function attachmentFromStep(plan: CarePlan, step: CarePlanStep): ChatContextAttachment {
  const dateLabel = step.scheduled_date ? formatDateDdMm(step.scheduled_date.slice(0, 10)) : 'Chưa xếp ngày';
  const meta = STEP_TYPE_META[step.step_type] || STEP_TYPE_META.NOTE;
  const parts = [`${meta.label}`, dateLabel, plan.title];
  if (step.product_name) parts.push(step.product_name);
  return {
    id: `step:${step.id}`,
    kind: 'step',
    label: `${step.title}`,
    note: parts.join(' · '),
    plan_id: plan.id,
    step_id: step.id,
    disease_code: plan.disease_code || null,
    harvest_days_left: plan.harvest_date ? plan.days_to_harvest ?? null : null,
  };
}

export function attachmentFromDisease(
  classCode: string,
  diseaseNameVi: string,
  plantName?: string | null,
  sourceNote = 'Từ Sổ tay / Chẩn đoán'
): ChatContextAttachment {
  const parts = [plantName, sourceNote].filter(Boolean);
  return {
    id: `disease:${classCode}`,
    kind: 'disease',
    label: diseaseNameVi,
    note: parts.join(' · ') || null,
    disease_code: classCode,
  };
}

/**
 * Thay thế đính kèm cùng nhóm (mỗi câu hỏi tối đa 1 kế hoạch/bước và/hoặc 1 bệnh)
 * để tránh gửi hai plan_id xung đột nhau.
 */
export function mergeChatAttachment(
  prev: ChatContextAttachment[],
  next: ChatContextAttachment
): ChatContextAttachment[] {
  const isPlanGroup = (k: ChatContextAttachment['kind']) => k === 'plan' || k === 'step';
  const filtered = prev.filter((item) =>
    isPlanGroup(next.kind) ? !isPlanGroup(item.kind) : item.kind !== next.kind
  );
  return [...filtered, next];
}

/** Trích từ khóa sau dấu `@` ở cuối đoạn văn bản trước con trỏ (ví dụ `@ca chua` -> `ca chua`). */
export function findTrailingMentionQuery(value: string, cursorPos: number | null): { query: string; startIndex: number } | null {
  const pos = cursorPos ?? value.length;
  const head = value.slice(0, pos);
  const match = head.match(/(?:^|\s)@([^\s@]{0,40})$/);
  if (!match) return null;
  const startIndex = head.lastIndexOf('@');
  if (startIndex < 0) return null;
  return { query: match[1] || '', startIndex };
}

interface ChatAttachmentChipsProps {
  attachments: ChatContextAttachment[];
  onRemove: (id: string) => void;
}

export const ChatAttachmentChips: React.FC<ChatAttachmentChipsProps> = ({ attachments, onRemove }) => {
  if (attachments.length === 0) return null;
  return (
    <div className="mb-2 flex flex-wrap items-center gap-1.5" aria-label="Ngữ cảnh đính kèm cho tin nhắn này">
      {attachments.map((att) => {
        const isPlan = att.kind === 'plan';
        const isStep = att.kind === 'step';
        const Icon = isPlan ? CalendarCheck2 : isStep ? ListTodo : BookOpen;
        return (
          <div
            key={att.id}
            title={att.note || att.label}
            className={cn(
              'group inline-flex max-w-full items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs shadow-2xs transition-colors',
              isPlan || isStep
                ? 'border-emerald-300/80 bg-emerald-50/90 text-emerald-950 dark:border-emerald-800/80 dark:bg-emerald-950/40 dark:text-emerald-100'
                : 'border-amber-300/80 bg-amber-50/90 text-amber-950 dark:border-amber-800/80 dark:bg-amber-950/35 dark:text-amber-100'
            )}
          >
            <Icon className="h-3.5 w-3.5 shrink-0 opacity-80" />
            <span className="font-semibold truncate max-w-[14rem] sm:max-w-[18rem]">
              @{att.label}
            </span>
            {att.note && (
              <span className="hidden sm:inline text-[11px] opacity-75 truncate max-w-[15rem]">
                · {att.note}
              </span>
            )}
            <button
              type="button"
              onClick={() => onRemove(att.id)}
              aria-label={`Bỏ đính kèm ${att.label}`}
              className="ml-0.5 rounded-full p-0.5 opacity-70 hover:opacity-100 hover:bg-black/10 dark:hover:bg-white/10 focus:outline-hidden focus:ring-2 focus:ring-ring shrink-0"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        );
      })}
      <span className="text-[10.5px] text-muted-foreground pl-0.5">
        Chỉ gắn cho câu này · xóa × để hỏi chủ đề khác
      </span>
    </div>
  );
};

export interface MentionOption {
  attachment: ChatContextAttachment;
  section: 'Kế hoạch chăm vườn' | 'Việc sắp tới' | 'Bệnh & Sổ tay';
  searchText: string;
  badge?: string;
}

export function filterMentionOptions(
  plans: CarePlan[],
  diseases: CarePlanDiseaseOption[],
  query: string
): MentionOption[] {
  const q = fold(query.trim());
  const out: MentionOption[] = [];

  for (const plan of plans) {
    const att = attachmentFromPlan(plan);
    const searchText = fold(`${plan.title} ${plan.plant_name} ${plan.disease_name_vi || ''} ${plan.location || ''}`);
    if (!q || searchText.includes(q)) {
      out.push({
        attachment: att,
        section: 'Kế hoạch chăm vườn',
        searchText,
        badge: `${plantEmoji(plan.plant_name)} ${plan.plant_name}`,
      });
    }
  }

  const upcomingSteps: Array<{ plan: CarePlan; step: CarePlanStep }> = [];
  for (const plan of plans) {
    for (const step of plan.steps || []) {
      if (step.status === 'TODO') {
        upcomingSteps.push({ plan, step });
      }
    }
  }
  upcomingSteps.sort((a, b) => (a.step.scheduled_date || '9999').localeCompare(b.step.scheduled_date || '9999'));
  for (const { plan, step } of upcomingSteps.slice(0, 12)) {
    const att = attachmentFromStep(plan, step);
    const searchText = fold(`${step.title} ${plan.title} ${plan.plant_name} ${step.product_name || ''}`);
    if (!q || searchText.includes(q)) {
      out.push({
        attachment: att,
        section: 'Việc sắp tới',
        searchText,
        badge: step.scheduled_date ? formatDateDdMm(step.scheduled_date.slice(0, 10)) : undefined,
      });
    }
  }

  for (const disease of diseases) {
    if (disease.classCode.toLowerCase().includes('healthy')) continue;
    const att = attachmentFromDisease(disease.classCode, disease.commonNameVi, disease.plantName, 'Sổ tay bệnh học');
    const searchText = fold(`${disease.commonNameVi} ${disease.plantName} ${disease.classCode}`);
    if (!q || searchText.includes(q)) {
      out.push({
        attachment: att,
        section: 'Bệnh & Sổ tay',
        searchText,
        badge: `${plantEmoji(disease.plantName)} ${disease.plantName}`,
      });
    }
  }

  return out.slice(0, 14);
}

interface ChatMentionPopoverProps {
  open: boolean;
  query: string;
  options: MentionOption[];
  selectedIndex: number;
  onSelect: (attachment: ChatContextAttachment) => void;
  onClose: () => void;
}

export const ChatMentionPopover: React.FC<ChatMentionPopoverProps> = ({
  open,
  query,
  options,
  selectedIndex,
  onSelect,
  onClose,
}) => {
  if (!open) return null;

  let globalIdx = -1;
  const sections: MentionOption['section'][] = ['Kế hoạch chăm vườn', 'Việc sắp tới', 'Bệnh & Sổ tay'];

  return (
    <div
      role="listbox"
      aria-label="Chọn kế hoạch, việc chăm vườn hoặc bệnh để gắn @"
      className="mb-2 rounded-2xl border border-border bg-popover text-popover-foreground shadow-lg overflow-hidden animate-in fade-in slide-in-from-bottom-2 duration-150"
    >
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-border/70 bg-muted/40 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1.5 font-medium text-foreground">
          <Sprout className="h-3.5 w-3.5 text-primary" />
          Đính kèm ngữ cảnh cho câu hỏi này
          {query && <span className="text-primary font-mono">@{query}</span>}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="text-[11px] hover:text-foreground focus:outline-hidden"
        >
          Esc để đóng
        </button>
      </div>

      <div className="max-h-60 overflow-y-auto p-1.5 space-y-2">
        {options.length === 0 ? (
          <p className="px-3 py-4 text-center text-xs text-muted-foreground">
            Không tìm thấy kế hoạch, công việc hoặc bệnh phù hợp với &ldquo;{query}&rdquo;.
          </p>
        ) : (
          sections.map((section) => {
            const items = options.filter((o) => o.section === section);
            if (items.length === 0) return null;
            return (
              <div key={section} className="space-y-0.5">
                <div className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  {section}
                </div>
                {items.map((opt) => {
                  globalIdx += 1;
                  const active = globalIdx === selectedIndex;
                  return (
                    <button
                      key={opt.attachment.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        onSelect(opt.attachment);
                      }}
                      className={cn(
                        'w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition-colors',
                        active ? 'bg-primary/12 text-foreground' : 'hover:bg-muted/70 text-foreground'
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-medium truncate">@{opt.attachment.label}</div>
                        {opt.attachment.note && (
                          <div className="text-[10.5px] text-muted-foreground truncate">
                            {opt.attachment.note}
                          </div>
                        )}
                      </div>
                      {opt.badge && (
                        <span className="shrink-0 rounded-full border border-border/70 bg-muted/60 px-2 py-0.5 text-[10px] text-muted-foreground">
                          {opt.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
