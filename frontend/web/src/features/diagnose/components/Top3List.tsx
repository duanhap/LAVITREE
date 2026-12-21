import React, { useState } from 'react';
import type { Top3Item } from '../types';
import { formatConfidence } from '../confidence';
import { ChevronDown, ChevronUp, Layers } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface Top3ListProps {
  top3: Top3Item[];
  defaultOpen?: boolean;
  /** Mã đang xem trên trang (sau khi người dùng có thể đã đổi). */
  currentCode?: string;
  /** Bấm một bệnh để xem cách xử lý của bệnh đó (UAT 22/12). */
  onPick?: (classCode: string) => void;
  loadingCode?: string | null;
}

export const Top3List: React.FC<Top3ListProps> = ({ top3, defaultOpen = false, currentCode, onPick, loadingCode }) => {
  const [isOpen, setIsOpen] = useState<boolean>(defaultOpen);

  if (!top3 || top3.length <= 1) {
    return null;
  }

  return (
    <div className="space-y-2 rounded-xl border border-border bg-card p-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm font-semibold text-foreground">
            Các bệnh khác máy cũng nghĩ tới
          </span>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setIsOpen(!isOpen)}
          className="h-8 px-2 text-xs text-muted-foreground hover:text-foreground"
        >
          <span>{isOpen ? 'Thu gọn' : 'Xem chi tiết'}</span>
          {isOpen ? <ChevronUp className="h-3.5 w-3.5 ml-1" /> : <ChevronDown className="h-3.5 w-3.5 ml-1" />}
        </Button>
      </div>

      {isOpen && (
        <div className="space-y-2.5 pt-2 border-t border-border/50">
          {top3.map((item, idx) => {
            const current = item.class_code === currentCode;
            const clickable = !!onPick && !current && !loadingCode;
            const Row = clickable ? 'button' : 'div';
            return (
              <Row
                key={item.class_code ?? idx}
                {...(clickable ? { type: 'button' as const, onClick: () => onPick!(item.class_code) } : {})}
                className={`block w-full space-y-1 rounded-lg p-1.5 text-left ${clickable ? 'hover:bg-secondary/60 focus:outline-none focus:ring-2 focus:ring-primary' : ''} ${current ? 'bg-primary/5' : ''}`}
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-foreground">
                    {idx + 1}. {item.disease_name}
                    {current && onPick && <span className="ml-1.5 text-primary">· đang xem</span>}
                    {loadingCode === item.class_code && <span className="ml-1.5 text-muted-foreground">· đang mở…</span>}
                  </span>
                  <span className="shrink-0 font-semibold text-muted-foreground tabular-nums">
                    {formatConfidence(item.confidence)}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      idx === 0 ? 'bg-primary' : 'bg-muted-foreground/60'
                    }`}
                    style={{ width: `${Math.max(2, Math.min(100, item.confidence * 100))}%` }}
                  />
                </div>
              </Row>
            );
          })}
          {onPick && <p className="pt-1 text-xs text-muted-foreground">Bấm vào một bệnh để xem cách xử lý của bệnh đó.</p>}
        </div>
      )}
    </div>
  );
};

export default Top3List;
