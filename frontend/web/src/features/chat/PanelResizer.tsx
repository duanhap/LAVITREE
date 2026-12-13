import React, { useCallback, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

interface PanelWidthOptions {
  storageKey: string;
  initial: number;
  min: number;
  max: number;
}

/** Độ rộng khung bên do người dùng kéo, nhớ lại ở lần mở sau. */
export function usePanelWidth({ storageKey, initial, min, max }: PanelWidthOptions) {
  const clamp = useCallback((value: number) => Math.round(Math.min(max, Math.max(min, value))), [min, max]);
  const [width, setWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(storageKey));
      return saved ? clamp(saved) : initial;
    } catch {
      return initial;
    }
  });
  const change = useCallback(
    (value: number) => {
      const next = clamp(value);
      setWidth(next);
      try {
        localStorage.setItem(storageKey, String(next));
      } catch {
        // Trình duyệt chặn lưu trữ: độ rộng chỉ giữ tới khi tải lại trang
      }
    },
    [clamp, storageKey]
  );
  return { width, setWidth: change, reset: () => change(initial), min, max };
}

interface PanelResizerProps {
  label: string;
  /** Khung cần chỉnh nằm bên nào của thanh kéo */
  side: 'left' | 'right';
  panel: ReturnType<typeof usePanelWidth>;
  /** Kéo nhỏ quá mức tối thiểu thì đóng khung, giống các trình soạn code */
  onCollapse: () => void;
  className?: string;
}

const COLLAPSE_SLACK_PX = 90;
const KEY_STEP_PX = 24;

export const PanelResizer: React.FC<PanelResizerProps> = ({ label, side, panel, onCollapse, className }) => {
  const dragRef = useRef<{ x: number; width: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const direction = side === 'left' ? 1 : -1;

  const stop = () => {
    dragRef.current = null;
    setDragging(false);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={panel.width}
      aria-valuemin={panel.min}
      aria-valuemax={panel.max}
      tabIndex={0}
      title="Kéo để chỉnh độ rộng, bấm đúp để về mặc định"
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        // Khung có thể đang bị màn hình hẹp ép nhỏ hơn số đã lưu: lấy độ rộng thật đang hiển thị
        const sibling = side === 'left' ? e.currentTarget.previousElementSibling : e.currentTarget.nextElementSibling;
        dragRef.current = { x: e.clientX, width: sibling?.getBoundingClientRect().width || panel.width };
        setDragging(true);
      }}
      onPointerMove={(e) => {
        if (!dragRef.current) return;
        const next = dragRef.current.width + (e.clientX - dragRef.current.x) * direction;
        if (next < panel.min - COLLAPSE_SLACK_PX) {
          stop();
          onCollapse();
          return;
        }
        panel.setWidth(next);
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onDoubleClick={panel.reset}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        panel.setWidth(panel.width + (e.key === 'ArrowRight' ? KEY_STEP_PX : -KEY_STEP_PX) * direction);
      }}
      className={cn(
        'group relative z-30 -mx-1 hidden w-2 shrink-0 cursor-col-resize touch-none select-none lg:block focus:outline-hidden',
        className
      )}
    >
      <span
        className={cn(
          'absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-border transition-all group-hover:w-1 group-hover:bg-primary/60 group-focus-visible:w-1 group-focus-visible:bg-primary',
          dragging && 'w-1 bg-primary'
        )}
      />
    </div>
  );
};
