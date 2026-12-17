import React, { useState } from 'react';
import { cn } from '@/lib/utils';
import { applyLargeText, readLargeText, saveLargeText } from '@/lib/largeText';

/** Nút bật/tắt chữ to cho cả trang, đặt ở thanh trên cùng. */
export const LargeTextToggle: React.FC<{ className?: string; compact?: boolean }> = ({ className, compact }) => {
  const [on, setOn] = useState<boolean>(() => readLargeText());

  const toggle = () => {
    const next = !on;
    setOn(next);
    saveLargeText(next);
    applyLargeText(next);
  };

  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={on}
      title={on ? 'Đang bật chữ to. Bấm để về cỡ chữ thường' : 'Bấm để phóng to chữ trên cả trang'}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full border px-3 h-9 text-sm font-bold whitespace-nowrap transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        on
          ? 'border-primary bg-primary text-white hover:bg-primary-hover'
          : 'border-primary/40 bg-card text-primary hover:bg-secondary',
        className
      )}
    >
      <span aria-hidden="true" className="text-base leading-none">{on && !compact ? 'A−' : 'A+'}</span>
      {/* Điện thoại: chữ giữ nguyên "Chữ to", bật thì nút tô đậm, để khỏi đè lên tên trang */}
      <span>{on && !compact ? 'Chữ thường' : 'Chữ to'}</span>
    </button>
  );
};

export default LargeTextToggle;
