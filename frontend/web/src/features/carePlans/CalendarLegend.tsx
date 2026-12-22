import React from 'react';
import { ChevronDown, Info } from 'lucide-react';
import { cn } from '@/lib/utils';
import { STEP_TYPE_META } from './stepMeta';

const TYPES = ['SPRAY', 'FERTILIZE', 'CULTURAL', 'RECHECK', 'HARVEST'] as const;

/** Ô mẫu nhỏ giống thẻ việc trên lịch, để người dùng nhìn là nhận ra. */
const Sample: React.FC<{ className?: string; children?: React.ReactNode }> = ({ className, children }) => (
  <span
    aria-hidden="true"
    className={cn(
      'relative inline-flex h-7 w-12 shrink-0 items-center justify-center rounded-md border text-xs',
      STEP_TYPE_META.SPRAY.className,
      className
    )}
  >
    {children ?? STEP_TYPE_META.SPRAY.icon}
  </span>
);

const ROWS: { sample: React.ReactNode; title: string; text: string }[] = [
  {
    sample: <span aria-hidden="true" className="inline-flex h-7 w-12 shrink-0 items-center justify-center text-base">⛔</span>,
    title: 'Hạn cuối phun (trên đầu cột)',
    text: 'Ngày cuối cùng còn phun được loại thuốc phải chờ lâu nhất trước khi hái. Thuốc chờ ngắn hơn vẫn phun được sau ngày này.',
  },
  {
    sample: <Sample className="border-2 border-red-500 bg-red-50 text-red-900 dark:bg-red-950/40 dark:text-red-100">⛔</Sample>,
    title: 'Viền đỏ',
    text: 'Việc phun này không kịp thời gian cách ly trước ngày hái. Nên dời sớm hơn hoặc đổi thuốc.',
  },
  {
    sample: <Sample className="border-2 border-dashed" />,
    title: 'Viền nét đứt',
    text: 'Lavi đề xuất, chưa áp dụng. Bấm vào để xem và đồng ý.',
  },
  {
    sample: (
      <Sample>
        {STEP_TYPE_META.SPRAY.icon}
        <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-red-500 ring-1 ring-card" />
      </Sample>
    ),
    title: 'Chấm đỏ',
    text: 'Đề xuất dời việc vì dự báo có mưa.',
  },
  {
    sample: <Sample className="opacity-50 line-through">✓</Sample>,
    title: 'Mờ, gạch ngang',
    text: 'Việc đã làm hoặc đã bỏ qua. Việc đã làm nằm ở đúng ngày bạn làm thật.',
  },
];

/**
 * UAT 22/12: chú thích dưới lịch trước là một đoạn chữ nhỏ dài, khó đọc. Giờ: một hàng loại việc luôn hiện,
 * phần giải thích ký hiệu gấp lại, mở ra thì có ô mẫu cạnh từng giải thích.
 */
export const CalendarLegend: React.FC = () => (
  <div className="space-y-2 text-xs text-muted-foreground">
    <div className="flex flex-wrap items-center gap-1.5">
      {TYPES.map((t) => (
        <span key={t} className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium', STEP_TYPE_META[t].className)}>
          <span aria-hidden="true">{STEP_TYPE_META[t].icon}</span>
          {STEP_TYPE_META[t].label}
        </span>
      ))}
    </div>
    <details className="group rounded-lg border border-border bg-secondary/30">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 px-3 py-2 font-medium text-foreground [&::-webkit-details-marker]:hidden">
        <Info className="h-3.5 w-3.5 text-primary" />
        Cách đọc lịch
        <span className="font-normal text-muted-foreground">· bấm vào việc để đánh dấu xong, dời ngày hoặc hỏi Lavi</span>
        <ChevronDown className="ml-auto h-4 w-4 transition-transform group-open:rotate-180" />
      </summary>
      <ul className="grid gap-x-6 gap-y-3 border-t border-border px-3 py-3 sm:grid-cols-2">
        {ROWS.map((r) => (
          <li key={r.title} className="flex items-start gap-3">
            {r.sample}
            <span className="leading-snug">
              <span className="block font-semibold text-foreground">{r.title}</span>
              {r.text}
            </span>
          </li>
        ))}
      </ul>
    </details>
  </div>
);

export default CalendarLegend;
