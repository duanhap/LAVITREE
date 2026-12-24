import React from 'react';
import { Sprout } from 'lucide-react';
import { OTHER_PLANT, PLANTS, plantKeyOf } from '../plants';

interface PlantRecheckProps {
  classCode: string;
  /** Cây người dùng đã chọn trước khi khám (null = máy tự nhận). */
  plantHint?: string | null;
  /** Cây máy tự nhận, chỉ có khi khác cây người dùng chọn. */
  autoPlantName?: string | null;
  disabled?: boolean;
  /** Gửi lại đúng ảnh này kèm cây được chọn. */
  onRecheck: (plantKey: string) => void;
}

/**
 * UAT 22/12: người dùng biết cây mình trồng, không biết bệnh. Một dòng gọn: ô chọn đang ở cây của kết quả,
 * đổi cây thì Lavi khám lại cùng ảnh, chỉ xét bệnh của cây đó (PlantDoc val: đúng 75,2% → 85,3%).
 */
export const PlantRecheck: React.FC<PlantRecheckProps> = ({ classCode, plantHint, autoPlantName, disabled, onRecheck }) => {
  const current = plantKeyOf(classCode) ?? '';
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      <Sprout className="h-4 w-4 shrink-0 text-primary" />
      <label htmlFor="plant-recheck" className="text-muted-foreground">
        {plantHint ? 'Cây bạn chọn:' : 'Đúng cây chưa?'}
      </label>
      <select
        id="plant-recheck"
        value={current}
        disabled={disabled}
        onChange={(e) => e.target.value && e.target.value !== current && onRecheck(e.target.value)}
        title="Đổi cây thì Lavi khám lại ảnh này"
        className="h-8 rounded-md border border-border bg-background px-2 text-sm font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-60"
      >
        {PLANTS.map((p) => (
          <option key={p.key} value={p.key}>
            {disabled && p.key === current ? 'Đang khám lại…' : p.name}
          </option>
        ))}
        <option value={OTHER_PLANT}>Cây khác</option>
      </select>
      <span className="text-xs text-muted-foreground">
        {autoPlantName ? `Máy thấy giống lá ${autoPlantName.toLowerCase()}, chọn nhầm thì đổi lại` : 'Sai cây thì đổi, Lavi khám lại'}
      </span>
    </div>
  );
};

export default PlantRecheck;
