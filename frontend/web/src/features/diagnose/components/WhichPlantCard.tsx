import React from 'react';
import { Sprout } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { plantNameOf } from '../plants';

interface WhichPlantCardProps {
  plants: [string, string];
  disabled?: boolean;
  onPick: (plantKey: string) => void;
}

/** Vết bệnh rõ nhưng chưa rõ cây: hỏi đúng một câu, bấm là khám lại cùng ảnh theo cây đó. */
export const WhichPlantCard: React.FC<WhichPlantCardProps> = ({ plants, disabled, onPick }) => (
  <section aria-labelledby="which-plant-title" className="space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-4">
    <div className="space-y-1">
      <h4 id="which-plant-title" className="flex items-center gap-2 text-sm font-bold text-foreground">
        <Sprout className="h-4 w-4 shrink-0 text-primary" /> Đây là lá cây gì?
      </h4>
      <p className="text-xs text-muted-foreground">
        Hai cây này có cùng một bệnh, vết trên lá rất giống nhau. Bạn chọn cây để Lavi khám lại ảnh này.
      </p>
    </div>
    <div className="flex flex-wrap gap-2">
      {plants.map((key) => (
        <Button key={key} type="button" variant="outline" disabled={disabled} onClick={() => onPick(key)} className="h-11 bg-card">
          Lá {(plantNameOf(key) ?? key).toLowerCase()}
        </Button>
      ))}
    </div>
  </section>
);

export default WhichPlantCard;
