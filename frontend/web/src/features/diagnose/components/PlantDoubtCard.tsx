import React from 'react';
import { HelpCircle, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatConfidence } from '../confidence';
import { plantNameOf } from '../plants';
import type { PlantScore } from '../types';

interface PlantDoubtCardProps {
  /** Cây người dùng chọn (phần trước "___" của mã lớp) */
  chosen: string;
  scores: PlantScore[];
  disabled?: boolean;
  onRecheck: (plantKey: string) => void;
}

/**
 * Máy thấy ảnh giống cây khác với cây người dùng chọn: nói rõ giống cây nào bao nhiêu,
 * thay cho "99%" (số đó chỉ so các bệnh trong cây đã chọn).
 */
export const PlantDoubtCard: React.FC<PlantDoubtCardProps> = ({ chosen, scores, disabled, onRecheck }) => {
  const chosenName = plantNameOf(chosen) ?? 'cây bạn chọn';
  const top = scores[0];
  const topName = top ? plantNameOf(top.plant) : null;
  const inTop = scores.some((s) => s.plant === chosen);

  return (
    <section
      aria-labelledby="plant-doubt-title"
      className="space-y-3 rounded-xl border border-status-confusion/40 bg-status-confusion-bg/30 p-4 text-foreground"
    >
      <h4 id="plant-doubt-title" className="flex items-center gap-2 text-sm font-bold">
        <HelpCircle className="h-4 w-4 shrink-0 text-status-confusion" /> Máy phân vân: đây là lá cây gì?
      </h4>
      <ul className="space-y-2">
        {scores.map((s) => (
          <li key={s.plant} className="space-y-1">
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className={s.plant === chosen ? 'font-bold' : undefined}>
                Giống lá {(plantNameOf(s.plant) ?? s.plant).toLowerCase()}
                {s.plant === chosen && ' (cây bạn chọn)'}
              </span>
              <span className="font-semibold tabular-nums">{formatConfidence(s.confidence)}</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-secondary" aria-hidden="true">
              <div className="h-full rounded-full bg-status-confusion" style={{ width: `${Math.max(2, Math.min(100, s.confidence * 100))}%` }} />
            </div>
          </li>
        ))}
        {!inTop && <li className="text-sm">Lá {chosenName.toLowerCase()} (cây bạn chọn) không nằm trong 3 cây giống nhất.</li>}
      </ul>
      <p className="text-xs leading-relaxed text-muted-foreground">
        Nếu bạn chắc chắn trồng {chosenName.toLowerCase()}, hãy so lá của mình với ảnh mẫu bên dưới, hoặc chụp lại gần một chiếc lá.
      </p>
      {top && topName && top.plant !== chosen && (
        <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => onRecheck(top.plant)} className="h-10">
          <RotateCcw className="mr-1.5 h-4 w-4" /> Khám lại là lá {topName.toLowerCase()}
        </Button>
      )}
    </section>
  );
};

export default PlantDoubtCard;
