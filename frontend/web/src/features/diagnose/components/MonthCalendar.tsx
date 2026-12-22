import React, { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { monthCells, shiftMonth } from '../monthGrid';
import { cn } from '@/lib/utils';

interface MonthCalendarProps {
  /** yyyy-mm-dd; ngày trước ngày này không bấm được */
  min: string;
  value?: string;
  onPick: (iso: string) => void;
}

const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

/**
 * Lịch chọn một ngày. Không dùng ô ngày của trình duyệt vì bấm sang tháng khác là nó đã báo "đổi ngày",
 * trang tưởng người dùng chọn xong nên đóng lịch (lỗi báo 22/12). Ở đây chỉ bấm vào một ngày mới là chọn.
 */
export const MonthCalendar: React.FC<MonthCalendarProps> = ({ min, value, onPick }) => {
  const [month, setMonth] = useState((value || min).slice(0, 7));
  const [y, m] = month.split('-');
  const navClass =
    'inline-flex h-11 w-11 items-center justify-center rounded-md border border-border bg-card text-foreground hover:bg-primary/5 disabled:opacity-40';

  return (
    <div className="w-full max-w-xs rounded-lg border border-border bg-card p-3" role="group" aria-label="Lịch chọn ngày hái">
      <div className="mb-2 flex items-center justify-between">
        <button
          type="button"
          aria-label="Tháng trước"
          disabled={month <= min.slice(0, 7)}
          onClick={() => setMonth(shiftMonth(month, -1))}
          className={navClass}
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <span className="text-sm font-bold text-foreground" aria-live="polite">
          Tháng {Number(m)}/{y}
        </span>
        <button type="button" aria-label="Tháng sau" onClick={() => setMonth(shiftMonth(month, 1))} className={navClass}>
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center">
        {WEEKDAYS.map(d => (
          <span key={d} className="text-xs font-semibold text-muted-foreground">
            {d}
          </span>
        ))}
        {monthCells(month).map((iso, i) =>
          iso ? (
            <button
              key={iso}
              type="button"
              disabled={iso < min}
              aria-pressed={iso === value}
              aria-label={`Ngày ${iso.split('-').reverse().join('/')}`}
              onClick={() => onPick(iso)}
              className={cn(
                'h-9 rounded-md text-sm tabular-nums transition-colors disabled:text-muted-foreground/40',
                iso === value ? 'bg-primary font-bold text-white' : 'text-foreground enabled:hover:bg-primary/10',
                iso === min && iso !== value && 'border border-primary'
              )}
            >
              {Number(iso.slice(8))}
            </button>
          ) : (
            <span key={`trong-${i}`} />
          )
        )}
      </div>
    </div>
  );
};
