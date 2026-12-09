import React, { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import type { RangePreset, RangeSelection } from './types';

const PRESET_OPTIONS: Array<{ value: RangePreset; label: string }> = [
  { value: '7d', label: '7 ngày' },
  { value: '30d', label: '30 ngày' },
  { value: '90d', label: '90 ngày' },
];

const MAX_DAYS = 366;

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

/** Thanh chọn kỳ: 7 / 30 / 90 ngày hoặc tùy chọn hai ô ngày. Server vẫn kiểm tra lại (400 nếu sai). */
export const RangeSelector: React.FC<{
  value: RangeSelection;
  onChange: (next: RangeSelection) => void;
}> = ({ value, onChange }) => {
  const [customOpen, setCustomOpen] = useState(value.kind === 'custom');
  const [from, setFrom] = useState(value.kind === 'custom' ? value.from : '');
  const [to, setTo] = useState(value.kind === 'custom' ? value.to : '');

  useEffect(() => {
    if (value.kind === 'custom') {
      setCustomOpen(true);
      setFrom(value.from);
      setTo(value.to);
    }
  }, [value]);

  const customError =
    from && to
      ? from > to
        ? 'Ngày bắt đầu phải trước ngày kết thúc.'
        : daysBetween(from, to) > MAX_DAYS
          ? `Tối đa ${MAX_DAYS} ngày.`
          : null
      : null;

  return (
    <div className="flex flex-col gap-2 sm:items-end">
      <div role="group" aria-label="Chọn kỳ thống kê" className="inline-flex rounded-lg border border-border bg-card p-0.5">
        {PRESET_OPTIONS.map((o) => {
          const active = value.kind === 'preset' && value.preset === o.value && !customOpen;
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={active}
              onClick={() => {
                setCustomOpen(false);
                onChange({ kind: 'preset', preset: o.value });
              }}
              className={cn(
                'whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                active ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              )}
            >
              {o.label}
            </button>
          );
        })}
        <button
          type="button"
          aria-pressed={customOpen}
          aria-expanded={customOpen}
          onClick={() => setCustomOpen((v) => !v)}
          className={cn(
            'whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            customOpen ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
          )}
        >
          Tùy chọn
        </button>
      </div>

      {customOpen && (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (from && to && !customError) onChange({ kind: 'custom', from, to });
          }}
        >
          <label className="sr-only" htmlFor="range-from">
            Từ ngày
          </label>
          <Input
            id="range-from"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="h-8 w-[9.5rem] text-xs"
          />
          <span className="text-xs text-muted-foreground">đến</span>
          <label className="sr-only" htmlFor="range-to">
            Đến ngày
          </label>
          <Input
            id="range-to"
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="h-8 w-[9.5rem] text-xs"
          />
          <Button type="submit" size="sm" className="h-8" disabled={!from || !to || !!customError}>
            Xem
          </Button>
          {customError && (
            <p role="alert" className="w-full text-xs text-destructive sm:text-right">
              {customError}
            </p>
          )}
        </form>
      )}
    </div>
  );
};
