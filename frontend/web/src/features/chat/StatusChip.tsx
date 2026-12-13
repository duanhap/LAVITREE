import React, { useEffect, useRef, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

interface StatusChipProps {
  icon: LucideIcon;
  label: string;
  tone: 'danger' | 'warning';
  children: React.ReactNode;
}

const TONE = {
  danger: 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100',
  warning: 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100',
};

/** Nhãn nhỏ: rê chuột hoặc bấm (điện thoại, bàn phím) để xem nội dung, không chiếm chỗ trong tin nhắn. */
export const StatusChip: React.FC<StatusChipProps> = ({ icon: Icon, label, tone, children }) => {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const open = hovered || pinned;

  useEffect(() => {
    if (!pinned) return;
    const close = (e: PointerEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !rootRef.current?.contains(e.target as Node)) {
        setPinned(false);
      }
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [pinned]);

  return (
    <div
      ref={rootRef}
      className="static sm:relative"
      onPointerEnter={(e) => e.pointerType === 'mouse' && setHovered(true)}
      onPointerLeave={() => setHovered(false)}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setPinned((prev) => !prev)}
        className={cn(
          'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors focus:outline-hidden focus:ring-2 focus:ring-ring',
          TONE[tone]
        )}
      >
        <Icon className="w-3 h-3 shrink-0" />
        {label}
      </button>
      {open && (
        // pt-1.5 nối liền nhãn và khung để rê chuột xuống không bị đóng
        <div className="absolute left-0 right-0 sm:right-auto top-full z-30 pt-1.5 sm:w-72">
          <div className="rounded-xl border border-border bg-popover p-3 text-xs leading-relaxed text-popover-foreground shadow-lg">
            {children}
          </div>
        </div>
      )}
    </div>
  );
};
